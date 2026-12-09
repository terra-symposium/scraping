/**
 * tests/browser.test.mjs
 * Exercises browser authentication and session cleanup.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { chromium } from 'playwright';
import { authenticateWorkflow, closeWorkflowSession, launchWorkflowSession, resolveWorkflowStorageStatePath, withWorkflowSession } from '@terra-symposium/scraping/workflows/browser';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id browser.storage-state-path
test('workflow storage paths are stable, sanitized, and outside the working directory', () => {
	const storageStatePath = resolveWorkflowStorageStatePath(' My / Session?! ');

	assert.equal(path.basename(storageStatePath), 'storage-state.json');
	assert.equal(path.basename(path.dirname(storageStatePath)), 'my-session');
	assert.equal(path.isAbsolute(storageStatePath), true);
	assert.ok(storageStatePath.startsWith(os.homedir()));
});

// @terra-test-id browser.launch-state-and-close
test('browser launch applies options, loads saved state, and closes owned resources once', async t => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-launch-'));
	const storageStatePath = path.join(root, 'state.json');
	await writeFile(storageStatePath, JSON.stringify({ cookies: [], origins: [] }));
	let launchOpts;
	let ctxOpts;
	let ctxCloseCount = 0;
	let browserCloseCount = 0;
	const ctx = { close: async () => ctxCloseCount++ };
	const browser = {
		newContext: async opts => {
			ctxOpts = opts;
			return ctx;
		},
		close: async () => browserCloseCount++,
	};
	t.mock.method(chromium, 'launch', async opts => {
		launchOpts = opts;
		return browser;
	});
	try {
		const session = await launchWorkflowSession({ headed: true, storageStatePath, channel: 'chrome', executablePath: '/usr/bin/chromium', args: ['--no-sandbox'], acceptDownloads: false });

		assert.deepEqual(launchOpts, { headless: false, channel: 'chrome', executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
		assert.deepEqual(ctxOpts, { acceptDownloads: false, storageState: storageStatePath });
		assert.equal(session.browser, browser);
		assert.equal(session.context, ctx);
		await session.close();
		await session.close();
		assert.equal(ctxCloseCount, 1);
		assert.equal(browserCloseCount, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.launch-missing-state
test('browser launch omits a missing saved-state path and uses secure defaults', async t => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-missing-state-'));
	let launchOpts;
	let ctxOpts;
	t.mock.method(chromium, 'launch', async opts => {
		launchOpts = opts;
		return { newContext: async opts => ((ctxOpts = opts), { close: async () => {} }), close: async () => {} };
	});
	try {
		// hygiene-ignore single-use -- Keep the awaited browser session handle until its state and cleanup assertions complete.
		const session = await launchWorkflowSession({ storageStatePath: path.join(root, 'not-created.json') });
		assert.deepEqual(launchOpts, { headless: true });
		assert.deepEqual(ctxOpts, { acceptDownloads: true });
		await session.close();
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.launch-context-failure
test('browser launch closes Chromium when context creation fails and preserves the original error', async t => {
	const ctxErr = new Error('browser context could not be created');
	let browserCloseCount = 0;
	t.mock.method(chromium, 'launch', async () => ({
		newContext: async () => {
			throw ctxErr;
		},
		close: async () => {
			browserCloseCount++;
			throw new Error('browser close failed after context creation error');
		},
	}));

	await assert.rejects(launchWorkflowSession(), err => err === ctxErr);
	assert.equal(browserCloseCount, 1);
});

// @terra-test-id browser.launch-persistent-close
test('persistent browser sessions close their context once and tolerate a close error', async t => {
	let closeCount = 0;
	// hygiene-ignore single-use -- Keep one persistent-context fixture so the mock launcher and close-count assertions observe the same object.
	const ctx = {
		browser: () => ({}),
		close: async () => {
			closeCount++;
			throw new Error('persistent context already closed');
		},
	};
	t.mock.method(chromium, 'launchPersistentContext', async () => ctx);
	const session = await launchWorkflowSession({ userDataDir: 'temporary-profile' });
	await session.close();
	await session.close();
	assert.equal(closeCount, 1);
});

// @terra-test-id browser.launch-persistent-missing-browser
test('persistent launch closes its context when Playwright exposes no Browser handle', async t => {
	let closeCount = 0;
	t.mock.method(chromium, 'launchPersistentContext', async () => ({ browser: () => null, close: async () => closeCount++ }));

	await assert.rejects(launchWorkflowSession({ userDataDir: 'temporary-profile' }), /did not expose a Browser handle/u);
	assert.equal(closeCount, 1);
});

// @terra-test-id browser.with-session-result-cleanup
test('workflow session wrapper preserves callback results and errors while cleaning up', async t => {
	const closed = [];
	t.mock.method(chromium, 'launch', async () => {
		// hygiene-ignore single-use -- Capture the session ID so its later close callback records the correct launch.
		const id = closed.length;
		return { newContext: async () => ({ marker: 'workflow context', close: async () => closed.push(id) }), close: async () => {} };
	});
	const result = await withWorkflowSession({}, async session => session.context);
	assert.ok(result);
	assert.equal(result.marker, 'workflow context');
	const expectedErr = new Error('workflow failed');
	await assert.rejects(
		withWorkflowSession({}, async () => {
			throw expectedErr;
		}),
		err => err === expectedErr,
	);
	assert.deepEqual(closed, [0, 1]);
});

// @terra-test-id browser.close-fallback-errors
test('session close fallback attempts both resources and ignores cleanup failures', async () => {
	const closed = [];
	await closeWorkflowSession({
		context: {
			close: async () => {
				closed.push('context');
				throw new Error('context close failed');
			},
		},
		browser: {
			close: async () => {
				closed.push('browser');
				throw new Error('browser close failed');
			},
		},
	});
	assert.deepEqual(closed, ['context', 'browser']);
	let delegatedCloseCount = 0;
	await closeWorkflowSession({ browser: {}, context: {}, close: async () => delegatedCloseCount++ });
	assert.equal(delegatedCloseCount, 1);
});

// @terra-test-id browser.authenticate-interactive-state
test('interactive authentication saves state and returns in the requested browser mode', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-'));
	const storageStatePath = path.join(root, 'private', 'storage-state.json');
	const headedModes = [];
	const closedModes = [];
	let interactiveStarts = 0;
	try {
		const session = await authenticateWorkflow({
			sessionName: 'test-workflow',
			storageStatePath,
			interactive: true,
			timeoutMs: 100,
			createSession: async ({ headed }) => {
				headedModes.push(headed);
				return {
					browser: {},
					context: {
						authenticated:
							headed ||
							(await access(storageStatePath).then(
								() => true,
								() => false,
							)),
						/**
						 * Writes the simulated browser's authentication state to the requested file.
						 *
						 * @param target - Destination file requested by the workflow.
						 */
						async storageState({ path: tgt }) {
							await mkdir(path.dirname(tgt), { recursive: true });
							await writeFile(tgt, JSON.stringify({ cookies: [], origins: [] }));
						},
					},
					close: async () => closedModes.push(headed),
				};
			},
			open: async ctx => ctx,
			isReady: async ctx => ctx.authenticated,
			onInteractiveStart: () => {
				interactiveStarts++;
			},
		});

		assert.deepEqual(headedModes, [false, true, false]);
		assert.deepEqual(closedModes, [false, true]);
		assert.equal(interactiveStarts, 1);
		assert.equal(session.storageStatePath, storageStatePath);
		assert.deepEqual(JSON.parse(await readFile(storageStatePath, 'utf8')), { cookies: [], origins: [] });
		if (process.platform !== 'win32') {
			assert.equal((await stat(path.dirname(storageStatePath))).mode & 0o777, 0o700);
			assert.equal((await stat(storageStatePath)).mode & 0o777, 0o600);
		}
		await session.close();
		assert.deepEqual(closedModes, [false, true, false]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate.interactive-start-failure
test('interactive-start callback failures close the currently open session and preserve the callback error', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-start-failure-'));
	const storageStatePath = path.join(root, 'state.json');
	const closedModes = [];
	const callbackErr = new Error('interactive sign-in notice failed');
	try {
		await assert.rejects(
			authenticateWorkflow({
				sessionName: 'test-workflow',
				storageStatePath,
				interactive: true,
				timeoutMs: 100,
				createSession: async ({ headed }) => ({
					browser: {},
					context: {
						async storageState() {
							assert.fail('state must not be saved before interactive sign-in succeeds');
						},
					},
					close: async () => closedModes.push(headed),
				}),
				open: async ctx => ctx,
				isReady: async () => false,
				onInteractiveStart: () => {
					throw callbackErr;
				},
			}),
			err => err === callbackErr,
		);
		assert.deepEqual(closedModes, [false, true]);
		await assert.rejects(access(storageStatePath));
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-required-capture
test('non-interactive authentication rejects invalid state and closes its session', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-required-'));
	let closed = 0;
	let storageSaved = false;
	const capturedFailures = [];
	try {
		await assert.rejects(
			authenticateWorkflow({
				sessionName: 'test-workflow',
				storageStatePath: path.join(root, 'storage-state.json'),
				authenticationRequiredMessage: 'Sign-in is required.',
				createSession: async () => ({ browser: {}, context: { storageState: async () => (storageSaved = true) }, close: async () => closed++ }),
				open: async ctx => ctx,
				isReady: async () => false,
				captureFailure: async (_context, reason) => capturedFailures.push(reason),
			}),
			/Sign-in is required\./u,
		);
		assert.equal(closed, 1);
		assert.equal(storageSaved, false);
		assert.deepEqual(capturedFailures, ["Saved browser state did not pass this workflow's readiness check."]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-open-failure
test('authentication closes a created session when opening the workflow fails', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-open-failure-'));
	const openingErr = new Error('Could not open the workflow page.');
	let closed = 0;
	try {
		await assert.rejects(
			authenticateWorkflow({
				sessionName: 'test-workflow',
				storageStatePath: path.join(root, 'storage-state.json'),
				createSession: async () => ({ browser: {}, context: {}, close: async () => closed++ }),
				open: async () => {
					throw openingErr;
				},
				isReady: async () => true,
			}),
			err => err === openingErr,
		);
		assert.equal(closed, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-readiness-failure
test('authentication propagates readiness errors, closes the session, and skips invalid-state capture', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-readiness-failure-'));
	const readinessErr = new Error('The application readiness check failed.');
	const capturedFailures = [];
	let closed = 0;
	try {
		await assert.rejects(
			authenticateWorkflow({
				sessionName: 'test-workflow',
				storageStatePath: path.join(root, 'storage-state.json'),
				createSession: async () => ({ browser: {}, context: {}, close: async () => closed++ }),
				open: async ctx => ctx,
				isReady: async () => {
					throw readinessErr;
				},
				captureFailure: async (_context, reason) => capturedFailures.push(reason),
			}),
			err => err === readinessErr,
		);
		assert.equal(closed, 1);
		assert.deepEqual(capturedFailures, []);
		await assert.rejects(access(path.join(root, 'storage-state.json')));
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-default-launch
test('default authentication loads saved state, saves private state, and closes Chromium once', async t => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-default-'));
	const storageStatePath = path.join(root, 'private', 'state.json');
	await mkdir(path.dirname(storageStatePath), { recursive: true });
	await writeFile(storageStatePath, JSON.stringify({ cookies: [], origins: [] }));
	let launchOpts;
	let ctxOpts;
	let ctxCloseCount = 0;
	let browserCloseCount = 0;
	let storageStateWrites = 0;
	const ctx = {
		storageState: async ({ path: tgt }) => {
			storageStateWrites++;
			await writeFile(tgt, JSON.stringify({ cookies: [], origins: [] }));
		},
		close: async () => ctxCloseCount++,
	};
	// hygiene-ignore single-use -- The mock returns one captured browser object whose close count is observed after authentication.
	const browser = {
		newContext: async opts => {
			ctxOpts = opts;
			return ctx;
		},
		close: async () => browserCloseCount++,
	};
	t.mock.method(chromium, 'launch', async opts => {
		launchOpts = opts;
		return browser;
	});
	try {
		const session = await authenticateWorkflow({ sessionName: 'default-browser-test', storageStatePath, open: async openedCtx => openedCtx, isReady: async openedCtx => openedCtx === ctx });

		assert.deepEqual(launchOpts, { headless: true });
		assert.deepEqual(ctxOpts, { acceptDownloads: true, storageState: storageStatePath });
		assert.equal(session.context, ctx);
		assert.equal(session.storageStatePath, storageStatePath);
		assert.equal(storageStateWrites, 1);
		if (process.platform !== 'win32') {
			assert.equal((await stat(path.dirname(storageStatePath))).mode & 0o777, 0o700);
			assert.equal((await stat(storageStatePath)).mode & 0o777, 0o600);
		}
		await session.close();
		await session.close();
		assert.equal(ctxCloseCount, 1);
		assert.equal(browserCloseCount, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-state-save-failure
test('authentication preserves a state-save error and closes the successful session', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-save-failure-'));
	const storageStatePath = path.join(root, 'private', 'storage-state.json');
	const saveErr = new Error('could not serialize authenticated state');
	let closed = 0;
	try {
		await assert.rejects(
			authenticateWorkflow({
				sessionName: 'state-save-failure',
				storageStatePath,
				createSession: async () => ({
					browser: {},
					context: {
						storageState: async () => {
							throw saveErr;
						},
					},
					close: async () => closed++,
				}),
				open: async ctx => ctx,
				isReady: async () => true,
			}),
			err => err === saveErr,
		);
		assert.equal(closed, 1);
		await assert.rejects(access(storageStatePath), { code: 'ENOENT' });
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-polls-until-ready
test('interactive authentication waits for readiness before saving and returning', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-poll-'));
	const storageStatePath = path.join(root, 'state.json');
	let readyChecks = 0;
	let closed = 0;
	try {
		// hygiene-ignore single-use -- Keep the awaited browser session handle until its state and cleanup assertions complete.
		const session = await authenticateWorkflow({
			sessionName: 'polling-test',
			storageStatePath,
			headed: true,
			interactive: true,
			timeoutMs: 500,
			createSession: async () => ({ browser: {}, context: { storageState: async ({ path: tgt }) => writeFile(tgt, '{}') }, close: async () => closed++ }),
			open: async () => ({}),
			isReady: async () => ++readyChecks > 1,
		});
		assert.equal(readyChecks, 2);
		assert.equal(await readFile(storageStatePath, 'utf8'), '{}');
		assert.equal(closed, 0);
		await session.close();
		assert.equal(closed, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id browser.authenticate-interactive-timeout
test('interactive authentication timeout closes the session without persisting unauthenticated state', async t => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'browser-auth-timeout-'));
	const storageStatePath = path.join(root, 'state.json');
	let closed = 0;
	let saved = false;
	// hygiene-ignore single-use -- Keep the mutable clock counter in the mock closure so timeout progression is deterministic.
	let nowCalls = 0;
	t.mock.method(Date, 'now', () => (nowCalls++ === 0 ? 0 : 1));
	try {
		await assert.rejects(
			authenticateWorkflow({
				sessionName: 'timeout-test',
				storageStatePath,
				headed: true,
				interactive: true,
				timeoutMs: 1,
				createSession: async () => ({ browser: {}, context: { storageState: async () => (saved = true) }, close: async () => closed++ }),
				open: async () => ({}),
				isReady: async () => false,
			}),
			/Interactive authentication timed out/u,
		);
		assert.equal(closed, 1);
		assert.equal(saved, false);
		assert.equal(
			await access(storageStatePath).then(
				() => true,
				() => false,
			),
			false,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
