/**
 * tests/collection.test.mjs
 * Checks collected source provenance and completeness.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkCollection, safeSourceUrl } from '@terra-symposium/scraping';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id collection.safe-source-url
test('source provenance strips secrets and rejects non-web URLs', () => {
	assert.equal(safeSourceUrl('https://user:password@example.edu/page?token=secret#part'), 'https://example.edu/page');
	assert.throws(() => safeSourceUrl('file:///private/session.json'), /HTTP or HTTPS/);
});

// @terra-test-id collection.safe-source-url-malformed
test('source provenance accepts ordinary HTTP and rejects malformed URL text', () => {
	assert.equal(safeSourceUrl('http://example.edu/page?token=private#section'), 'http://example.edu/page');
	assert.throws(() => safeSourceUrl('https://[malformed'), TypeError);
});

// @terra-test-id collection.check.partial-captures
test('partial captures keep a reason per inaccessible item and detect duplicate IDs', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'scraping-collection-'));
	try {
		const file = path.join(root, 'page.txt');
		await writeFile(file, 'Visible page');
		const captured = { sourceId: 'page-1', title: 'Page', section: 'Week 1', safeUrl: 'https://example.edu/page', type: 'page', status: 'captured', localPath: file, reason: null };
		const restricted = {
			sourceId: 'page-2',
			title: 'Locked page',
			section: 'Week 1',
			safeUrl: 'https://example.edu/locked',
			type: 'restricted',
			status: 'restricted',
			localPath: null,
			reason: 'Locked in Canvas',
		};
		assert.deepEqual(await checkCollection([captured, restricted]), []);
		assert.match((await checkCollection([captured, captured]))[0], /Repeated source ID/);
		assert.match((await checkCollection([{ ...restricted, reason: null }]))[0], /Missing reason/);
		assert.match((await checkCollection([{ ...captured, safeUrl: 'https://example.edu/page?token=secret' }]))[0], /Unsafe source URL/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id collection.check.required-fields
test('collection validation reports missing identity, invalid provenance, and a captured row without a file', async () => {
	// hygiene-ignore single-use -- Keep the invalid record fixture named so the validation result is tied to the malformed input.
	const invalid = { sourceId: '', title: '', section: '', safeUrl: 'file:///private/session.json', type: 'file', status: 'captured', localPath: null, reason: null };

	assert.deepEqual(await checkCollection([invalid]), ['Missing item identity or label.', 'Invalid source URL: ', 'Captured item has no file: ']);
});

// @terra-test-id collection.check.unknown-status
test('collection validation rejects a status outside the import contract', async () => {
	// hygiene-ignore single-use -- Keep the source item fixture named so validation and expected metadata share one record.
	const item = { sourceId: 'page-unknown', title: 'Unexpected state', section: 'Week 1', safeUrl: 'https://example.edu/page', type: 'page', status: 'downloaded', localPath: null, reason: null };

	assert.deepEqual(await checkCollection([item]), ['Invalid item status: page-unknown']);
});

// @terra-test-id collection.check.status-reasons
test('collection status rules accept linked and explicit duplicates but require reasons for unavailable items', async () => {
	const base = { title: 'Page', section: 'Week 1', safeUrl: 'https://example.edu/page', type: 'page', localPath: null, reason: null };
	// hygiene-ignore single-use -- Keep the linked item distinct so the domain status assertion remains readable.
	const linked = { ...base, sourceId: 'linked', status: 'linked' };
	// hygiene-ignore single-use -- Keep the duplicate item distinct so duplicate handling is asserted against its own record.
	const duplicate = { ...base, sourceId: 'linked', status: 'duplicate' };
	assert.deepEqual(await checkCollection([linked, duplicate]), []);

	for (const status of ['inaccessible', 'restricted', 'excluded']) {
		// hygiene-ignore single-use -- Keep the missing-reason fixture named so the required-field failure is explicit.
		const missingReason = { ...base, sourceId: `${status}-item`, status };
		assert.deepEqual(await checkCollection([missingReason]), [`Missing reason: ${status}-item`]);
	}
	assert.deepEqual(await checkCollection([{ ...base, sourceId: 'inaccessible-with-reason', status: 'inaccessible', reason: 'Page access was denied.' }]), []);
});

// @terra-test-id collection.check.missing-file
test('captured paths must exist and explicitly marked duplicate rows are accepted', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'scraping-duplicate-'));
	try {
		const file = path.join(root, 'notes.txt');
		await writeFile(file, 'Captured notes');
		const item = { sourceId: 'file-7', title: 'Lesson notes', section: 'Week 2', safeUrl: 'https://example.edu/files/7', type: 'file', status: 'captured', localPath: file, reason: null };

		assert.deepEqual(await checkCollection([{ ...item, localPath: path.join(root, 'missing.txt') }]), ['Missing captured file: file-7']);
		assert.deepEqual(await checkCollection([item, { ...item, status: 'duplicate', localPath: null }]), []);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
