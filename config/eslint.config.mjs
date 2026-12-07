/**
 * config/eslint.config.mjs
 * Applies the shared JavaScript and TypeScript lint rules with Node globals for runtime and test files.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(js.configs.recommended, ...tseslint.configs.recommended, {
	files: ['src/**/*.{ts,mts,mjs}', 'scripts/**/*.{js,cjs,mjs,ts,cts,mts}', 'tests/**/*.{js,cjs,mjs,ts,cts,mts}'],
	languageOptions: { globals: globals.node },
	rules: { 'no-undef': 'off' },
});
