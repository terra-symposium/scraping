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
import { formatHygieneConfig, runHygieneFromCfg as installedRunHygieneFromCfg } from '../config/hygiene-entry.mjs';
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
		'documented-commands': false,
	};
}
const cacheRoot = join(root, 'dist/cache/hygiene-runner');
mkdirSync(cacheRoot, { recursive: true });
const tmpDir = mkdtempSync(join(cacheRoot, 'run-'));
const cfgPath = join(tmpDir, 'hygiene.json');
writeFileSync(cfgPath, await formatHygieneConfig(JSON.stringify(raw), { parser: 'json' }));
try {
	if (args[0] === 'hygiene' && !args.includes('--warn') && !args.includes('--fix') && !args.includes('--safe-fix')) args.push('--fix');
	const override = process.env.STANDARDS_HYGIENE_RUNNER;
	if (override) await (await import(pathToFileURL(override).href)).runHygieneFromCfg(cfgPath, args);
	else await installedRunHygieneFromCfg(cfgPath, args);
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}
