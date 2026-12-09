/**
 * src/cli/syllabus.ts
 * Runs the Australian syllabus download command line interface.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { fetchAustralianSyllabus } from '../workflows/syllabus.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSyllabusFetchOptions } from './options.js';

// DATA
import { AUSTRALIAN_SYLLABUS_SOURCES } from '../workflows/syllabus.js';

// TYPES
import type { AustralianSyllabusState } from '../workflows/syllabus.js';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/* @terra-test-source cli.syllabus.run */
// hygiene-ignore single-use -- Keep this injectable CLI entry point exported for focused command behavior tests.
/**
 * Runs the syllabus fetch CLI with injectable network and output dependencies.
 *
 * @param cliArgs Command line arguments.
 * @param dependencies Optional fetch function and output handlers.
 *
 * @return Process exit code for the CLI operation.
 */
export async function runSyllabusCli(
	cliArgs: string[],
	dependencies: { fetchSyllabus?: typeof fetchAustralianSyllabus; log?: (...vals: unknown[]) => void; error?: (...vals: unknown[]) => void } = {},
): Promise<number> {
	// hygiene-ignore single-use -- Select the injected workflow once so the validated state uses one stable dependency.
	const fetchSyllabus = dependencies.fetchSyllabus ?? fetchAustralianSyllabus;
	const log = dependencies.log ?? console.log;
	// hygiene-ignore single-use -- Keep the chosen error handler named so injected reporting remains isolated in the catch path.
	const error = dependencies.error ?? console.error;

	try {
		if (cliArgs.includes('--help') || cliArgs.includes('-h'))
			log(`Usage: syllabus-fetch --state=NSW [options]
States: ${Object.keys(AUSTRALIAN_SYLLABUS_SOURCES).join(', ')}
Options:
  --output=DIR                Download directory
  --file-name=NAME            Optional saved filename
  --syllabus-name=NAME        Optional NSW custom syllabus selection
  --headed                    Keep a visible browser for the workflow
  --interactive               Permit visible manual sign-in if needed
  --storage-state=PATH        Playwright state file; defaults outside the repository
  --timeout=MS                Download-control timeout (default: 30000)
  --help                      Show this help`);
		else {
			const opts = parseSyllabusFetchOptions(cliArgs);
			const state = opts.state as AustralianSyllabusState | undefined;
			if (!state || !(state in AUSTRALIAN_SYLLABUS_SOURCES)) throw new Error('A supported jurisdiction is required. Run syllabus-fetch --help for usage.');
			log(
				JSON.stringify(
					await fetchSyllabus({
						...opts,
						state,
						/* @terra-test-source cli.syllabus.interactive-notice */
						onInteractiveStart: () => log('Complete sign-in in the visible browser window.'),
					}),
					null,
					2,
				),
			);
		}
		return 0;
	} catch (err: unknown) {
		error(err instanceof Error ? err.message : String(err));
		return 1;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await runSyllabusCli(process.argv.slice(2));
