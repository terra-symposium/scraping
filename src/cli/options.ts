/**
 * src/cli/options.ts
 */

/**
 * Reads a named option in either `--name=value` or `--name value` form.
 *
 * @param args Command-line arguments without the executable path.
 * @param name Option name without its leading dashes.
 *
 * @return The supplied value, or `undefined` when the option is absent or has no value.
 */
// @terra-test-source cli.options.read-option
function readOption(args: string[], name: string): string | undefined {
	const prefix = `--${name}=`;
	for (const arg of args) if (arg.startsWith(prefix)) return arg.slice(prefix.length) || undefined;
	const index = args.indexOf(`--${name}`);
	const value = index >= 0 ? args[index + 1] : undefined;
	return value && !value.startsWith('--') ? value : undefined;
}

/**
 * Parses the values and switches used by `canvas-export`.
 *
 * @param args Command-line arguments without the executable path.
 *
 * @return Normalized Canvas export options before browser startup.
 */
// hygiene-ignore single-use -- The parser is a stable pure boundary consumed by command tests and the CLI entry point.
// @terra-test-source cli.options.canvas-export
export function parseCanvasExportOptions(args: string[]) {
	return {
		canvasUrl: readOption(args, 'canvas-url'),
		output: readOption(args, 'output'),
		storageStatePath: readOption(args, 'storage-state'),
		groupMatches: (readOption(args, 'groups') || readOption(args, 'group') || '')
			.split(',')
			.map(
				// @terra-test-source cli.options.canvas-group-trim
				item => item.trim(),
			)
			.filter(Boolean),
		headed: args.includes('--headed') || args.includes('--interactive'),
		includeAllCourses: args.includes('--all-courses'),
	};
}

/**
 * Parses the values and switches used by `syllabus-fetch`.
 *
 * @param args Command-line arguments without the executable path.
 *
 * @return Normalized syllabus options before browser startup.
 */
// hygiene-ignore single-use -- The parser is a stable pure boundary consumed by command tests and the CLI entry point.
// @terra-test-source cli.options.syllabus-fetch
export function parseSyllabusFetchOptions(args: string[]) {
	const timeout = Number(readOption(args, 'timeout'));
	const timeoutMs = Number.isSafeInteger(timeout) && timeout > 0 ? timeout : undefined;
	const headed = args.includes('--headed');
	return {
		state: readOption(args, 'state')?.toUpperCase(),
		outputDirectory: readOption(args, 'output'),
		fileName: readOption(args, 'file-name'),
		syllabusName: readOption(args, 'syllabus-name'),
		headed,
		interactive: args.includes('--interactive') || headed,
		storageStatePath: readOption(args, 'storage-state'),
		...(timeoutMs === undefined ? {} : { timeoutMs }),
	};
}
