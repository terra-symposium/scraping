/**
 * src/cli/options.ts
 * Parses command line values for the Canvas and syllabus tools.
 */

// @terra-test-source cli.options.read-option
/**
 * Reads a named option in either `--name=value` or `--name value` form.
 *
 * @param args Command-line arguments without the executable path.
 * @param name Option name without its leading dashes.
 *
 * @return The supplied value, or `undefined` when the option is absent or has no value.
 */
function readOpt(args: string[], name: string): string | undefined {
	const prefix = `--${name}=`;
	for (const arg of args) if (arg.startsWith(prefix)) return arg.slice(prefix.length) || undefined;
	const index = args.indexOf(`--${name}`);
	const val = index >= 0 ? args[index + 1] : undefined;
	return val && !val.startsWith('--') ? val : undefined;
}

// @terra-test-source cli.options.canvas-export
// hygiene-ignore single-use -- Keep the Canvas option parser as the shared, directly tested CLI boundary.
/**
 * Parses the values and switches used by `canvas-export`.
 *
 * @param args Command-line arguments without the executable path.
 *
 * @return Normalized Canvas export options before browser startup.
 */
export function parseCanvasExportOptions(args: string[]) {
	return {
		canvasUrl: readOpt(args, 'canvas-url'),
		output: readOpt(args, 'output'),
		storageStatePath: readOpt(args, 'storage-state'),
		groupMatches: (readOpt(args, 'groups') || readOpt(args, 'group') || '')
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

// @terra-test-source cli.options.syllabus-fetch
// hygiene-ignore single-use -- Keep the syllabus option parser as the shared, directly tested CLI boundary.
/**
 * Parses the values and switches used by `syllabus-fetch`.
 *
 * @param args Command-line arguments without the executable path.
 *
 * @return Normalized syllabus options before browser startup.
 */
export function parseSyllabusFetchOptions(args: string[]) {
	const timeout = Number(readOpt(args, 'timeout'));
	const timeoutMs = Number.isSafeInteger(timeout) && timeout > 0 ? timeout : undefined;
	const headed = args.includes('--headed');
	return {
		state: readOpt(args, 'state')?.toUpperCase(),
		outputDirectory: readOpt(args, 'output'),
		fileName: readOpt(args, 'file-name'),
		syllabusName: readOpt(args, 'syllabus-name'),
		headed,
		interactive: args.includes('--interactive') || headed,
		storageStatePath: readOpt(args, 'storage-state'),
		...(timeoutMs === undefined ? {} : { timeoutMs }),
	};
}
