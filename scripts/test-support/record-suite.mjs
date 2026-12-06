#!/usr/bin/env node

/**
 * scripts/test-support/record-suite.mjs
 * Runs one manifest suite and merges its case records into the canonical evidence pair.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { writeSlideshow } from '@terra-symposium/reporting/slideshow';
import { writeSpreadsheet } from '@terra-symposium/reporting/spreadsheet';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const reportingRequire = createRequire(fileURLToPath(import.meta.resolve('@terra-symposium/reporting/spreadsheet')));
const ExcelJS = reportingRequire('exceljs');

/**
 * Derives the stable identity used to replace a case in the persisted report.
 *
 * @param {object} result Normalized test case record.
 *
 * @return {string} Serialized identity dimensions.
 */
// @terra-test-source reporting.result-identity
const resultIdentity = result => JSON.stringify([result.domain || '', result.file, result.project, result.groups, result.title, result.viewport]);

/**
 * Parses TAP into domain-tagged records for the shared reporting artifacts.
 *
 * @param {string} tap Captured Node test-runner TAP output.
 * @param {string} domain Suite domain label.
 * @param {string} file Repository-relative test source.
 * @param {string} project Runner project label.
 *
 * @return {Array<Record<string, string | number>>} Normalized test case records.
 */
// @terra-test-source reporting.parse-tap-output
export const parseTapOutput = (tap, { domain, file, project = 'node' }) => {
	const lines = tap.split(/\r?\n/u);
	const contexts = new Map();
	const results = [];
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		const subtest = line.match(/^(\s*)# Subtest: (.+)$/u);
		if (subtest) {
			const indent = subtest[1].length;
			for (const depth of contexts.keys()) if (depth >= indent) contexts.delete(depth);
			contexts.set(indent, subtest[2]);
			continue;
		}
		const status = line.match(/^(\s*)(ok|not ok) \d+ - (.*)$/u);
		if (!status) continue;
		const indent = status[1].length;
		// hygiene-ignore single-use -- Keep the cleaned title stable between status parsing and record creation.
		const title = status[3].replace(/\s+# (?:SKIP|TODO)\b.*$/u, '').trim();
		const metadata = [];
		let end = index + 1;
		if (lines[end]?.trim() === '---') {
			end++;
			while (end < lines.length && lines[end].trim() !== '...') metadata.push(lines[end++]);
		}
		const block = metadata.join('\n');
		if (/^\s*type:\s*suite\s*$/mu.test(block)) {
			index = end;
			continue;
		}
		// hygiene-ignore single-use -- Resolve TAP subtest ancestry once so group labels preserve nesting order.
		const ancestors = [...contexts.entries()]
			.filter(
				// @terra-test-source reporting.tap-filter-ancestors
				([depth]) => depth < indent,
			)
			.sort(
				// @terra-test-source reporting.tap-sort-ancestors
				([a], [b]) => a - b,
			)
			.map(
				// @terra-test-source reporting.tap-map-ancestor-labels
				([, value]) => value,
			);
		const duration = Number(block.match(/^\s*duration_ms:\s*([\d.]+)/mu)?.[1] || 0);
		// hygiene-ignore single-use -- Keep skip and failure classification explicit before normalizing status.
		const skipped = /# (?:SKIP|TODO)\b/u.test(status[3]);
		const ok = status[2] === 'ok';
		// hygiene-ignore single-use -- Preserve the complete TAP diagnostic block for failed cases.
		const err = ok ? '' : block.trim() || 'Node test failed.';
		results.push({
			browserErrors: '',
			domain,
			duration: Number.isFinite(duration) ? duration : 0,
			error: err,
			file,
			groups: [domain, ...ancestors].join(' › '),
			project,
			retry: 0,
			screenshot: '',
			status: skipped ? 'skipped' : ok ? 'passed' : 'failed',
			terminalErrors: '',
			title,
			visual: 'No visual surface',
			viewport: 'unit',
			viewportSize: 'N/A',
		});
		index = lines[end - 1]?.trim() === '...' ? end : end - 1;
	}
	return results;
};

/**
 * Replaces one completed test-file inventory and atomically refreshes the canonical artifacts.
 *
 * @param {string} outputRoot Repository's tests/results directory.
 * @param {string} domain Suite domain label.
 * @param {string} file Repository-relative test source.
 * @param {Array<Record<string, unknown>>} results Executed case records for the selected suite.
 *
 * @return {Promise<void>} Resolves after workbook, deck, and merge state are written.
 */
// @terra-test-source reporting.update-reports
export const updateReports = async ({ outputRoot, domain, file, results }) => {
	fs.mkdirSync(outputRoot, { recursive: true });
	const statePath = path.join(outputRoot, 'run.json');
	let previous = { featureFiles: [], projects: [], results: [], runDiagnostics: [] };
	const reportPath = path.join(outputRoot, 'report.xlsx');
	if (fs.existsSync(reportPath)) {
		const existing = new ExcelJS.Workbook();
		await existing.xlsx.readFile(reportPath);
		const stateSheet = existing.getWorksheet('_TestState');
		if (stateSheet) {
			const metadata = JSON.parse(String(stateSheet.getCell('A2').value || 'null'));
			if (!metadata || !Array.isArray(metadata.featureFiles) || !Array.isArray(metadata.projects)) {
				throw new TypeError('Invalid Scraping workbook state metadata.');
			}
			previous = { ...metadata, results: [] };
			for (let row = 3; row <= stateSheet.rowCount; row += 1) {
				const value = stateSheet.getCell(row, 1).value;
				if (typeof value !== 'string') throw new TypeError('Invalid Scraping workbook state result row.');
				previous.results.push(JSON.parse(value));
			}
		} else if (fs.existsSync(statePath)) {
			// Read the legacy sidecar only to migrate it into the workbook on this successful update.
			previous = JSON.parse(fs.readFileSync(statePath, 'utf8'));
		} else {
			throw new TypeError('Existing Scraping workbook has no embedded merge state.');
		}
	} else if (fs.existsSync(statePath)) {
		previous = JSON.parse(fs.readFileSync(statePath, 'utf8'));
	}
	// hygiene-ignore single-use -- Separate the selected suite replacement from unrelated preserved domain rows.
	const retained = previous.results.filter(
		// @terra-test-source reporting.filter-retained-results
		result => !(result.domain === domain && result.file === file && result.project === 'node'),
	);
	// hygiene-ignore single-use -- Deduplicate persisted and current case records by the stable reporter identity.
	const byIdentity = new Map(
		[...retained, ...results].map(
			// @terra-test-source reporting.map-result-identities
			result => [resultIdentity(result), result],
		),
	);
	const mergedResults = [...byIdentity.values()].sort(
		// @terra-test-source reporting.sort-result-identities
		(a, b) => resultIdentity(a).localeCompare(resultIdentity(b)),
	);
	const run = {
		featureFiles: [...new Set([...previous.featureFiles, file])].sort(),
		projects: [
			...previous.projects.filter(
				// @terra-test-source reporting.filter-projects
				project => project.name !== 'node',
			),
			{
				name: 'node',
				configuredFiles: [
					...new Set([
						...(previous.projects.find(
							// @terra-test-source reporting.find-node-project
							project => project.name === 'node',
						)?.configuredFiles || []),
						file,
					]),
				].sort(),
			},
		],
		results: mergedResults,
		runDiagnostics: previous.runDiagnostics || [],
	};
	const deckPath = path.join(outputRoot, 'report.pptx');
	const tempWorkbook = `${reportPath}.${process.pid}.tmp.xlsx`;
	const tempDeck = `${deckPath}.${process.pid}.tmp.pptx`;
	try {
		// Reporting 0.8.1 groups worksheets by test file. Adapt its input so the
		// canonical tabs are product domains while the Groups column retains the
		// original test path and any TAP nesting.
		const spreadsheetRun = { ...run, results: [] };
		for (const result of mergedResults) {
			const domainName = String(result.domain || 'root');
			const existingGroups = String(result.groups || '');
			let rowGroups = String(result.file || 'unknown');
			if (existingGroups && existingGroups !== domainName) {
				const nestedGroups = existingGroups.startsWith(`${domainName} › `) ? existingGroups.slice(domainName.length + 3) : existingGroups;
				if (nestedGroups) rowGroups += ` › ${nestedGroups}`;
			}
			spreadsheetRun.results.push({ ...result, file: domainName, groups: rowGroups });
		}
		await writeSpreadsheet(tempWorkbook, spreadsheetRun);
		const workbook = new ExcelJS.Workbook();
		await workbook.xlsx.readFile(tempWorkbook);
		const summary = workbook.getWorksheet('Summary');
		if (summary) summary.getCell(1, 1).value = 'Domain';
		for (const sheet of workbook.worksheets) {
			if (!['Summary', 'Projects', 'Run diagnostics', 'Load timings'].includes(sheet.name)) {
				sheet.getCell(1, 2).value = 'Test file / group';
			}
		}
		const stateSheet = workbook.addWorksheet('_TestState');
		stateSheet.state = 'veryHidden';
		stateSheet.addRow(['Scraping report state']);
		stateSheet.addRow([
			JSON.stringify({
				version: 1,
				featureFiles: run.featureFiles,
				projects: run.projects,
				runDiagnostics: run.runDiagnostics,
			}),
		]);
		for (const result of mergedResults) stateSheet.addRow([JSON.stringify(result)]);
		await workbook.xlsx.writeFile(tempWorkbook);
		const visualResults = [];
		for (const result of mergedResults) {
			if (result.screenshot || result.visual !== 'No visual surface') visualResults.push(result);
		}
		await writeSlideshow(tempDeck, visualResults);
		fs.renameSync(tempWorkbook, reportPath);
		fs.renameSync(tempDeck, deckPath);
		fs.rmSync(statePath, { force: true });
	} finally {
		for (const temporary of [tempWorkbook, tempDeck]) fs.rmSync(temporary, { force: true });
	}
};

const [domain, file] = process.argv.slice(2);
if (domain && file) {
	const args = ['--test', '--test-reporter=tap', '--test-reporter-destination=stdout'];
	args.push(file);
	const run = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
	const tap = run.stdout || '';
	const results = parseTapOutput(tap, { domain, file, project: 'node' });
	if (!results.length) {
		results.push({
			browserErrors: '',
			domain,
			duration: 0,
			error: run.stderr || 'No TAP test cases were reported.',
			file,
			groups: domain,
			project: 'node',
			retry: 0,
			screenshot: '',
			status: 'interrupted',
			terminalErrors: run.stderr || '',
			title: 'Test runner produced no cases',
			visual: 'No visual surface',
			viewport: 'unit',
			viewportSize: 'N/A',
		});
	}
	await updateReports({ outputRoot: path.join(repoRoot, 'tests/results'), domain, file, results });
	process.stdout.write(tap);
	if (run.stderr) process.stderr.write(run.stderr);
	process.exitCode = run.status ?? 1;
}
