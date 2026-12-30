/**
 * scripts/start-docs.mjs
 * Starts the repository Docs development server after refreshing its dependencies and generated caches.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { lstat, mkdir, readlink, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cfgRoot = resolve(repoRoot, 'config');

/**
 * Runs a local executable with the inherited environment and propagates a failed exit.
 *
 * @param {string} cmd Executable to invoke.
 * @param {string[]} args Executable arguments.
 * @param {string} cwd Working directory for the child process.
 *
 * @return {void} Nothing; exits if the executable fails.
 */
function run(cmd, args, cwd) {
	const result = spawnSync(cmd, args, {
		cwd,
		stdio: 'inherit',
	});
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

// The package and Docs tooling have separate lockfiles and installations.
run('pnpm', ['update', '--latest', '--recursive', '@terra-symposium/*'], repoRoot);
run('pnpm', ['update', '--latest', '--recursive', '@terra-symposium/*'], cfgRoot);

// Astro and Vite keep generated dependency and route state in these folders.
for (const path of [
	resolve(repoRoot, '.astro'),
	resolve(repoRoot, 'node_modules/.astro'),
	resolve(repoRoot, 'node_modules/.vite'),
	resolve(repoRoot, 'node_modules/.cache'),
	resolve(cfgRoot, '.astro'),
	resolve(cfgRoot, 'node_modules/.astro'),
	resolve(cfgRoot, 'node_modules/.vite'),
	resolve(cfgRoot, 'node_modules/.cache'),
]) {
	const entry = await lstat(path).catch(err => {
		if (err.code === 'ENOENT') return null;
		throw err;
	});
	if (!entry) continue;
	if (!entry.isSymbolicLink()) {
		await rm(path, { recursive: true, force: true });
		continue;
	}
	const tgt = resolve(dirname(path), await readlink(path));
	const fromRoot = relative(repoRoot, tgt);
	if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) throw new Error(`Cache link escapes the Scraping root: ${path}`);
	await rm(tgt, { recursive: true, force: true });
	await mkdir(tgt, { recursive: true });
}

const result = spawnSync(resolve(cfgRoot, 'node_modules/.bin/docs'), ['dev', '--host', '127.0.0.1', '--port', '2060'], {
	cwd: repoRoot,
	stdio: 'inherit',
	env: { ...process.env, DOCS_PACKAGE_ROOT: './.' },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
