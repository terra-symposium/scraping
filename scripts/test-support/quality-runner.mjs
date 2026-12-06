/**
 * scripts/test-support/quality-runner.mjs
 * Pure helpers used while preparing the repository Quality invocation.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import { readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/*//////////////////////////////////////////////////
ARGUMENTS
//////////////////////////////////////////////////*/

// @terra-test-source quality.runner.arguments
export const qualityRunnerArguments = argv => argv.filter(
	// @terra-test-source quality.runner.argument-separator
	arg => arg !== '--',
);

// @terra-test-source quality.runner.command-classification
export const isBuildOrTestCommand = entry => {
	return /(^|[^a-z])(build|test)([^a-z]|$)/.test(String(entry.name ?? '').toLowerCase()) || (entry.args ?? []).map(
		String,
	).some(
		// @terra-test-source quality.runner.command-argument-match
		arg => /^(?:test(?::.*)?|build(?::.*)?|docs:build)$/.test(arg),
	);
};

// @terra-test-source quality.runner.filter-commands
export const withoutBuildAndTestCommands = entries => entries.filter(
	// @terra-test-source quality.runner.filter-command-entry
	entry => !isBuildOrTestCommand(entry),
);

/*//////////////////////////////////////////////////
SOURCE LINKS
//////////////////////////////////////////////////*/

/**
 * Finds generated source links so Quality can omit them from its scan safely.
 *
 * @param {string} root Repository root.
 * @param {string[]} extensions Source extensions recognized by Quality.
 * @return {string[]} Repository-relative generated directory links.
 */
// @terra-test-source quality.runner.generated-links
export const findGeneratedSourceLinks = (root, extensions) => {
	const links = [];
	const scan = [root];
	const pruned = new Set(['.git', 'node_modules', 'dist', 'target', '.venv', 'vendor']);
	while (scan.length) {
		const directory = scan.pop();
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const absolute = path.join(directory, entry.name);
			if (entry.isSymbolicLink()) {
				const target = statSync(absolute, { throwIfNoEntry: false });
				const targetPath = path.relative(root, absolute);
				const resolvedPath = target?.isDirectory() ? path.relative(root, realpathSync(absolute)) : '';
				let insidePrunedTree = false;
				for (const part of resolvedPath.split(path.sep)) {
					if (pruned.has(part)) insidePrunedTree = true;
				}
				if (target?.isDirectory() && !insidePrunedTree && extensions.some(
					// @terra-test-source quality.runner.generated-link-extension
					extension => entry.name.endsWith(extension),
				)) links.push(targetPath);
			} else if (entry.isDirectory() && !pruned.has(entry.name)) scan.push(absolute);
		}
	}
	return links;
};
