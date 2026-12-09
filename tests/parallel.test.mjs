/**
 * tests/parallel.test.mjs
 * Checks bounded workflow scheduling and cancellation.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import fsPromises from 'node:fs/promises';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireWorkflowSlot, resolveWorkerCount, runQueued } from '@terra-symposium/scraping/workflows/parallel';

// DATA
import { URL } from 'node:url';

// Confirms worker-count overrides keep their documented precedence and validation.

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id parallel.resolve-worker-count
test('worker count resolves CLI, domain, environment, and fallback values', () => {
	assert.equal(resolveWorkerCount(3, 'courses', { argv: ['node', 'script', '--workers=2'], env: { PW_COURSES_WORKERS: '4' } }), 2);
	assert.equal(resolveWorkerCount(3, 'courses', { argv: ['node', 'script', '--workers', '5'], env: { PW_COURSES_WORKERS: '4' } }), 5);
	assert.equal(resolveWorkerCount(3, 'courses', { argv: ['node', 'script'], env: { PW_COURSES_WORKERS: '4', PW_WORKERS: '6' } }), 4);
	assert.equal(resolveWorkerCount(3, undefined, { argv: ['node', 'script'], env: { PW_WORKERS: '0' } }), 3);
	assert.equal(resolveWorkerCount(3, undefined, { argv: ['node', 'script', '--workers', '1.5'], env: { PW_WORKERS: '2.5' } }), 3);
	assert.equal(resolveWorkerCount(9, 'courses', { argv: ['node', 'script'], env: { PW_COURSES_WORKERS: '9007199254740992', PW_WORKERS: '4' } }), 4);
	assert.equal(resolveWorkerCount(0, undefined, { argv: ['node', 'script'], env: {} }), 1);
});
// Verifies queue workers respect their limit and return failures in input order.
// @terra-test-id parallel.run-queued
test('queued work stays bounded and sorts worker failures by input index', async () => {
	let aWorkers = 0;
	let maxWorkers = 0;
	const completed = [];
	// hygiene-ignore single-use -- Await the queue before asserting its observed concurrency and completion order.
	const failures = await runQueued([0, 1, 2, 3], 2, async (item, i) => {
		aWorkers++;
		maxWorkers = Math.max(maxWorkers, aWorkers);
		try {
			await delay(item === 1 ? 15 : 2);
			if (item > 0) throw new Error(`item-${item}`);
			completed.push(i);
		} finally {
			aWorkers--;
		}
	});
	assert.equal(maxWorkers, 2);
	assert.deepEqual(completed, [0]);
	assert.deepEqual(
		failures.map(f => f.index),
		[1, 2, 3],
	);
});
// Confirms a workflow slot can be cancelled while occupied and released more than once.
// @terra-test-id parallel.acquire-slot
test('workflow slots release idempotently and honor cancellation', async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-slot-'));
	try {
		const release = await acquireWorkflowSlot({ name: 'parallel-test', size: 1, directory: dir, pollMs: 1 });
		const controller = new globalThis.AbortController();
		controller.abort(new Error('cancelled'));
		await assert.rejects(acquireWorkflowSlot({ name: 'parallel-test', size: 1, directory: dir, signal: controller.signal }), /cancelled/u);
		const reasonlessController = new globalThis.AbortController();
		reasonlessController.abort(null);
		await assert.rejects(acquireWorkflowSlot({ name: 'parallel-test', size: 1, directory: dir, signal: reasonlessController.signal }), /Workflow slot acquisition was aborted/u);
		await release();
		await release();
		await (
			await acquireWorkflowSlot({ name: 'parallel-test', size: 1, directory: dir, pollMs: 1 })
		)();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.chmod-unsupported
test('workflow slots remain usable when the platform cannot chmod its lock directory', async t => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-slot-chmod-unsupported-'));
	t.mock.method(fsPromises, 'chmod', async () => {
		throw Object.assign(new Error('chmod is unsupported'), { code: 'ENOTSUP' });
	});
	syncBuiltinESMExports();
	try {
		// hygiene-ignore single-use -- Keep the async release closure named so the test controls lock release order explicitly.
		const release = await acquireWorkflowSlot({ name: 'chmod-unsupported-test', size: 1, directory: dir });
		const lockPath = path.join(dir, '0.lock');
		assert.equal(await readFile(lockPath, 'utf8'), `${process.pid}\n`);
		await release();
		await assert.rejects(readFile(lockPath), { code: 'ENOENT' });
	} finally {
		t.mock.restoreAll();
		syncBuiltinESMExports();
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.reject-invalid-pool-size
test('workflow slot rejects invalid pool sizes before creating its lock directory', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-slot-invalid-size-'));
	const dir = path.join(root, 'locks');
	try {
		for (const size of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
			await assert.rejects(acquireWorkflowSlot({ name: 'invalid-size-test', size, directory: dir }), /Workflow slot size must be a positive integer/u);
		}
		await assert.rejects(access(dir), { code: 'ENOENT' });
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.acquire-slot-wait-abort
test('workflow slot waiting stops promptly when its abort signal fires', async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-slot-wait-abort-'));
	try {
		// hygiene-ignore single-use -- Keep the async release closure named so the test controls lock release order explicitly.
		const release = await acquireWorkflowSlot({ name: 'parallel-wait-abort', size: 1, directory: dir, pollMs: 1_000 });
		const controller = new globalThis.AbortController();
		// hygiene-ignore single-use -- Keep the pending acquisition promise named so the test verifies it remains blocked before release.
		const waiting = acquireWorkflowSlot({ name: 'parallel-wait-abort', size: 1, directory: dir, pollMs: 1_000, signal: controller.signal });
		await delay(20);
		controller.abort(new Error('cancelled while waiting'));
		await assert.rejects(waiting, /cancelled while waiting/u);
		await release();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.reclaim-lock
test('workflow slots reclaim malformed lock records before acquiring a slot', { timeout: 2_000 }, async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-stale-lock-'));
	const lockPath = path.join(dir, '0.lock');
	try {
		await writeFile(lockPath, 'not-a-process-id\n');
		// hygiene-ignore single-use -- Keep acquisition and release explicit around lock ownership assertions.
		const release = await acquireWorkflowSlot({ name: 'stale-lock-test', size: 1, directory: dir, pollMs: 1 });
		assert.equal(await readFile(lockPath, 'utf8'), `${process.pid}\n`);
		await release();
		await assert.rejects(readFile(lockPath), { code: 'ENOENT' });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.acquire-slot-partial-lock-cleanup
test('workflow slot acquisition closes and removes a lock when writing its owner fails', async t => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-slot-write-failure-'));
	const lockPath = path.join(dir, '0.lock');
	const writeErr = new Error('could not write lock owner');
	let closeCount = 0;
	// hygiene-ignore single-use -- Keep the original open callback so the mock can restore and compare the consumer implementation.
	const originalOpen = fsPromises.open;
	t.mock.method(fsPromises, 'open', async (filePath, ...args) => {
		const handle = await originalOpen(filePath, ...args);
		if (String(filePath) !== lockPath) return handle;
		return {
			writeFile: async () => {
				throw writeErr;
			},
			close: async () => {
				closeCount++;
				await handle.close();
			},
		};
	});
	syncBuiltinESMExports();
	try {
		await assert.rejects(acquireWorkflowSlot({ name: 'write-failure-test', size: 1, directory: dir }), err => err === writeErr);
		assert.equal(closeCount, 1);
		await assert.rejects(readFile(lockPath), { code: 'ENOENT' });
	} finally {
		t.mock.restoreAll();
		syncBuiltinESMExports();
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.reclaim-dead-process
test('workflow slots reclaim a lock owned by an exited process', { timeout: 2_000 }, async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-dead-lock-'));
	const lockPath = path.join(dir, '0.lock');
	try {
		const staleWorker = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
		const deadPid = await new Promise((res, reject) => {
			staleWorker.once('error', reject);
			staleWorker.once('exit', () => res(staleWorker.pid));
		});
		assert.ok(deadPid);
		await writeFile(lockPath, `${deadPid}\n`);

		// hygiene-ignore single-use -- Keep the async release closure named so the test controls lock release order explicitly.
		const release = await acquireWorkflowSlot({ name: 'dead-lock-test', size: 1, directory: dir, pollMs: 1 });
		assert.equal(await readFile(lockPath, 'utf8'), `${process.pid}\n`);
		await release();
		await assert.rejects(readFile(lockPath), { code: 'ENOENT' });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.preserve-inaccessible-lock
test('workflow slots preserve locks owned by a process that cannot be probed', async t => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'workflow-inaccessible-lock-'));
	const lockPath = path.join(dir, '0.lock');
	const controller = new globalThis.AbortController();
	let markProbed;
	// hygiene-ignore single-use -- Keep the probe state named so the concurrency assertion observes when the callback starts.
	const probed = new Promise(res => {
		markProbed = res;
	});
	t.mock.method(process, 'kill', () => {
		markProbed();
		throw Object.assign(new Error('permission denied'), { code: 'EPERM' });
	});
	try {
		await writeFile(lockPath, '42424242\n');
		// hygiene-ignore single-use -- Keep the pending acquisition promise named so the test verifies it remains blocked before release.
		const waiting = acquireWorkflowSlot({ name: 'inaccessible-lock-test', size: 1, directory: dir, pollMs: 1_000, signal: controller.signal });
		await probed;
		assert.equal(await readFile(lockPath, 'utf8'), '42424242\n');
		controller.abort(new Error('stop after lock check'));
		await assert.rejects(waiting, /stop after lock check/u);
		assert.equal(await readFile(lockPath, 'utf8'), '42424242\n');
	} finally {
		t.mock.restoreAll();
		await rm(dir, { recursive: true, force: true });
	}
});

// @terra-test-id parallel.cross-process-lock
test('workflow slots serialize acquisitions across processes', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-process-lock-'));
	// hygiene-ignore single-use -- Both child workers receive the same lock directory captured before launch.
	const lockDir = path.join(root, 'locks');
	const eventPath = path.join(root, 'events.txt');
	// hygiene-ignore single-use -- Both child processes execute the same precomputed fixture source.
	const src = `
		import { appendFile } from 'node:fs/promises';
		import { setTimeout as delay } from 'node:timers/promises';
		import { acquireWorkflowSlot } from ${JSON.stringify(new URL('../dist/workflows/parallel.js', import.meta.url).href)};
		const [lockDir, eventPath, workerId] = process.argv.slice(1);
		const release = await acquireWorkflowSlot({ name: 'parallel-test', size: 1, directory: lockDir, pollMs: 2 });
		try {
			await appendFile(eventPath, '+' + workerId + '\\n');
			await delay(30);
			await appendFile(eventPath, '-' + workerId + '\\n');
		} finally {
			await release();
		}
	`;
	/**
	 * Starts a child process that acquires the shared workflow slot.
	 *
	 * @param id Label written to the process event log.
	 *
	 * @returns A promise that settles when the child process exits successfully.
	 */
	const runWorker = id =>
		new Promise((res, reject) => {
			const worker = spawn(process.execPath, ['--input-type=module', '--eval', src, lockDir, eventPath, id], { stdio: 'ignore' });
			worker.once('error', reject);
			worker.once('exit', (code, signal) => {
				if (code === 0) res(undefined);
				else reject(new Error(`Workflow lock worker exited with code ${code} and signal ${signal}.`));
			});
		});
	try {
		await Promise.all([runWorker('first'), runWorker('second')]);
		const a = new Set();
		for (const e of (await readFile(eventPath, 'utf8')).trim().split('\n')) {
			const [op, id] = [e[0], e.slice(1)];
			if (op === '+') {
				assert.equal(a.size, 0, 'a second process entered while the workflow slot was occupied');
				a.add(id);
			} else {
				assert.equal(a.delete(id), true, 'a process released a slot it did not own');
			}
		}
		assert.equal(a.size, 0);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
