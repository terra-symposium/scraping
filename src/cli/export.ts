#!/usr/bin/env node
/**
 * src/cli/export.ts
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
CONFIG
//////////////////////////////////////////////////*/

const args = process.argv.slice(2);

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/* @terra-test-source cli.export.run */
export async function runCanvasExportCli(
	cliArgs: string[],
	dependencies: {
		scrape?: typeof scrapeCanvas;
		log?: (...values: unknown[]) => void;
		error?: (...values: unknown[]) => void;
	} = {},
): Promise<number> {
	const scrape = dependencies.scrape ?? scrapeCanvas;
	const log = dependencies.log ?? console.log;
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
			const { canvasUrl, ...options } = parseCanvasExportOptions(cliArgs);
			if (!canvasUrl) throw new Error('Canvas URL is required. Run canvas-export --help for usage.');
			const { output, manifest } = await scrape({ canvasUrl, ...options });
			log(JSON.stringify({ output, manifest }, null, 2));
		}
		return 0;
	} catch (err: unknown) {
		error(err instanceof Error ? err.message : String(err));
		return 1;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await runCanvasExportCli(args);
