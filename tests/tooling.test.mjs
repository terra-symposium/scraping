/**
 * tests/tooling.test.mjs
 * Exercises the repository Hygiene runner's source and command preparation.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findGeneratedSourceLinks, isBuildOrTestCommand, hygieneRunnerArguments, withoutBuildAndTestCommands } from '../scripts/test-support/hygiene-runner.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.runner.arguments
// @terra-test-id hygiene.runner.argument-separator
test('removes only the package-manager argument separator before forwarding runner args', () => {
	assert.deepEqual(hygieneRunnerArguments(['hygiene', '--', '--warn', '--fix']), ['hygiene', '--warn', '--fix']);
});

// @terra-test-id hygiene.runner.command-classification
// @terra-test-id hygiene.runner.command-argument-match
// @terra-test-id hygiene.runner.filter-commands
// @terra-test-id hygiene.runner.filter-command-entry
test('recognizes build and test commands by name and documented script argument', () => {
	assert.equal(isBuildOrTestCommand({ name: 'typecheck' }), false);
	assert.equal(isBuildOrTestCommand({ name: 'Run TEST suite' }), true);
	assert.equal(isBuildOrTestCommand({ name: 'checks', args: ['test:browser'] }), true);
	assert.equal(isBuildOrTestCommand({ name: 'docs', args: ['docs:build'] }), true);
	assert.deepEqual(withoutBuildAndTestCommands([{ name: 'typecheck' }, { name: 'test' }, { name: 'docs', args: ['docs:build'] }]), [{ name: 'typecheck' }]);
});

test('Hygiene CLI resolves repository and nested-package scope before dispatch', () => {
	// hygiene-ignore single-use -- Keep the runner path named so each spawned CLI check targets the same entry point.
	const runner = path.resolve('scripts/hygiene-runner.mjs');
	const inspect = cwd => {
		const result = spawnSync(process.execPath, [runner, 'hygiene', '--', '--warn'], {
			cwd,
			encoding: 'utf8',
			env: { ...process.env, HYGIENE_RUNNER_SCOPE_ONLY: '1' },
		});
		assert.equal(result.status, 0, result.stderr);
		return JSON.parse(result.stdout);
	};

	const root = process.cwd();
	assert.deepEqual(inspect(root), {
		root,
		package: '.',
		scope: 'repository',
		config: path.join(root, 'config/hygiene.json'),
		args: ['hygiene', '--warn'],
	});
	assert.deepEqual(inspect(path.join(root, 'src/workflows')), {
		root,
		package: 'src/workflows',
		scope: 'package',
		config: path.join(root, 'config/hygiene.json'),
		args: ['hygiene', '--warn'],
	});
});

// @terra-test-id hygiene.runner.dispatch-config
test('Hygiene CLI dispatches repository and nested-package configs and removes its temporary config', async t => {
	const root = process.cwd();
	// hygiene-ignore single-use -- Keep the runner path named so each spawned CLI check targets the same entry point.
	const runner = path.resolve('scripts/hygiene-runner.mjs');
	const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scraping-hygiene-dispatch-'));
	t.after(() => fs.promises.rm(temporary, { recursive: true, force: true }));
	const stub = path.join(temporary, 'standards-runner.mjs');
	await fs.promises.writeFile(
		stub,
		`import { readFileSync } from 'node:fs';\nexport async function runHygieneFromCfg(configPath, args) {\n  const config = JSON.parse(readFileSync(configPath, 'utf8'));\n  console.log(JSON.stringify({ configPath, args, config }));\n}\n`,
	);
	const inspect = (cwd, args) => {
		const result = spawnSync(process.execPath, [runner, ...args], {
			cwd,
			encoding: 'utf8',
			env: { ...process.env, HYGIENE_RUNNER_SCOPE_ONLY: '0', STANDARDS_HYGIENE_RUNNER: stub },
		});
		assert.equal(result.status, 0, result.stderr);
		return JSON.parse(result.stdout.trim());
	};

	const repo = inspect(root, ['hygiene', '--', '--all']);
	assert.equal(repo.config.root, root);
	assert.equal(repo.config.configRoot, path.join(root, 'config'));
	assert.deepEqual(repo.config.sourceRoots, ['.']);
	assert.deepEqual(repo.args, ['hygiene', '--all', '--fix']);
	assert.equal(fs.existsSync(repo.configPath), false);

	const cfgPackage = inspect(path.join(root, 'config'), ['hygiene', '--warn']);
	assert.equal(cfgPackage.config.root, root);
	assert.equal(cfgPackage.config.configRoot, path.join(root, 'config'));
	assert.deepEqual(cfgPackage.config.sourceRoots, ['.']);
	assert.deepEqual(cfgPackage.args, ['hygiene', '--warn']);
	assert.equal(fs.existsSync(cfgPackage.configPath), false);

	const nestedPackage = inspect(path.join(root, 'src/workflows'), ['hygiene', '--safe-fix']);
	assert.equal(nestedPackage.config.root, root);
	assert.deepEqual(nestedPackage.config.sourceRoots, ['src/workflows']);
	assert.deepEqual(nestedPackage.config.includeRoots, []);
	assert.deepEqual(nestedPackage.config.lintRoots, ['src/workflows']);
	assert.deepEqual(nestedPackage.config.hygieneCommands, []);
	assert.deepEqual(nestedPackage.config.recommendationCommands, []);
	assert.deepEqual(nestedPackage.args, ['hygiene', '--safe-fix']);
	for (const check of ['knip', 'diff', 'github', 'command', 'documented-cmds']) {
		assert.equal(nestedPackage.config.enabledChecks[check], false, `${check} is disabled for a package run`);
	}
	assert.equal(fs.existsSync(nestedPackage.configPath), false);
	assert.deepEqual(repo.config.documentation.cmdRoots, ['.']);
	assert.equal(repo.config.enabledChecks['documented-cmds'], true);

	// The pinned 3.0.2 API has the same checks but uses the old CLI and configuration names.
	await fs.promises.writeFile(
		stub,
		`import { readFileSync } from 'node:fs';\nexport async function runQualityFromCfg(configPath, args) {\n  console.log(JSON.stringify({ configPath, args, config: JSON.parse(readFileSync(configPath, 'utf8')) }));\n}\n`,
	);
	const legacy = inspect(root, ['hygiene', '--all']);
	assert.deepEqual(legacy.args, ['quality', '--all', '--fix']);
	assert.deepEqual(legacy.config.qualityCommands, []);
	assert.equal('hygieneCommands' in legacy.config, false);
	assert.deepEqual(legacy.config.documentation.cmdRoots, ['.']);
	assert.deepEqual(legacy.config.enabledChecks, repo.config.enabledChecks);
	assert.equal(fs.existsSync(legacy.configPath), false);

	const legacyPackage = inspect(path.join(root, 'src/workflows'), ['hygiene', '--warn']);
	assert.deepEqual(legacyPackage.args, ['quality', '--warn']);
	assert.deepEqual(legacyPackage.config.sourceRoots, ['src/workflows']);
	assert.deepEqual(legacyPackage.config.enabledChecks, nestedPackage.config.enabledChecks);
	assert.equal(fs.existsSync(legacyPackage.configPath), false);
	assert.deepEqual(inspect(root, ['hygiene:baseline', '--warn']).args, ['quality:baseline', '--warn']);
});

// @terra-test-id hygiene.runner.rejects-outside-root
test('Hygiene CLI rejects a working directory outside the repository before loading configuration', async t => {
	const outside = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scraping-hygiene-outside-'));
	t.after(() => fs.promises.rm(outside, { recursive: true, force: true }));
	const result = spawnSync(process.execPath, [path.resolve('scripts/hygiene-runner.mjs'), 'hygiene'], {
		cwd: outside,
		encoding: 'utf8',
		env: { ...process.env, HYGIENE_RUNNER_SCOPE_ONLY: '0' },
	});
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Hygiene must run inside/);
});

// @terra-test-id hygiene.runner.generated-links
// @terra-test-id hygiene.runner.generated-link-extension
test('finds generated source directory links and skips dependency and build trees', async t => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scraping-hygiene-links-'));
	t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
	await fs.promises.mkdir(path.join(root, 'source.ts'), { recursive: true });
	await fs.promises.mkdir(path.join(root, 'node_modules'), { recursive: true });
	await fs.promises.symlink(path.join(root, 'source.ts'), path.join(root, 'linked.ts'), 'dir');
	await fs.promises.symlink(path.join(root, 'node_modules'), path.join(root, 'dependencies.tsx'), 'dir');
	await fs.promises.writeFile(path.join(root, 'source.ts', 'entry.ts'), 'export const value = 1;');

	assert.deepEqual(findGeneratedSourceLinks(root, ['.ts', '.tsx']), ['linked.ts']);
});
