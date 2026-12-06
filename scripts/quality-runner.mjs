#!/usr/bin/env node
/**
 * scripts/quality-runner.mjs
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { dirname, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatQualityConfig, runQualityFromCfg as installedRunQualityFromCfg } from '../config/quality-entry.mjs';
import { findGeneratedSourceLinks, qualityRunnerArguments, withoutBuildAndTestCommands } from './test-support/quality-runner.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packagePath = relative(root, resolve(process.cwd()));
if (packagePath.startsWith('..' + sep) || packagePath === '..') throw new Error(`Quality must run inside ${root}`);
const repoPackage = packagePath === '' || packagePath === 'config';
const baseConfig = [join(root, 'quality.json'), join(root, 'config/quality.json')].find(existsSync);
if (!baseConfig) throw new Error(`Missing quality.json in ${root}`);
const args = qualityRunnerArguments(process.argv.slice(2));

if (process.env.QUALITY_RUNNER_SCOPE_ONLY === '1') {
	console.log(JSON.stringify({ root, package: packagePath || '.', scope: repoPackage ? 'repository' : 'package', config: baseConfig, args }));
	process.exit(0);
}

const raw = JSON.parse(readFileSync(baseConfig, 'utf8'));
raw.root = root;
raw.configRoot = existsSync(join(root, 'config')) ? join(root, 'config') : root;
raw.skippedFiles = [...new Set([...(raw.skippedFiles ?? []), ...findGeneratedSourceLinks(root, raw.extensions ?? [])])];
raw.qualityCommands = withoutBuildAndTestCommands(raw.qualityCommands ?? []);
if (!repoPackage) {
	raw.sourceRoots = [packagePath];
	raw.includeRoots = [];
	raw.lintRoots = [packagePath];
	raw.qualityCommands = [];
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
const cacheRoot = join(root, 'dist/cache/quality-runner');
mkdirSync(cacheRoot, { recursive: true });
const tmpDir = mkdtempSync(join(cacheRoot, 'run-'));
const configPath = join(tmpDir, 'quality.json');
writeFileSync(configPath, await formatQualityConfig(JSON.stringify(raw), { parser: 'json' }));
try {
	if (args[0] === 'quality' && !args.includes('--warn') && !args.includes('--fix') && !args.includes('--safe-fix')) args.push('--fix');
	const override = process.env.STANDARDS_QUALITY_RUNNER;
	if (override) await (await import(pathToFileURL(override).href)).runQualityFromCfg(configPath, args);
	else await installedRunQualityFromCfg(configPath, args);
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}
