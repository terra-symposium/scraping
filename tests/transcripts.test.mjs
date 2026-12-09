/**
 * tests/transcripts.test.mjs
 * Checks transcript inventory output and input safety.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// DATA
import { URL } from 'node:url';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Runs the inventory command against temporary local fixtures without launching a browser or making network requests.
 *
 * @param {string[]} args - Command-line arguments forwarded to the inventory script.
 *
 * @return {import('node:child_process').SpawnSyncReturns<string>} Captured process output and exit status.
 */
function runTranscriptInventory(args) {
	return spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli/transcripts.mjs', import.meta.url)), ...args], { encoding: 'utf8' });
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id transcripts.inventory-provenance-output
test('transcript inventory reports coverage and removes URL secrets from mapped metadata', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-inventory-'));
	const input = path.join(root, 'sources');
	const output = path.join(root, 'inventory');
	const mappingPath = path.join(root, 'mapping.json');
	const expectedPath = path.join(root, 'expected.json');
	try {
		const lecturePath = path.join(input, 'Week 01', 'Lecture 01 transcript.txt');
		await mkdir(path.dirname(lecturePath), { recursive: true });
		await mkdir(path.join(input, 'duplicate'), { recursive: true });
		await writeFile(lecturePath, 'lecture transcript');
		await writeFile(path.join(input, 'duplicate', 'Week 01 recording.vtt'), 'lecture transcript');
		await writeFile(path.join(input, 'Week 02 session 02.srt'), 'second week transcript');
		await writeFile(path.join(input, 'Week 03 notes.md'), 'not a transcript');
		await writeFile(
			mappingPath,
			JSON.stringify({
				sources: {
					'.\\Week 01\\Lecture 01 transcript.txt': {
						week: 1,
						recordingUrl: 'https://user:password@example.edu/watch?token=private#session',
						meetingTitle: 'Lecture 01',
						platform: 'Zoom',
						captureMethod: 'caption-export',
						transcriptOrigin: 'captions',
						expectedIds: ['meeting-01'],
						privateNote: 'must not be copied into reports',
					},
				},
			}),
		);
		await writeFile(
			expectedPath,
			JSON.stringify({
				meetings: [
					{ id: 'meeting-01', week: 1, matchAny: ['Lecture 01'] },
					{ id: 'missing-02', week: 2 },
				],
			}),
		);

		const result = runTranscriptInventory([`--input=${input}`, `--output=${output}`, '--weeks=2', `--mapping=${mappingPath}`, `--expected=${expectedPath}`]);

		assert.equal(result.status, 0, result.stderr);
		const manifestText = await readFile(path.join(output, 'transcripts-manifest.json'), 'utf8');
		const manifest = JSON.parse(manifestText);
		const lecture = manifest.weeks[0].files.find(file => file.source === 'Week 01/Lecture 01 transcript.txt');
		assert.equal(manifest.transcriptFileCount, 3);
		assert.equal(lecture.mappingMatch, 'relative-path');
		assert.equal(lecture.metadata.recordingUrl, 'https://example.edu/watch');
		assert.equal(lecture.provenanceStatus, 'recorded');
		assert.equal(manifest.expectedWeeks, 2);
		assert.equal(manifest.weeks[0].status, 'found');
		assert.equal(manifest.weeks[0].duplicateSources.length, 1);
		assert.equal(manifest.weeks[1].status, 'partial');
		assert.equal(manifest.missingExpectedMeetings[0].id, 'missing-02');
		assert.equal(
			manifest.unmatchedSources.some(src => src.source.endsWith('Week 03 notes.md')),
			false,
		);
		assert.doesNotMatch(manifestText, /user:password|token=private|#session|must not be copied/u);
		assert.match(await readFile(path.join(output, 'Week-01.txt'), 'utf8'), /lecture transcript/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.recording-url-http-only
test('transcript inventory omits non-web recording URLs and redacts secrets from web URLs', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-recording-url-'));
	const input = path.join(root, 'sources');
	const output = path.join(root, 'inventory');
	const mappingPath = path.join(root, 'mapping.json');
	try {
		await mkdir(input, { recursive: true });
		await writeFile(path.join(input, 'Week 01 Recording Alpha.txt'), 'first transcript');
		await writeFile(path.join(input, 'Week 01 Recording Beta.txt'), 'second transcript');
		await writeFile(
			mappingPath,
			JSON.stringify({
				sources: {
					'Week 01 Recording Alpha.txt': { recordingUrl: 'file:///private/session.txt?token=local-secret' },
					'Week 01 Recording Beta.txt': { recordingUrl: 'https://user:password@example.edu/watch?token=remote-secret#session' },
				},
			}),
		);

		const result = runTranscriptInventory([`--input=${input}`, `--output=${output}`, '--weeks=1', `--mapping=${mappingPath}`]);

		assert.equal(result.status, 0, result.stderr);
		const manifestText = await readFile(path.join(output, 'transcripts-manifest.json'), 'utf8');
		const files = JSON.parse(manifestText).weeks[0].files;
		assert.equal(files[0].metadata.recordingUrl, undefined);
		assert.equal(files[1].metadata.recordingUrl, 'https://example.edu/watch');
		assert.doesNotMatch(manifestText, /file:\/\/\/private|local-secret|user:password|remote-secret|#session/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.ambiguous-mapping
test('transcript inventory withholds ambiguous basename metadata from every matching source', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-ambiguous-mapping-'));
	const input = path.join(root, 'sources');
	const output = path.join(root, 'inventory');
	const mappingPath = path.join(root, 'mapping.json');
	try {
		await mkdir(path.join(input, 'Week 01'), { recursive: true });
		await mkdir(path.join(input, 'Week 02'), { recursive: true });
		await writeFile(path.join(input, 'Week 01', 'Transcript.txt'), 'week one transcript');
		await writeFile(path.join(input, 'Week 02', 'Transcript.txt'), 'week two transcript');
		await writeFile(
			mappingPath,
			JSON.stringify({
				sources: {
					'archive-a/Transcript.txt': { week: 9, meetingTitle: 'Wrong source A', platform: 'Zoom', captureMethod: 'manual' },
					'archive-b/Transcript.txt': { week: 8, meetingTitle: 'Wrong source B', platform: 'Teams', captureMethod: 'manual' },
				},
			}),
		);

		const result = runTranscriptInventory([`--input=${input}`, `--output=${output}`, '--weeks=2', `--mapping=${mappingPath}`]);

		assert.equal(result.status, 0, result.stderr);
		const manifestText = await readFile(path.join(output, 'transcripts-manifest.json'), 'utf8');
		const manifest = JSON.parse(manifestText);
		const files = manifest.weeks.flatMap(week => week.files);
		assert.equal(files.length, 2);
		assert.deepEqual(
			files.map(file => file.mappingMatch),
			['ambiguous-basename', 'ambiguous-basename'],
		);
		assert.deepEqual(
			files.map(file => file.weekEvidence.method),
			['path-pattern', 'path-pattern'],
		);
		assert.deepEqual(
			files.map(file => file.metadata),
			[{}, {}],
		);
		assert.deepEqual(
			manifest.unmatchedSources.map(src => src.reason),
			['ambiguous-mapping-basename', 'ambiguous-mapping-basename'],
		);
		assert.doesNotMatch(manifestText, /Wrong source|archive-a|archive-b/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.expected-statuses
test('expected meetings distinguish wrong-week, unresolved-week, and optional gaps', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-expected-status-'));
	const input = path.join(root, 'sources');
	const output = path.join(root, 'inventory');
	const mappingPath = path.join(root, 'mapping.json');
	const expectedPath = path.join(root, 'expected.json');
	try {
		await mkdir(path.join(input, 'Week 01'), { recursive: true });
		await writeFile(path.join(input, 'Week 01', 'class-03 transcript.txt'), 'numbered lecture');
		await writeFile(path.join(input, 'General transcript.txt'), 'unassigned orientation');
		await writeFile(
			mappingPath,
			JSON.stringify({
				sources: {
					'General transcript.txt': { expectedIds: ['orientation@2026'] },
				},
			}),
		);
		await writeFile(
			expectedPath,
			JSON.stringify({
				meetings: [
					{ id: 'class-03', week: 2, title: 'Class three' },
					{ id: 'orientation', week: 3, matchAny: ['orientation@2026'] },
					{ id: 'optional-missing', week: 2, required: false },
				],
			}),
		);

		const result = runTranscriptInventory([`--input=${input}`, `--output=${output}`, '--weeks=3', `--mapping=${mappingPath}`, `--expected=${expectedPath}`]);

		assert.equal(result.status, 0, result.stderr);
		const manifest = JSON.parse(await readFile(path.join(output, 'transcripts-manifest.json'), 'utf8'));
		assert.deepEqual(
			manifest.weeks.flatMap(week => week.expectedMeetings.map(meeting => [meeting.id, meeting.status, meeting.matchedSources.map(src => src.week)])),
			[
				['class-03', 'wrong-week', [1]],
				['optional-missing', 'missing', []],
				['orientation', 'unassigned-week', [null]],
			],
		);
		assert.deepEqual(
			manifest.missingExpectedMeetings.map(meeting => meeting.id),
			['class-03', 'orientation'],
		);
		assert.deepEqual(JSON.parse(result.stdout).missingExpectedMeetings, ['class-03', 'orientation']);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.week-mapping-order-and-range
test('manual week mappings override filename hints and out-of-range sources remain diagnostic', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-week-range-'));
	const input = path.join(root, 'sources');
	const output = path.join(root, 'inventory');
	const mappingPath = path.join(root, 'mapping.json');
	try {
		await mkdir(path.join(input, 'Week 02'), { recursive: true });
		await mkdir(path.join(input, 'Week 04'), { recursive: true });
		await writeFile(path.join(input, 'Week 02', 'recording transcript.txt'), 'mapped into week one');
		await writeFile(path.join(input, 'Week 04', 'extra transcript.txt'), 'outside requested range');
		await writeFile(mappingPath, JSON.stringify({ sources: { 'Week 02/recording transcript.txt': { week: 1 } } }));

		const result = runTranscriptInventory([`--input=${input}`, `--output=${output}`, '--weeks=3', `--mapping=${mappingPath}`]);

		assert.equal(result.status, 0, result.stderr);
		const manifest = JSON.parse(await readFile(path.join(output, 'transcripts-manifest.json'), 'utf8'));
		assert.equal(manifest.transcriptFileCount, 1);
		assert.equal(manifest.weeks[0].status, 'found');
		assert.deepEqual(manifest.weeks[0].files[0].weekEvidence, { method: 'manual-mapping', candidates: [2] });
		assert.deepEqual(manifest.unmatchedSources, [{ source: 'Week 04/extra transcript.txt', reason: 'week-outside-requested-range', week: 4, inferredWeeks: [4] }]);
		assert.deepEqual(await readdir(output), ['Week-01.txt', 'Week-02.txt', 'Week-03.txt', 'transcripts-manifest.json']);
		assert.match(await readFile(path.join(output, 'Week-01.txt'), 'utf8'), /mapped into week one/u);
		assert.match(await readFile(path.join(output, 'Week-02.txt'), 'utf8'), /No transcript file was assigned/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.cli-help-and-arguments
test('transcript CLI documents its options and rejects missing required paths before writing', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-cli-validation-'));
	try {
		const help = runTranscriptInventory(['--help']);
		assert.equal(help.status, 0, help.stderr);
		assert.match(help.stdout, /Usage: canvas-transcripts --input=EXPORT_DIR --output=TRANSCRIPT_DIR/u);
		assert.match(help.stdout, /--mapping=SOURCE_MAP\.json/u);
		assert.match(help.stdout, /--expected=EXPECTED_MEETINGS\.json/u);

		const missing = runTranscriptInventory([]);
		assert.equal(missing.status, 2);
		assert.match(missing.stderr, /Usage: canvas-transcripts/u);
		assert.deepEqual(await readdir(root), []);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.json-input-validation
test('transcript inventory rejects malformed JSON and invalid meeting and mapping shapes', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-json-validation-'));
	const input = path.join(root, 'sources');
	const output = path.join(root, 'inventory');
	const expectedPath = path.join(root, 'expected.json');
	const mappingPath = path.join(root, 'mapping.json');
	try {
		await mkdir(input, { recursive: true });
		await writeFile(expectedPath, JSON.stringify({ meetings: [{ id: 'bad', week: 1, expectedIds: ['good', 2] }] }));
		const invalidMeeting = runTranscriptInventory([`--input=${input}`, `--output=${output}`, `--expected=${expectedPath}`]);
		assert.notEqual(invalidMeeting.status, 0);
		assert.match(invalidMeeting.stderr, /Expected-meetings JSON must contain valid meeting records/u);

		await writeFile(expectedPath, '{not json');
		const malformed = runTranscriptInventory([`--input=${input}`, `--output=${output}`, `--expected=${expectedPath}`]);
		assert.notEqual(malformed.status, 0);
		assert.match(malformed.stderr, /Could not read expected-meetings JSON expected\.json/u);

		await writeFile(mappingPath, JSON.stringify({ sources: [] }));
		const invalidMapping = runTranscriptInventory([`--input=${input}`, `--output=${path.join(root, 'invalid-mapping-output')}`, `--mapping=${mappingPath}`]);
		assert.notEqual(invalidMapping.status, 0);
		assert.match(invalidMapping.stderr, /Source mapping must be an object/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id transcripts.distinct-directories
test('transcript inventory rejects using the input directory as output', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'transcript-inventory-same-dir-'));
	try {
		const result = runTranscriptInventory([`--input=${root}`, `--output=${root}`]);

		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /Input and output directories must differ/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
