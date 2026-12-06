/**
 * src/cli/syllabus.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { fetchAustralianSyllabus } from '../workflows/syllabus.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// DATA
import { AUSTRALIAN_SYLLABUS_SOURCES } from '../workflows/syllabus.js';
import { parseSyllabusFetchOptions } from './options.js';

// TYPES
import type { AustralianSyllabusState } from '../workflows/syllabus.js';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

const args = process.argv.slice(2);

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/* @terra-test-source cli.syllabus.run */
export async function runSyllabusCli(
	cliArgs: string[],
	dependencies: {
		fetchSyllabus?: typeof fetchAustralianSyllabus;
		log?: (...values: unknown[]) => void;
		error?: (...values: unknown[]) => void;
	} = {},
): Promise<number> {
	const fetchSyllabus = dependencies.fetchSyllabus ?? fetchAustralianSyllabus;
	const log = dependencies.log ?? console.log;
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
			const options = parseSyllabusFetchOptions(cliArgs);
			const state = options.state as AustralianSyllabusState | undefined;
			if (!state || !(state in AUSTRALIAN_SYLLABUS_SOURCES)) throw new Error('A supported jurisdiction is required. Run syllabus-fetch --help for usage.');
			log(
				JSON.stringify(
					await fetchSyllabus({
						...options,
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

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await runSyllabusCli(args);
