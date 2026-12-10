import { lstat, mkdir, readlink, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configRoot = resolve(repositoryRoot, 'config');

function run(command, args, cwd) {
	const result = spawnSync(command, args, {
		cwd,
		stdio: 'inherit',
		env: process.env,
	});
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

// The package and Docs tooling have separate lockfiles and installations.
run('pnpm', ['update', '--latest', '--recursive', '@terra-symposium/*'], repositoryRoot);
run('pnpm', ['update', '--latest', '--recursive', '@terra-symposium/*'], configRoot);

// Astro and Vite keep generated dependency and route state in these folders.
for (const path of [
	resolve(repositoryRoot, '.astro'),
	resolve(repositoryRoot, 'node_modules/.astro'),
	resolve(repositoryRoot, 'node_modules/.vite'),
	resolve(repositoryRoot, 'node_modules/.cache'),
	resolve(configRoot, '.astro'),
	resolve(configRoot, 'node_modules/.astro'),
	resolve(configRoot, 'node_modules/.vite'),
	resolve(configRoot, 'node_modules/.cache'),
]) {
	const entry = await lstat(path).catch(error => {
		if (error.code === 'ENOENT') return null;
		throw error;
	});
	if (!entry) continue;
	if (!entry.isSymbolicLink()) {
		await rm(path, { recursive: true, force: true });
		continue;
	}
	const target = resolve(dirname(path), await readlink(path));
	const fromRoot = relative(repositoryRoot, target);
	if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) throw new Error(`Cache link escapes the Scraping root: ${path}`);
	await rm(target, { recursive: true, force: true });
	await mkdir(target, { recursive: true });
}

const docsCli = resolve(configRoot, 'node_modules/.bin/docs');
const result = spawnSync(docsCli, ['dev', '--host', '127.0.0.1', '--port', '2060'], {
	cwd: repositoryRoot,
	stdio: 'inherit',
	env: { ...process.env, DOCS_PACKAGE_ROOT: './.' },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
