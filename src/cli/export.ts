#!/usr/bin/env node
/**
 * src/cli/export.ts
 * Parses and runs the Canvas export command line interface.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { scrapeCanvas } from '../canvas.js';
import { parseCanvasExportOptions } from './options.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/* @terra-test-source cli.export.run */
// hygiene-ignore single-use -- Keep this injectable CLI entry point exported for focused command behavior tests.
/**
 * Runs the Canvas export CLI with injectable I/O and scrape dependencies.
 *
 * @param cliArgs Command line arguments.
 * @param dependencies Optional scrape function and output handlers.
 *
 * @return Process exit code for the CLI operation.
 */
export async function runCanvasExportCli(
	cliArgs: string[],
	dependencies: { scrape?: typeof scrapeCanvas; log?: (...vals: unknown[]) => void; error?: (...vals: unknown[]) => void } = {},
): Promise<number> {
	// hygiene-ignore single-use -- Select the injected scraper once so validation and the eventual call use the same dependency.
	const scrape = dependencies.scrape ?? scrapeCanvas;
	const log = dependencies.log ?? console.log;
	// hygiene-ignore single-use -- Keep the chosen error handler named so injected reporting remains isolated in the catch path.
	const error = dependencies.error ?? console.error;
	try {
		if (cliArgs.includes('--help') || cliArgs.includes('-h'))
			log(`Usage: canvas-export --canvas-url=URL [options]
Options:
  --groups="Week 1,Week 2"  Export matching module groups by title
  --output=PATH              Export directory (default: ~/Downloads/canvas-export)
  --headed                   Open a visible browser for sign-in when needed
  --storage-state=PATH        Browser state file (default: OS application-support directory)
  --all-courses               Include visible courses without a semester in the title
  --help                     Show this help`);
		else {
			const { canvasUrl, ...opts } = parseCanvasExportOptions(cliArgs);
			if (!canvasUrl) throw new Error('Canvas URL is required. Run canvas-export --help for usage.');
			const { output, manifest } = await scrape({ canvasUrl, ...opts });
			log(JSON.stringify({ output, manifest }, null, 2));
		}
		return 0;
	} catch (err: unknown) {
		error(err instanceof Error ? err.message : String(err));
		return 1;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await runCanvasExportCli(process.argv.slice(2));
