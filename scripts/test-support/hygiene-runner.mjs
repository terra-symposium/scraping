/**
 * scripts/test-support/hygiene-runner.mjs
 * Pure helpers used while preparing the repository Hygiene invocation.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/*//////////////////////////////////////////////////
ARGUMENTS
//////////////////////////////////////////////////*/

// @terra-test-source hygiene.runner.arguments
/**
 * Removes the separator inserted by a package manager before forwarded CLI flags.
 *
 * @param {string[]} argv Original process arguments.
 *
 * @return {string[]} Arguments without standalone separators.
 */
export const hygieneRunnerArguments = argv =>
	argv.filter(
		// @terra-test-source hygiene.runner.argument-separator
		arg => arg !== '--',
	);

// @terra-test-source hygiene.runner.command-classification
/**
 * Identifies configured commands that build or run tests.
 *
 * @param {object} entry Package command configuration record.
 *
 * @return {boolean} Whether the command performs a build or test run.
 */
export const isBuildOrTestCommand = entry => {
	return (
		/(^|[^a-z])(build|test)([^a-z]|$)/.test(String(entry.name ?? '').toLowerCase()) ||
		(entry.args ?? []).map(String).some(
			// @terra-test-source hygiene.runner.command-argument-match
			arg => /^(?:test(?::.*)?|build(?::.*)?|docs:build)$/.test(arg),
		)
	);
};

// @terra-test-source hygiene.runner.filter-commands
/**
 * Removes build and test commands from a documentation-only command list.
 *
 * @param {object[]} entries Package command configuration records.
 *
 * @return {object[]} Commands safe to document without execution.
 */
export const withoutBuildAndTestCommands = entries =>
	entries.filter(
		// @terra-test-source hygiene.runner.filter-command-entry
		entry => !isBuildOrTestCommand(entry),
	);

/*//////////////////////////////////////////////////
SOURCE LINKS
//////////////////////////////////////////////////*/

// @terra-test-source hygiene.runner.generated-links
/**
 * Finds generated source links so Hygiene can omit them from its scan safely.
 *
 * @param {string} root Repository root.
 * @param {string[]} exts Source extensions recognized by Hygiene.
 *
 * @return {string[]} Repository-relative generated directory links.
 */
export const findGeneratedSourceLinks = (root, exts) => {
	const links = [];
	const scan = [root];
	const pruned = new Set(['.git', 'node_modules', 'dist', 'target', '.venv', 'vendor']);
	while (scan.length) {
		const directory = scan.pop();
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const absolute = path.join(directory, entry.name);
			if (entry.isSymbolicLink()) {
				const tgt = statSync(absolute, { throwIfNoEntry: false });
				const resolvedPath = tgt?.isDirectory() ? path.relative(root, realpathSync(absolute)) : '';
				let insidePrunedTree = false;
				for (const part of resolvedPath.split(path.sep)) {
					if (pruned.has(part)) insidePrunedTree = true;
				}
				if (
					tgt?.isDirectory() &&
					!insidePrunedTree &&
					exts.some(
						// @terra-test-source hygiene.runner.generated-link-extension
						ext => entry.name.endsWith(ext),
					)
				)
					links.push(path.relative(root, absolute));
			} else if (entry.isDirectory() && !pruned.has(entry.name)) scan.push(absolute);
		}
	}
	return links;
};
