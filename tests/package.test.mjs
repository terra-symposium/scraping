/**
 * tests/package.test.mjs
 * Checks the package entry point and documented runtime subpath exports.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

const entries = [
	[
		'@terra-symposium/scraping',
		[
			'safeSourceUrl',
			'checkCollection',
			'safeCanvasUrl',
			'canvasFileUrl',
			'canvasFileDownloadUrl',
			'canvasSourceKey',
			'isCanvasPreviewBody',
			'canvasCourseUrl',
			'sanitizeCanvasFileName',
			'sanitizeCanvasPageText',
			'inferCanvasFileName',
			'canvasResponseFileName',
			'downloadCanvasFile',
			'discoverCanvasCourses',
			'getCanvasModuleGroups',
			'readCanvasPage',
			'hasCanvasPageContent',
			'scrapeCanvasGroup',
			'scrapeCanvasCourse',
			'normalizeCanvasUrl',
			'isCanvasReady',
			'scrapeCanvas',
			'resolveWorkflowStorageStatePath',
			'launchWorkflowSession',
			'closeWorkflowSession',
			'withWorkflowSession',
			'authenticateWorkflow',
			'resolveWorkerCount',
			'runQueued',
			'acquireWorkflowSlot',
			'prepareAustralianSyllabusPage',
			'isAustralianSyllabusPageReady',
			'fetchAustralianSyllabus',
			'normalizeSyllabusDocument',
		],
	],
	[
		'@terra-symposium/scraping/canvas',
		[
			'safeCanvasUrl',
			'canvasFileUrl',
			'canvasFileDownloadUrl',
			'canvasSourceKey',
			'isCanvasPreviewBody',
			'canvasCourseUrl',
			'sanitizeCanvasFileName',
			'sanitizeCanvasPageText',
			'inferCanvasFileName',
			'canvasResponseFileName',
			'downloadCanvasFile',
			'discoverCanvasCourses',
			'getCanvasModuleGroups',
			'readCanvasPage',
			'hasCanvasPageContent',
			'scrapeCanvasGroup',
			'scrapeCanvasCourse',
			'normalizeCanvasUrl',
			'isCanvasReady',
			'scrapeCanvas',
		],
	],
	[
		'@terra-symposium/scraping/workflows',
		[
			'resolveWorkflowStorageStatePath',
			'launchWorkflowSession',
			'closeWorkflowSession',
			'withWorkflowSession',
			'authenticateWorkflow',
			'resolveWorkerCount',
			'runQueued',
			'acquireWorkflowSlot',
			'prepareAustralianSyllabusPage',
			'isAustralianSyllabusPageReady',
			'fetchAustralianSyllabus',
			'normalizeSyllabusDocument',
		],
	],
	['@terra-symposium/scraping/workflows/browser', ['resolveWorkflowStorageStatePath', 'launchWorkflowSession', 'closeWorkflowSession', 'withWorkflowSession', 'authenticateWorkflow']],
	['@terra-symposium/scraping/workflows/parallel', ['resolveWorkerCount', 'runQueued', 'acquireWorkflowSlot']],
	['@terra-symposium/scraping/workflows/syllabus', ['prepareAustralianSyllabusPage', 'isAustralianSyllabusPageReady', 'fetchAustralianSyllabus', 'normalizeSyllabusDocument']],
];
const packageSpecifiers = new Set(entries.map(([s]) => s));

/**
 * Collects function declarations re-exported from a TypeScript source barrel.
 *
 * @param {string} filePath Barrel or module source path.
 * @param {Set<string>} visited Source paths already traversed to prevent cycles.
 *
 * @return {Set<string>} Exported function names reachable from this module.
 */
function exportedFns(filePath, visited = new Set()) {
	const resolved = path.resolve(filePath);
	if (visited.has(resolved)) return new Set();
	visited.add(resolved);
	const src = ts.createSourceFile(resolved, readFileSync(resolved, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const names = new Set();
	for (const statement of src.statements) {
		if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
			const modulePath = statement.moduleSpecifier.text.replace(/\.js$/, '.ts');
			for (const name of exportedFns(path.resolve(path.dirname(resolved), modulePath), visited)) names.add(name);
			continue;
		}
		if (!(ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : []).some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
		if (ts.isFunctionDeclaration(statement) && statement.name) names.add(statement.name.text);
		if (ts.isVariableStatement(statement)) {
			for (const dec of statement.declarationList.declarations) {
				if (!ts.isIdentifier(dec.name)) continue;
				if (dec.initializer && (ts.isArrowFunction(dec.initializer) || ts.isFunctionExpression(dec.initializer))) names.add(dec.name.text);
			}
		}
	}
	return names;
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('the checked public-function list matches functions exported from the root source barrel', () => {
	assert.deepEqual([...new Set(entries[0][1])].sort(), [...exportedFns(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/index.ts'))].sort());
});

test('package entry point and every declared subpath expose their full public function surface', async () => {
	for (const [specifier, exportNames] of entries) {
		const module = await import(specifier);
		for (const exportName of exportNames) {
			assert.equal(typeof module[exportName], 'function', `${specifier} should export ${exportName}`);
		}
	}
});

test('every public package function is called from an assertion-bearing behavior test', () => {
	const testRoot = path.dirname(fileURLToPath(import.meta.url));
	const publicFns = new Set(entries[0][1]);
	const behaviorFiles = readdirSync(testRoot).filter(f => f.endsWith('.test.mjs') && f !== 'package.test.mjs' && f !== 'reporting.test.mjs');
	const covered = new Set();
	for (const file of behaviorFiles) {
		const src = ts.createSourceFile(file, readFileSync(path.join(testRoot, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
		const behaviorImports = new Map();
		const testBindings = new Set();
		for (const statement of src.statements) {
			if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
			const specifier = statement.moduleSpecifier.text;
			const clause = statement.importClause;
			if (specifier === 'node:test' && clause?.name) testBindings.add(clause.name.text);
			const bindings = clause?.namedBindings;
			if (!bindings || !ts.isNamedImports(bindings)) continue;
			for (const binding of bindings.elements) {
				const local = binding.name.text;
				const imported = binding.propertyName?.text || local;
				if (specifier === 'node:test' && imported === 'test') testBindings.add(local);
				if (packageSpecifiers.has(specifier) && publicFns.has(imported)) behaviorImports.set(local, imported);
			}
		}
		const visitTest = node => {
			if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && testBindings.has(node.expression.text) && node.arguments.length > 1) {
				const callback = node.arguments[1];
				if (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) {
					const called = new Set();
					let hasAssertion = false;
					const visitBody = child => {
						if (ts.isCallExpression(child)) {
							if (ts.isIdentifier(child.expression) && behaviorImports.has(child.expression.text)) called.add(behaviorImports.get(child.expression.text));
							if (ts.isPropertyAccessExpression(child.expression) && ts.isIdentifier(child.expression.expression) && child.expression.expression.text === 'assert') hasAssertion = true;
						}
						ts.forEachChild(child, visitBody);
					};
					visitBody(callback);
					if (hasAssertion) for (const name of called) covered.add(name);
				}
			}
			ts.forEachChild(node, visitTest);
		};
		visitTest(src);
	}
	assert.deepEqual([...covered].sort(), [...publicFns].sort());
});
