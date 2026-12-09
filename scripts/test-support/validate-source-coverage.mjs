/**
 * scripts/test-support/validate-source-coverage.mjs
 * Validates production source functions against the shared test coverage manifest.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { readCoveragePlan } = await import(pathToFileURL(path.resolve(process.env.TERRA_TESTING_SOURCE || path.join(repoRoot, '../standards/packages/testing/src/index.mjs'))).href);
const coverage = readCoveragePlan(repoRoot, 'config/test-coverage.json');

console.log(`Validated ${coverage.items.length} source coverage rows across ${coverage.sources.length} production source scopes.`);
