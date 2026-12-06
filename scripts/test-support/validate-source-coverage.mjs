import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, '../..');
const testingEntry = path.resolve(process.env.TERRA_TESTING_SOURCE || path.join(repoRoot, '../standards/packages/testing/src/index.mjs'));
const { readCoveragePlan } = await import(pathToFileURL(testingEntry).href);
const coverage = readCoveragePlan(repoRoot, 'config/test-coverage.json');

console.log(`Validated ${coverage.items.length} source coverage rows across ${coverage.sources.length} production source scopes.`);
