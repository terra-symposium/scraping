/**
 * tests/reporting.test.mjs
 * Exercises TAP normalization and cross-domain keyed report updates.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseTapOutput, updateReports } from '../scripts/test-support/record-suite.mjs';

const reportingRequire = createRequire(fileURLToPath(import.meta.resolve('@terra-symposium/reporting/slideshow')));
const ExcelJS = reportingRequire('exceljs');
const sharp = reportingRequire('sharp');

/**
 * Creates one normalized report row for focused integration tests.
 *
 * @param {string} domain Test domain.
 * @param {string} file Repository-relative test path.
 * @param {string} title Observable case title.
 * @param {string} status Result status.
 *
 * @return {Record<string, string | number>} Reporter-compatible result.
 */
const result = (domain, file, title, status = 'passed') => ({
	browserErrors: '',
	domain,
	duration: 12,
	error: status === 'passed' ? '' : 'Expected failure evidence',
	file,
	groups: domain,
	project: 'node',
	retry: 0,
	screenshot: '',
	status,
	terminalErrors: '',
	title,
	visual: 'No visual surface',
	viewport: 'unit',
	viewportSize: 'N/A',
});

// @terra-test-id reporting.parse-tap-output
// @terra-test-id reporting.tap-filter-ancestors
// @terra-test-id reporting.tap-sort-ancestors
// @terra-test-id reporting.tap-map-ancestor-labels
test('maps TAP cases and subtests to stable domain result records', () => {
	const results = parseTapOutput(
		'TAP version 13\n# Subtest: download workflow\n    ok 1 - preserves the requested filename\n      ---\n      duration_ms: 4.5\n      type: test\n      ...\n    1..1\nok 1 - download workflow\n  ---\n  duration_ms: 6\n  type: suite\n  ...\n',
		{ domain: 'canvas', file: 'tests/canvas.test.mjs' },
	);
	assert.equal(results.length, 1);
	assert.equal(results[0].domain, 'canvas');
	assert.equal(results[0].groups, 'canvas › download workflow');
	assert.equal(results[0].title, 'preserves the requested filename');
	assert.equal(results[0].duration, 4.5);
	assert.equal(results[0].status, 'passed');
});

test('preserves skipped and failed TAP outcomes without recording suite summaries', () => {
	const results = parseTapOutput(
		'TAP version 13\n# Subtest: download workflow\n    ok 1 - optional file is unavailable # SKIP not published\n      ---\n      type: test\n      ...\n    ok 2 - future endpoint response # TODO implement after provider release\n      ---\n      type: test\n      ...\n    not ok 3 - invalid payload keeps its diagnostic\n      ---\n      duration_ms: 3.25\n      error: expected a valid response\n      type: test\n      ...\n    1..3\nok 1 - download workflow\n  ---\n  type: suite\n  ...\n',
		{ domain: 'canvas', file: 'tests/canvas.test.mjs' },
	);

	assert.equal(results.length, 3);
	assert.deepEqual(
		results.map(row => [row.title, row.status, row.duration]),
		[
			['optional file is unavailable', 'skipped', 0],
			['future endpoint response', 'skipped', 0],
			['invalid payload keeps its diagnostic', 'failed', 3.25],
		],
	);
	assert.equal(results[0].error, '');
	assert.equal(results[1].error, '');
	assert.match(results[2].error, /expected a valid response/u);
});

// @terra-test-id reporting.result-identity
// @terra-test-id reporting.update-reports
// @terra-test-id reporting.filter-retained-results
// @terra-test-id reporting.map-result-identities
// @terra-test-id reporting.sort-result-identities
// @terra-test-id reporting.filter-projects
// @terra-test-id reporting.find-node-project
test('updates canonical workbook and deck while retaining unselected domains', async t => {
	const outputRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scraping-report-'));
	const screenshotRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scraping-report-images-'));
	t.after(() => fs.promises.rm(outputRoot, { recursive: true, force: true }));
	t.after(() => fs.promises.rm(screenshotRoot, { recursive: true, force: true }));
	const canvasFile = 'tests/canvas.test.mjs';
	const transcriptsFile = 'tests/transcripts.test.mjs';
	const browserFile = 'tests/browser.test.mjs';
	fs.writeFileSync(
		path.join(outputRoot, 'run.json'),
		JSON.stringify({
			featureFiles: [transcriptsFile],
			projects: [{ name: 'node', configuredFiles: [transcriptsFile] }],
			results: [result('transcripts', transcriptsFile, 'Retained transcript case')],
			runDiagnostics: [],
		}),
	);
	await updateReports({ outputRoot, domain: 'canvas', file: canvasFile, results: [result('canvas', canvasFile, 'Old canvas case')] });
	assert.equal(fs.existsSync(path.join(outputRoot, 'run.json')), false, 'legacy state migrates into the workbook');
	await updateReports({ outputRoot, domain: 'transcripts', file: transcriptsFile, results: [result('transcripts', transcriptsFile, 'Retained transcript case')] });
	await updateReports({ outputRoot, domain: 'canvas', file: canvasFile, results: [result('canvas', canvasFile, 'Updated canvas case', 'failed')] });
	const screenshot = path.join(screenshotRoot, 'capture.png');
	await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } })
		.png()
		.toFile(screenshot);
	await updateReports({
		outputRoot,
		domain: 'browser',
		file: browserFile,
		results: [{ ...result('browser', browserFile, 'Captured browser surface'), screenshot, visual: 'Embedded', viewport: 'desktop', viewportSize: '1280×800' }],
	});

	const workbook = path.join(outputRoot, 'report.xlsx');
	const deck = path.join(outputRoot, 'report.pptx');
	assert.ok((await fs.promises.stat(workbook)).size > 0);
	assert.ok((await fs.promises.stat(deck)).size > 0);
	const workbookText = execFileSync('unzip', ['-p', workbook, 'xl/sharedStrings.xml'], { encoding: 'utf8' });
	assert.match(workbookText, /Updated canvas case/u);
	assert.match(workbookText, /Retained transcript case/u);
	assert.doesNotMatch(workbookText, /Old canvas case/u);
	assert.match(workbookText, /tests\/canvas\.test\.mjs/u);
	const workbookSheets = execFileSync('unzip', ['-p', workbook, 'xl/workbook.xml'], { encoding: 'utf8' });
	assert.match(workbookSheets, /name="canvas"/u);
	assert.match(workbookSheets, /name="transcripts"/u);
	assert.match(workbookSheets, /name="browser"/u);
	assert.doesNotMatch(workbookSheets, /name="tests_canvas\.test\.mjs"/u);
	const slides = execFileSync('unzip', ['-l', deck], { encoding: 'utf8' });
	assert.match(slides, /ppt\/slides\/slide1\.xml/u);
	assert.doesNotMatch(slides, /ppt\/slides\/slide2\.xml/u);
	const slideOne = execFileSync('unzip', ['-p', deck, 'ppt/slides/slide1.xml'], { encoding: 'utf8' });
	assert.match(slideOne, /Captured browser surface/u);
	assert.doesNotMatch(slideOne, /Updated canvas case|Retained transcript case|SCREENSHOT MISSING/u);
	assert.match(slides, /ppt\/media\/image[^/]+\.(?:png|jpeg)/u);

	// hygiene-ignore single-use -- Keep this read awaited at the final validation boundary after both artifacts exist.
	const stateWorkbook = new ExcelJS.Workbook();
	await stateWorkbook.xlsx.readFile(workbook);
	const stateSheet = stateWorkbook.getWorksheet('_TestState');
	assert.ok(stateSheet);
	assert.equal(stateSheet.state, 'veryHidden');
	assert.deepEqual(
		stateSheet
			.getColumn(1)
			.values.slice(3)
			.map(value => JSON.parse(value))
			.map(row => row.title)
			.sort(),
		['Captured browser surface', 'Retained transcript case', 'Updated canvas case'],
	);
	assert.deepEqual((await fs.promises.readdir(outputRoot)).sort(), ['report.pptx', 'report.xlsx']);
});
