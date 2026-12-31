/**
 * tests/browser-native.test.mjs
 * Verifies session ownership against a disposable loopback origin in real Chromium.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { authenticateWorkflow, launchWorkflowSession, withWorkflowSession } from '@terra-symposium/scraping/workflows/browser';

const executablePath = process.env.SCRAPING_CHROMIUM_PATH;

// @terra-test-id browser.native-reuse
test('Chromium rejects anonymous visits and reuses only verified state', async t => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'scraping-native-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const storageStatePath = path.join(dir, 'state.json');
	const server = createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html');
		res.setHeader('Cache-Control', 'no-store');
		if (req.url === '/login?account=fixture') {
			res.writeHead(303, { Location: '/', 'Set-Cookie': 'fixture=ready; HttpOnly; SameSite=Strict; Path=/' });
			return res.end();
		}
		if (req.url !== '/') return res.end();
		res.end(
			req.headers.cookie === 'fixture=ready'
				? '<h1>Private workspace</h1>'
				: '<h1>Local sign-in</h1><form action="/login"><label>Account<input name="account"></label><button>Continue</button></form>',
		);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => new Promise(res => server.close(res)));
	const origin = 'http://127.0.0.1:' + server.address().port;
	const owned = [];
	const errs = [];
	const authOpts = {
		sessionName: 'fixture',
		storageStatePath,
		interactive: false,
		async createSession(opts) {
			const session = await launchWorkflowSession({ ...opts, executablePath });
			owned.push(session.browser);
			t.after(session.close);
			await session.context.route('**/*', route => {
				const url = new URL(route.request().url());
				if (url.origin === origin) return route.continue();
				errs.push(url.origin);
				return route.abort();
			});
			return session;
		},
		async open(ctx) {
			const page = await ctx.newPage();
			page.setDefaultTimeout(5000);
			page.on('pageerror', err => errs.push(err.message));
			// hygiene-ignore single-use -- Capture the timestamp before navigation; inlining it after the awaits would erase the actual measured interval.
			const start = performance.now();
			await page.goto(origin);
			await page.getByRole('heading').waitFor();
			const elapsed = performance.now() - start;
			t.diagnostic('Navigation ' + owned.length + ' took ' + (elapsed / 1000).toFixed(3) + ' s' + (elapsed >= 2000 ? ' warning' : ''));
			assert.ok(elapsed < 5000);
			return page;
		},
		isReady: page => page.getByRole('heading', { name: 'Private workspace' }).isVisible(),
	};
	const failures = [];
	await assert.rejects(
		authenticateWorkflow({
			...authOpts,
			async captureFailure(page, reason) {
				assert.ok(await page.getByRole('heading', { name: 'Local sign-in' }).isVisible());
				assert.deepEqual(await page.context().cookies(), []);
				failures.push(reason);
			},
		}),
		{ message: 'Authentication is required. Enable interactive sign-in to continue.' },
	);
	assert.deepEqual(failures, ["Saved browser state did not pass this workflow's readiness check."]);
	assert.equal(owned[0].isConnected(), false);
	await assert.rejects(readFile(storageStatePath), { code: 'ENOENT' });

	const signed = await authenticateWorkflow({
		...authOpts,
		async open(ctx) {
			const page = await authOpts.open(ctx);
			if (process.env.SCRAPING_EVIDENCE_DIR) await page.screenshot({ path: path.join(process.env.SCRAPING_EVIDENCE_DIR, 'anonymous.png') });
			await page.getByLabel('Account').fill('fixture');
			await page.getByRole('button', { name: 'Continue' }).click();
			await page.getByRole('heading', { name: 'Private workspace' }).waitFor();
			return page;
		},
	});
	await signed.close();
	assert.equal(signed.browser.isConnected(), false);
	const { cookies } = JSON.parse(await readFile(storageStatePath, 'utf8'));
	assert.equal(cookies.length, 1);
	assert.equal(cookies[0].name, 'fixture');
	assert.equal(cookies[0].value, 'ready');
	const reopened = await authenticateWorkflow(authOpts);
	assert.notEqual(reopened.browser, signed.browser);
	assert.ok(await authOpts.isReady(reopened.value));
	if (process.env.SCRAPING_EVIDENCE_DIR) await reopened.value.screenshot({ path: path.join(process.env.SCRAPING_EVIDENCE_DIR, 'reopened.png') });
	await reopened.close();
	assert.equal(reopened.browser.isConnected(), false);
	assert.deepEqual(errs, []);
});

// @terra-test-id browser.native-cleanup
test('Chromium closes after callback success and preserves the exact thrown error', async t => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'scraping-cleanup-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const opts = { executablePath, storageStatePath: path.join(dir, 'state.json') };
	assert.equal((await withWorkflowSession(opts, async session => session.browser)).isConnected(), false);
	const expected = new Error('fixture callback failed');
	let failed;
	await assert.rejects(
		withWorkflowSession(opts, async session => {
			failed = session.browser;
			throw expected;
		}),
		err => err === expected,
	);
	assert.equal(failed.isConnected(), false);
});
