/**
 * src/workflows/browser.ts
 * Creates authenticated browser sessions and resolves their storage state.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import os from 'node:os';
import path from 'node:path';
import { access, chmod, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

// TYPES
import type { Browser, BrowserContext } from 'playwright';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

/**
 * Options for launching a workflow browser session.
 */
export type WorkflowBrowserOptions = {
	/**
	 * Whether to show the Chromium window. Defaults to false.
	 */
	headed?: boolean;
	/**
	 * Optional Playwright storage-state file to load.
	 */
	storageStatePath?: string;
	/**
	 * Optional persistent Chromium profile directory.
	 */
	userDataDir?: string;
	/**
	 * Optional browser channel, such as `chrome`.
	 */
	channel?: string;
	/**
	 * Optional Chromium executable path.
	 */
	executablePath?: string;
	/**
	 * Additional Chromium command-line arguments.
	 */
	args?: string[];
	/**
	 * Whether download events are accepted. Defaults to true.
	 */
	acceptDownloads?: boolean;
};
/**
 * Browser resources owned by one workflow run.
 */
export type WorkflowBrowserSession = {
	/**
	 * Chromium browser process.
	 */
	browser: Browser;
	/**
	 * Isolated Playwright browser context.
	 */
	context: BrowserContext;
	/**
	 * Closes this browser context and its owned process once.
	 */
	close: () => Promise<void>;
};
/**
 * Callback options for a consumer-provided browser session factory.
 */
export type WorkflowSessionFactoryOptions = {
	/**
	 * Whether the created browser window should be visible.
	 */
	headed: boolean;
	/**
	 * The storage-state path used by the workflow.
	 */
	storageStatePath: string;
};
/**
 * Options for a workflow that validates and reuses authenticated browser state.
 */
export type AuthenticateWorkflowOptions<T> = {
	/**
	 * Stable application name used to choose the default state-file path.
	 */
	sessionName: string;
	/**
	 * Optional explicit Playwright storage-state path.
	 */
	storageStatePath?: string;
	/**
	 * Whether the returned browser should remain visible. Defaults to false.
	 */
	headed?: boolean;
	/**
	 * Whether a visible sign-in session may be opened when saved state is invalid.
	 */
	interactive?: boolean;
	/**
	 * Maximum time allowed for an interactive sign-in, in milliseconds.
	 */
	timeoutMs?: number;
	/**
	 * Optional callback that creates a browser session with app-specific settings.
	 */
	createSession?: (opts: WorkflowSessionFactoryOptions) => Promise<WorkflowBrowserSession>;
	/**
	 * Opens the workflow's pages or other state in a browser context.
	 */
	open: (ctx: BrowserContext) => Promise<T>;
	/**
	 * Returns true after the app-specific authenticated state is ready.
	 */
	isReady: (val: T) => Promise<boolean>;
	/**
	 * Optional callback for a failed saved-state or post-login check.
	 */
	captureFailure?: (val: T, reason: string) => Promise<void>;
	/**
	 * Optional callback called when the user must finish sign-in in a visible browser.
	 */
	onInteractiveStart?: () => void | Promise<void>;
	/**
	 * Error message for a non-interactive run with invalid saved state.
	 */
	authenticationRequiredMessage?: string;
};
/**
 * A workflow session with app-specific pages or state attached.
 */
export type AuthenticatedWorkflowSession<T> = WorkflowBrowserSession & {
	/**
	 * The pages or value opened by the workflow.
	 */
	value: T;
	/**
	 * The absolute Playwright storage-state path.
	 */
	storageStatePath: string;
};

// @terra-test-source browser.ignore-cleanup-failure
/**
 * Resolves cleanup failures to `undefined` so best-effort resource cleanup can continue.
 *
 * @return `undefined` so the original workflow result or error remains authoritative.
 */
function ignoreCleanupFailure(): undefined {
	return undefined;
}

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// @terra-test-source browser.storage-state-path
/**
 * Resolves an OS-level state-file path for a named workflow.
 *
 * @param sessionName - Stable name that separates this workflow's browser state.
 *
 * @return Absolute path outside the current repository.
 */
export function resolveWorkflowStorageStatePath(sessionName: string): string {
	return path.join(
		process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'Terra Symposium', 'Workflows') : path.join(os.homedir(), '.config', 'terra-symposium', 'workflows'),
		sessionName
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'workflow',
		'storage-state.json',
	);
}

// @terra-test-source browser.launch
/**
 * Launches Chromium in a headed or headless mode and loads saved state when present.
 *
 * @param opts - Browser visibility, state-file, and launch settings.
 *
 * @return Browser and context resources owned by the caller.
 */
export async function launchWorkflowSession(opts: WorkflowBrowserOptions = {}): Promise<WorkflowBrowserSession> {
	const statePath = opts.storageStatePath ? path.resolve(opts.storageStatePath) : undefined;
	const launchOpts = {
		headless: !(opts.headed ?? false),
		...(opts.channel ? { channel: opts.channel } : {}),
		...(opts.executablePath ? { executablePath: opts.executablePath } : {}),
		...(opts.args?.length ? { args: opts.args } : {}),
	};
	const ctxOpts = {
		acceptDownloads: opts.acceptDownloads ?? true,
		...(statePath &&
		(await access(statePath).then(
			// @terra-test-source browser.launch.state-file-present
			() => true,
			// @terra-test-source browser.launch.state-file-missing
			() => false,
		))
			? { storageState: statePath }
			: {}),
	};
	if (opts.userDataDir) {
		const context = await chromium.launchPersistentContext(path.resolve(opts.userDataDir), { ...launchOpts, ...ctxOpts });
		const browser = context.browser();
		if (!browser) {
			await context.close().catch(ignoreCleanupFailure);
			throw new Error('Persistent Chromium context did not expose a Browser handle.');
		}
		let closed = false;
		return {
			browser,
			context,
			// @terra-test-source browser.launch.persistent-close
			close: async (): Promise<void> => {
				if (closed) return;
				closed = true;
				await context.close().catch(ignoreCleanupFailure);
			},
		};
	}
	const browser = await chromium.launch(launchOpts);
	try {
		const context = await browser.newContext(ctxOpts);
		let closed = false;
		return {
			browser,
			context,
			// @terra-test-source browser.launch.standard-close
			close: async (): Promise<void> => {
				if (closed) return;
				closed = true;
				await context.close().catch(ignoreCleanupFailure);
				await browser.close().catch(ignoreCleanupFailure);
			},
		};
	} catch (cause) {
		await browser.close().catch(ignoreCleanupFailure);
		throw cause;
	}
}

// @terra-test-source browser.close
/**
 * Closes an owned workflow browser session.
 *
 * @param session - Browser and context resources to release.
 *
 * @return A promise that resolves after the resources are closed.
 */
export async function closeWorkflowSession(session: Pick<WorkflowBrowserSession, 'browser' | 'context'> & { close?: () => Promise<void> }): Promise<void> {
	if (session.close) {
		await session.close();
		return;
	}
	await session.context.close().catch(ignoreCleanupFailure);
	await session.browser.close().catch(ignoreCleanupFailure);
}

// @terra-test-source browser.with-session
/**
 * Runs a callback with a browser session and guarantees cleanup.
 *
 * @param opts - Browser visibility, state-file, and launch settings.
 * @param run - Operation that uses the created browser resources.
 *
 * @return The value returned by the operation.
 */
export async function withWorkflowSession<T>(opts: WorkflowBrowserOptions, run: (session: WorkflowBrowserSession) => Promise<T>): Promise<T> {
	const session = await launchWorkflowSession(opts);
	try {
		return await run(session);
	} finally {
		await session.close();
	}
}

// @terra-test-source browser.save-state
/**
 * Persists browser login state with private permissions on its directory and file.
 *
 * @param ctx Browser context whose authenticated state is saved.
 * @param storageStatePath Absolute destination for the Playwright state file.
 */
async function saveStorageState(ctx: BrowserContext, storageStatePath: string): Promise<void> {
	const dir = path.dirname(storageStatePath);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await chmod(dir, 0o700).catch(ignoreCleanupFailure);
	await ctx.storageState({ path: storageStatePath });
	await chmod(storageStatePath, 0o600).catch(ignoreCleanupFailure);
}

// @terra-test-source browser.authenticate
/**
 * Reuses authenticated state and optionally opens a visible session for manual sign-in.
 *
 * @param opts - Browser setup, page-opening, and readiness callbacks.
 *
 * @return An authenticated session with the workflow's pages or state.
 */
export async function authenticateWorkflow<T>(opts: AuthenticateWorkflowOptions<T>): Promise<AuthenticatedWorkflowSession<T>> {
	const storageStatePath = path.resolve(opts.storageStatePath || resolveWorkflowStorageStatePath(opts.sessionName));
	const requestedHeaded = opts.headed ?? false;
	const timeoutMs = opts.timeoutMs || 15 * 60_000;
	let session: WorkflowBrowserSession | undefined;
	let val!: T;

	// @terra-test-source browser.authenticate.open
	/**
	 * Opens the consumer's app state in a new browser session using the selected headed mode.
	 *
	 * @param headed Whether Chromium should open visibly.
	 */
	async function open(headed: boolean): Promise<void> {
		// @terra-test-source browser.authenticate.default-session-factory
		// hygiene-ignore single-use -- Keep the default factory named so consumer overrides and the fallback session setup stay distinct.
		function createDefaultSession(factoryOpts: WorkflowSessionFactoryOptions): Promise<WorkflowBrowserSession> {
			return launchWorkflowSession({ headed: factoryOpts.headed, storageStatePath: factoryOpts.storageStatePath });
		}
		session = await (opts.createSession ?? createDefaultSession)({ headed, storageStatePath });
		val = await opts.open(session.context);
	}

	// @terra-test-source browser.authenticate.capture-failure
	/**
	 * Captures the current app state when a saved or newly signed-in session fails validation.
	 *
	 * @param reason Explanation for the failed readiness check.
	 */
	async function captureFailure(reason: string): Promise<void> {
		if (opts.captureFailure) await opts.captureFailure(val, reason);
	}

	// @terra-test-source browser.authenticate.ready
	/**
	 * Checks whether the current app-specific value represents an authenticated session.
	 *
	 * @returns Whether the app-specific value is ready.
	 */
	async function ready(): Promise<boolean> {
		return opts.isReady(val);
	}
	try {
		await open(requestedHeaded);
		if (await ready()) {
			await saveStorageState(session!.context, storageStatePath);
			return { ...session!, value: val, storageStatePath };
		}
		await captureFailure("Saved browser state did not pass this workflow's readiness check.");
		if (!opts.interactive) throw new Error(opts.authenticationRequiredMessage || 'Authentication is required. Enable interactive sign-in to continue.');
		if (!requestedHeaded) {
			await session!.close();
			session = undefined;
			await open(true);
		}
		await opts.onInteractiveStart?.();
		const deadline = Date.now() + timeoutMs;
		while (!(await ready())) {
			if (Date.now() >= deadline) throw new Error(`Interactive authentication timed out after ${Math.ceil(timeoutMs / 60_000)} minutes.`);
			await new Promise<void>(
				// @terra-test-source browser.authenticate.wait-timer
				function (res) {
					setTimeout(res, Math.min(1_000, deadline - Date.now()));
				},
			);
		}
		await saveStorageState(session!.context, storageStatePath);
		if (!requestedHeaded) {
			await session!.close();
			session = undefined;
			await open(false);
			if (!(await ready())) {
				await captureFailure('The signed-in state could not be reused in the requested browser mode.');
				throw new Error('Sign-in completed, but the saved browser state could not be verified in the requested mode.');
			}
		}
		return { ...session!, value: val, storageStatePath };
	} catch (cause) {
		await session?.close();
		throw cause;
	}
}
