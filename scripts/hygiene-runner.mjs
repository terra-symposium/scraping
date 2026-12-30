#!/usr/bin/env node
/**
 * scripts/hygiene-runner.mjs
 * Loads the repository hygiene configuration and invokes the shared Hygiene checks.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { dirname, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatHygieneConfig, installedHygieneApi } from '../config/hygiene-entry.mjs';
import { findGeneratedSourceLinks, hygieneRunnerArguments, withoutBuildAndTestCommands } from './test-support/hygiene-runner.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packagePath = relative(root, resolve(process.cwd()));
if (packagePath.startsWith('..' + sep) || packagePath === '..') throw new Error(`Hygiene must run inside ${root}`);
const repoPackage = packagePath === '' || packagePath === 'config';
const baseCfg = [join(root, 'hygiene.json'), join(root, 'config/hygiene.json')].find(existsSync);
if (!baseCfg) throw new Error(`Missing hygiene.json in ${root}`);
const args = hygieneRunnerArguments(process.argv.slice(2));

if (process.env.HYGIENE_RUNNER_SCOPE_ONLY === '1') {
	console.log(JSON.stringify({ root, package: packagePath || '.', scope: repoPackage ? 'repository' : 'package', config: baseCfg, args }));
	process.exit(0);
}

const raw = JSON.parse(readFileSync(baseCfg, 'utf8'));
raw.root = root;
raw.configRoot = existsSync(join(root, 'config')) ? join(root, 'config') : root;
raw.skippedFiles = [...new Set([...(raw.skippedFiles ?? []), ...findGeneratedSourceLinks(root, raw.extensions ?? [])])];
raw.hygieneCommands = withoutBuildAndTestCommands(raw.hygieneCommands ?? []);
if (!repoPackage) {
	raw.sourceRoots = [packagePath];
	raw.includeRoots = [];
	raw.lintRoots = [packagePath];
	raw.hygieneCommands = [];
	raw.recommendationCommands = [];
	raw.enabledChecks = {
		...raw.enabledChecks,
		knip: false,
		diff: false,
		github: false,
		command: false,
		'documented-cmds': false,
	};
}
// Resolve the API before serializing its effective config; 3.0.2 uses Quality names and 3.0.3 uses Hygiene names.
const override = process.env.STANDARDS_HYGIENE_RUNNER;
const api = override ? await import(pathToFileURL(override).href) : installedHygieneApi;
const run = api.runHygieneFromCfg ?? api.runQualityFromCfg;
if (typeof run !== 'function') throw new Error('Installed Terra Hygiene has no supported config runner.');
if (!api.runHygieneFromCfg) {
	raw.qualityCommands = raw.hygieneCommands;
	delete raw.hygieneCommands;
	if (['hygiene', 'hygiene:all', 'hygiene:baseline'].includes(args[0])) args[0] = args[0].replace(/^hygiene/, 'quality');
}
const cacheRoot = join(root, 'dist/cache/hygiene-runner');
mkdirSync(cacheRoot, { recursive: true });
const tmpDir = mkdtempSync(join(cacheRoot, 'run-'));
const cfgPath = join(tmpDir, 'hygiene.json');
writeFileSync(cfgPath, await formatHygieneConfig(JSON.stringify(raw), { parser: 'json' }));
try {
	if (['hygiene', 'quality'].includes(args[0]) && !args.includes('--warn') && !args.includes('--fix') && !args.includes('--safe-fix')) args.push('--fix');
	await run(cfgPath, args);
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}
