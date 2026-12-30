/**
 * tests/commands.test.mjs
 * Tests user-facing command help and argument validation without network access.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parseCanvasExportOptions, parseSyllabusFetchOptions } from '../dist/cli/options.js';
import { runSyllabusCli } from '../dist/cli/syllabus.js';
import { runCanvasExportCli } from '../dist/cli/export.js';

// DATA
import { URL } from 'node:url';

const exportCmd = fileURLToPath(new URL('../dist/cli/export.js', import.meta.url));
const syllabusCmd = fileURLToPath(new URL('../dist/cli/syllabus.js', import.meta.url));

/**
 * Runs a built command with arguments and captures its standard streams.
 *
 * @param {string} cmd - Absolute command module path.
 * @param {...string} args - Arguments forwarded to the command.
 *
 * @returns {import('node:child_process').SpawnSyncReturns<string>} Captured process result.
 */
function run(cmd, ...args) {
	return spawnSync(process.execPath, [cmd, ...args], { encoding: 'utf8' });
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id commands.canvas-export.help
test('canvas-export help describes supported options without starting a browser', () => {
	const result = run(exportCmd, '--help');

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage: canvas-export --canvas-url=URL/u);
	assert.match(result.stdout, /--groups=/u);
	assert.match(result.stdout, /--storage-state=PATH/u);
});

// @terra-test-id commands.canvas-export.missing-url
test('canvas-export rejects a missing Canvas URL before starting a browser', () => {
	const result = run(exportCmd);

	assert.equal(result.status, 1);
	assert.match(result.stderr, /Canvas URL is required/u);
	assert.doesNotMatch(result.stderr, /browser|chromium|network/u);
});

// @terra-test-id cli.export.run.success
test('canvas-export forwards parsed options and prints the result as JSON', async () => {
	const output = [];
	const errs = [];
	let received;
	assert.equal(
		await runCanvasExportCli(['--canvas-url=https://canvas.example/courses/9', '--groups=Week 1,Week 2', '--output=/tmp/export'], {
			scrape: async opts => {
				received = opts;
				return { output: '/tmp/export', manifest: { courses: 2 } };
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		0,
	);

	assert.deepEqual(errs, []);
	assert.deepEqual(received, {
		canvasUrl: 'https://canvas.example/courses/9',
		groupMatches: ['Week 1', 'Week 2'],
		output: '/tmp/export',
		headed: false,
		includeAllCourses: false,
		storageStatePath: undefined,
	});
	assert.deepEqual(output, ['{\n  "output": "/tmp/export",\n  "manifest": {\n    "courses": 2\n  }\n}']);
});

// @terra-test-id cli.export.run.failure
test('canvas-export reports scrape failures with a failing status', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runCanvasExportCli(['--canvas-url=https://canvas.example'], {
			scrape: async () => {
				throw new Error('Canvas export failed');
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		1,
	);

	assert.deepEqual(output, []);
	assert.deepEqual(errs, ['Canvas export failed']);
});

// @terra-test-id cli.export.help-short-circuits
test('canvas-export help returns success without invoking the scraper', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runCanvasExportCli(['--help'], {
			scrape: async () => {
				assert.fail('help must not start a scrape');
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		0,
	);

	assert.deepEqual(errs, []);
	assert.equal(output.length, 1);
	assert.match(output[0], /Usage: canvas-export/u);
	assert.match(output[0], /--all-courses/u);
});

// @terra-test-id cli.export.non-error-failure
test('canvas-export reports non-Error scrape rejections as text', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runCanvasExportCli(['--canvas-url=https://canvas.example'], {
			scrape: async () => {
				throw 'network unavailable';
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		1,
	);

	assert.deepEqual(output, []);
	assert.deepEqual(errs, ['network unavailable']);
});

test('syllabus-fetch help lists the supported jurisdictions and options', () => {
	const result = run(syllabusCmd, '--help');

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage: syllabus-fetch --state=NSW/u);
	assert.match(result.stdout, /States: ACT, NSW, NT, QLD, SA, TAS, VIC, WA/u);
	assert.match(result.stdout, /--syllabus-name=NAME/u);
});

test('syllabus-fetch rejects missing and unsupported jurisdictions before opening a browser', () => {
	for (const args of [[], ['--state=INVALID']]) {
		const result = run(syllabusCmd, ...args);

		assert.equal(result.status, 1);
		assert.match(result.stderr, /supported jurisdiction is required/u);
		assert.doesNotMatch(result.stderr, /browser|chromium|network/u);
	}
});

// @terra-test-id commands.syllabus.interactive-notice
test('syllabus-fetch prints the interactive sign-in notice before its result', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runSyllabusCli(['--state=NSW', '--interactive'], {
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
			fetchSyllabus: async opts => {
				assert.equal(opts.state, 'NSW');
				assert.equal(opts.interactive, true);
				opts.onInteractiveStart();
				return { fileName: 'sample.docx' };
			},
		}),
		0,
	);

	assert.deepEqual(errs, []);
	assert.deepEqual(output, ['Complete sign-in in the visible browser window.', '{\n  "fileName": "sample.docx"\n}']);
});

// @terra-test-id commands.syllabus.fetch-failure
test('syllabus-fetch reports workflow failures and returns a failing status', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runSyllabusCli(['--state=NSW'], {
			fetchSyllabus: async () => {
				throw new Error('Curriculum download failed');
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		1,
	);

	assert.deepEqual(output, []);
	assert.deepEqual(errs, ['Curriculum download failed']);
});

// @terra-test-id commands.syllabus.help-short-circuits
test('syllabus-fetch help returns success without invoking the workflow', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runSyllabusCli(['--help'], {
			fetchSyllabus: async () => {
				assert.fail('help must not start a workflow');
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		0,
	);

	assert.deepEqual(errs, []);
	assert.equal(output.length, 1);
	assert.match(output[0], /Usage: syllabus-fetch/u);
	assert.match(output[0], /--interactive/u);
});

// @terra-test-id commands.syllabus.non-error-failure
test('syllabus-fetch reports non-Error workflow rejections as text', async () => {
	const output = [];
	const errs = [];
	assert.equal(
		await runSyllabusCli(['--state=NSW'], {
			fetchSyllabus: async () => {
				throw 'curriculum unavailable';
			},
			log: (...vals) => output.push(vals.join(' ')),
			error: (...vals) => errs.push(vals.join(' ')),
		}),
		1,
	);

	assert.deepEqual(output, []);
	assert.deepEqual(errs, ['curriculum unavailable']);
});

// @terra-test-id cli.options.canvas-values
test('CLI option parsing accepts both value forms, Canvas group aliases, and boolean switches', () => {
	assert.equal(parseCanvasExportOptions(['--canvas-url=https://canvas.example']).canvasUrl, 'https://canvas.example');
	assert.equal(parseCanvasExportOptions(['--canvas-url', 'https://canvas.example']).canvasUrl, 'https://canvas.example');
	assert.equal(parseCanvasExportOptions(['--canvas-url=']).canvasUrl, undefined);
	assert.equal(parseCanvasExportOptions(['--canvas-url', '--headed']).canvasUrl, undefined);
	assert.deepEqual(parseCanvasExportOptions(['--canvas-url', 'https://canvas.example/courses/9', '--groups=Week One, Week Two,,', '--headed', '--all-courses']), {
		canvasUrl: 'https://canvas.example/courses/9',
		output: undefined,
		storageStatePath: undefined,
		groupMatches: ['Week One', 'Week Two'],
		headed: true,
		includeAllCourses: true,
	});
	assert.deepEqual(parseCanvasExportOptions(['--group', 'Week Three']).groupMatches, ['Week Three']);
	assert.equal(parseSyllabusFetchOptions(['--state=nsw']).state, 'NSW');
	assert.equal(parseSyllabusFetchOptions(['--state', 'nsw']).state, 'NSW');
});

// @terra-test-id cli.options.defaults-and-separated-timeout
test('CLI parsers expose stable defaults and accept a separated timeout value', () => {
	assert.deepEqual(parseCanvasExportOptions([]), { canvasUrl: undefined, output: undefined, storageStatePath: undefined, groupMatches: [], headed: false, includeAllCourses: false });
	assert.deepEqual(parseSyllabusFetchOptions([]), {
		state: undefined,
		outputDirectory: undefined,
		fileName: undefined,
		syllabusName: undefined,
		headed: false,
		interactive: false,
		storageStatePath: undefined,
	});
	assert.equal(parseSyllabusFetchOptions(['--timeout', '17']).timeoutMs, 17);
});

test('CLI option parsing covers every documented value option and headed mode', () => {
	assert.deepEqual(parseCanvasExportOptions(['--canvas-url', 'https://canvas.example/courses/9', '--output=/tmp/export', '--storage-state', '/tmp/canvas-state.json', '--interactive']), {
		canvasUrl: 'https://canvas.example/courses/9',
		output: '/tmp/export',
		storageStatePath: '/tmp/canvas-state.json',
		groupMatches: [],
		headed: true,
		includeAllCourses: false,
	});
	assert.deepEqual(parseSyllabusFetchOptions(['--state=vic', '--output=/tmp/syllabus', '--file-name', 'syllabus.docx', '--syllabus-name=Mathematics', '--storage-state=/tmp/state.json', '--headed']), {
		state: 'VIC',
		outputDirectory: '/tmp/syllabus',
		fileName: 'syllabus.docx',
		syllabusName: 'Mathematics',
		headed: true,
		interactive: true,
		storageStatePath: '/tmp/state.json',
	});
});

// @terra-test-id cli.options.syllabus-values
test('syllabus-fetch parsing normalizes jurisdictions and ignores invalid timeouts', () => {
	assert.deepEqual(parseSyllabusFetchOptions(['--state', 'nsw', '--timeout=1500', '--output', '/tmp/out', '--interactive']), {
		state: 'NSW',
		outputDirectory: '/tmp/out',
		fileName: undefined,
		syllabusName: undefined,
		headed: false,
		interactive: true,
		storageStatePath: undefined,
		timeoutMs: 1500,
	});
	assert.equal('timeoutMs' in parseSyllabusFetchOptions(['--state=VIC', '--timeout=0']), false);
	assert.equal('timeoutMs' in parseSyllabusFetchOptions(['--state=VIC', '--timeout=1.5']), false);
	assert.equal('timeoutMs' in parseSyllabusFetchOptions(['--state=VIC', '--timeout=9007199254740992']), false);
	assert.equal(parseSyllabusFetchOptions(['--state', '--headed']).state, undefined);
	assert.equal(parseSyllabusFetchOptions(['--state=']).state, undefined);
});

// @terra-test-id cli.options.syllabus-timeout-boundaries
test('syllabus-fetch accepts only positive safe-integer timeout values', () => {
	for (const val of ['', '0', '-1', '1.5', 'fast', '9007199254740992']) {
		assert.equal('timeoutMs' in parseSyllabusFetchOptions([`--timeout=${val}`]), false, `timeout ${JSON.stringify(val)} should be omitted`);
	}
	assert.equal(parseSyllabusFetchOptions(['--timeout=1']).timeoutMs, 1);
	assert.equal(parseSyllabusFetchOptions(['--timeout=9007199254740991']).timeoutMs, Number.MAX_SAFE_INTEGER);
});
