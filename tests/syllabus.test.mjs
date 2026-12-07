/**
 * tests/syllabus.test.mjs
 * Checks syllabus archive, page, and download handling.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fetchAustralianSyllabus, isAustralianSyllabusPageReady, normalizeSyllabusDocument, prepareAustralianSyllabusPage } from '@terra-symposium/scraping/workflows/syllabus';

// COMPONENTS
import { Buffer } from 'node:buffer';
import AdmZip from 'adm-zip';

// DATA
import { AUSTRALIAN_SYLLABUS_SOURCES } from '@terra-symposium/scraping/workflows/syllabus';

// Verify archive normalization selects the first syllabus document and skips support files.

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('curriculum source table covers every supported jurisdiction with an HTTPS page', () => {
	assert.deepEqual(Object.keys(AUSTRALIAN_SYLLABUS_SOURCES).sort(), ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA']);
	for (const [state, src] of Object.entries(AUSTRALIAN_SYLLABUS_SOURCES)) {
		assert.equal(new URL(src.url).protocol, 'https:', `${state} source should use HTTPS`);
		assert.ok(new URL(src.url).hostname, `${state} source should have a host`);
	}
	assert.equal(AUSTRALIAN_SYLLABUS_SOURCES.NSW.syllabusName, 'English K–10 (2022)');
});

// @terra-test-id syllabus.normalize.archive-selection
test('syllabus archive normalization ignores support documents and selects deterministically', async () => {
	const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'scraping-syllabus-test-'));
	try {
		const archivePath = path.join(tmpRoot, 'curriculum.zip');
		const archive = new AdmZip();
		archive.addFile('syllabus support/Support.docx', Buffer.from('support document'));
		archive.addFile('z-unit.docx', Buffer.from('later document'));
		archive.addFile('a-unit.docx', Buffer.from('selected document'));
		archive.writeZip(archivePath);

		const result = await normalizeSyllabusDocument(archivePath, { outputDirectory: path.join(tmpRoot, 'output') });

		assert.equal(result.fileName, 'a-unit.docx');
		assert.equal(result.archiveEntry, 'a-unit.docx');
		assert.equal(await readFile(result.filePath, 'utf8'), 'selected document');
	} finally {
		await rm(tmpRoot, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.normalize.zip-path-traversal
test('syllabus archive extraction confines hostile entry paths to its output directory', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'scraping-syllabus-zip-slip-'));
	try {
		const archivePath = path.join(root, 'hostile.zip');
		const outputDir = path.join(root, 'output');
		const archive = new AdmZip();
		archive.addFile('../../../../escape.docx', Buffer.from('safe extracted content'));
		archive.writeZip(archivePath);

		const result = await normalizeSyllabusDocument(archivePath, { outputDirectory: outputDir });

		assert.equal(result.fileName, 'escape.docx');
		assert.equal(result.filePath, path.join(outputDir, 'hostile', 'escape.docx'));
		assert.equal(await readFile(result.filePath, 'utf8'), 'safe extracted content');
		await assert.rejects(access(path.join(root, 'escape.docx')), { code: 'ENOENT' });
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.normalize.safe-name
test('syllabus normalization confines an overridden filename to the selected output directory', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'scraping-syllabus-name-test-'));
	const srcPath = path.join(root, 'source.docx');
	const outputDir = path.join(root, 'output');
	try {
		await writeFile(srcPath, 'word document');
		const result = await normalizeSyllabusDocument(srcPath, { outputDirectory: outputDir, fileName: '../../Outside:Report?.docx' });

		assert.equal(result.fileName, 'Outside_Report_.docx');
		assert.equal(result.filePath, path.join(outputDir, 'Outside_Report_.docx'));
		assert.equal(await readFile(result.filePath, 'utf8'), 'word document');
		assert.equal(await readFile(srcPath, 'utf8'), 'word document');
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.normalize.invalid-input
test('syllabus normalization rejects unsupported files and archives without syllabus documents', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'scraping-syllabus-invalid-'));
	try {
		const textPath = path.join(root, 'notes.txt');
		await writeFile(textPath, 'not a syllabus document');
		await assert.rejects(normalizeSyllabusDocument(textPath, { outputDirectory: path.join(root, 'out') }), /Unsupported syllabus file type: \.txt/u);

		const archivePath = path.join(root, 'support-only.zip');
		const archive = new AdmZip();
		archive.addFile('syllabus support/Readme.docx', Buffer.from('support only'));
		archive.addFile('schedule.pdf', Buffer.from('not a Word document'));
		archive.writeZip(archivePath);
		await assert.rejects(normalizeSyllabusDocument(archivePath, { outputDirectory: path.join(root, 'out') }), /No syllabus Word documents were found/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.prepare.navigate
test('syllabus page preparation navigates to the configured source only when needed', async () => {
	let currUrl = 'about:blank';
	const navigations = [];
	const page = {
		url: () => currUrl,
		goto: async url => {
			navigations.push(url);
			currUrl = url;
		},
	};

	assert.equal(await prepareAustralianSyllabusPage(page, 'QLD'), page);
	assert.equal(await prepareAustralianSyllabusPage(page, 'QLD'), page);
	assert.deepEqual(navigations, [AUSTRALIAN_SYLLABUS_SOURCES.QLD.url]);
	await assert.rejects(prepareAustralianSyllabusPage(page, 'NOPE'), /No curriculum source/u);
});

// @terra-test-id syllabus.prepare.invalid-state-no-navigation
test('syllabus page preparation rejects an unknown state before navigating', async () => {
	const navigations = [];
	// hygiene-ignore single-use -- Keep the fake syllabus page as a fixture so navigation and readiness calls share state.
	const page = {
		url: () => 'about:blank',
		goto: async url => navigations.push(url),
	};

	await assert.rejects(prepareAustralianSyllabusPage(page, 'NOPE'), /No curriculum source is configured for NOPE/u);
	assert.deepEqual(navigations, []);
});

// @terra-test-id syllabus.prepare.nsw
test('NSW syllabus preparation fills the picker and selects every enabled checkbox', async () => {
	const calls = [];
	const checks = [false, false, true];
	const disabled = [false, true, false];
	const checkboxes = checks.map((checked, i) => ({
		isDisabled: async () => disabled[i],
		isChecked: async () => checked,
		click: async opts => {
			calls.push(['checkbox-click', i, opts]);
			checks[i] = true;
		},
	}));
	const page = {
		url: () => AUSTRALIAN_SYLLABUS_SOURCES.NSW.url,
		locator: selector => {
			if (selector === '.custom-view__syllabus-container #search') return { fill: async val => calls.push(['fill', val]) };
			if (selector === '.custom-view__syllabus-container label') return { filter: () => ({ first: () => ({ click: async () => calls.push(['choose']) }) }) };
			if (selector === '.tree-picker-id-primary-group, .tree-picker-id-secondary-group')
				return {
					locator: inputSelector =>
						inputSelector.includes(':not(:disabled)') ? { first: () => ({ waitFor: async () => calls.push(['ready']) }) } : { count: async () => checkboxes.length, nth: index => checkboxes[index] },
				};
			if (selector === '.tree-picker-id-content input')
				return {
					first: () => ({
						check: async opts => {
							calls.push(['content-check', opts]);
							throw new Error('Optional content checkbox is unavailable.');
						},
					}),
				};
			throw new Error(`Unexpected selector: ${selector}`);
		},
	};

	assert.equal(await prepareAustralianSyllabusPage(page, 'NSW', { syllabusName: 'English K–10' }), page);
	assert.deepEqual(calls.slice(0, 3), [['fill', 'English K–10'], ['choose'], ['ready']]);
	assert.deepEqual(
		calls.filter(([kind]) => kind === 'checkbox-click').map(([, i]) => i),
		[0],
	);
	assert.equal(checks[1], false);
	assert.deepEqual(calls.at(-1), ['content-check', { force: true }]);
});

// @terra-test-id syllabus.page-readiness
test('syllabus readiness rejects login routes and sign-in pages', async () => {
	/**
	 * Creates a page stub with a URL and visible body text.
	 *
	 * @param url Page address returned by the stub.
	 * @param text Visible body text returned by the stub.
	 *
	 * @returns A minimal page implementation for readiness checks.
	 */
	const page = (url, text) => ({ url: () => url, locator: () => ({ isVisible: async () => true, innerText: async () => text }) });
	assert.equal(await isAustralianSyllabusPageReady(page('https://example.edu/login', 'Public syllabus')), false);
	assert.equal(await isAustralianSyllabusPageReady(page(AUSTRALIAN_SYLLABUS_SOURCES.QLD.url, 'Sign in to continue')), false);
	assert.equal(await isAustralianSyllabusPageReady(page(AUSTRALIAN_SYLLABUS_SOURCES.QLD.url, 'Curriculum resources')), true);
});

// @terra-test-id syllabus.page-readiness-errors
test('syllabus readiness treats body visibility and text errors as not ready', async () => {
	const url = AUSTRALIAN_SYLLABUS_SOURCES.QLD.url;
	// hygiene-ignore single-use -- Keep the visibility failure fixture named so its expected optional-wait behavior is clear.
	const visibilityFailure = {
		url: () => url,
		locator: () => ({
			isVisible: async () => {
				throw new Error('body detached');
			},
			innerText: async () => 'ignored',
		}),
	};
	// hygiene-ignore single-use -- Keep the text failure fixture named so the fallback content assertion is isolated.
	const textFailure = {
		url: () => url,
		locator: () => ({
			isVisible: async () => true,
			innerText: async () => {
				throw new Error('body unreadable');
			},
		}),
	};
	assert.equal(await isAustralianSyllabusPageReady(visibilityFailure), false);
	assert.equal(await isAustralianSyllabusPageReady(textFailure), false);
});

// @terra-test-id syllabus.fetch.success
test('syllabus download completes interactive authentication and closes each session', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'syllabus-workflow-'));
	const storageStatePath = path.join(root, 'state.json');
	const headedModes = [];
	const closedModes = [];
	let storedAuthentication = false;
	let interactiveStarts = 0;
	const visitedUrls = [];
	try {
		const result = await fetchAustralianSyllabus({
			state: 'QLD',
			storageStatePath,
			outputDirectory: path.join(root, 'output'),
			interactive: true,
			timeoutMs: 1_000,
			onInteractiveStart: () => interactiveStarts++,
			createSession: async ({ headed, storageStatePath: requestedStatePath }) => {
				headedModes.push(headed);
				assert.equal(requestedStatePath, storageStatePath);
				// hygiene-ignore single-use -- Every session request receives the same mutable page fixture.
				const page = {
					currentUrl: 'about:blank',
					/**
					 * Current page address.
					 *
					 * @return The current address.
					 */
					url() {
						return this.currentUrl;
					},
					/**
					 * Navigates the stub to a requested curriculum URL.
					 *
					 * @param url Destination page address.
					 */
					async goto(url) {
						visitedUrls.push(url);
						this.currentUrl = !headed && !storedAuthentication ? 'https://curriculum.example/login' : url;
					},
					locator: selector => {
						assert.equal(selector, 'body');
						return { isVisible: async () => true, innerText: async () => 'Curriculum resources' };
					},
					getByRole: (role, opts) => {
						assert.equal(role, 'button');
						assert.equal(opts.name.toString(), '/download as word/i');
						return { click: async () => {} };
					},
					waitForEvent: async event => {
						assert.equal(event, 'download');
						return { suggestedFilename: () => 'Queensland Curriculum.docx', saveAs: async tgt => writeFile(tgt, Buffer.from('downloaded syllabus')) };
					},
				};
				return {
					browser: {},
					context: {
						newPage: async () => page,
						storageState: async ({ path: tgt }) => {
							storedAuthentication = true;
							await writeFile(tgt, JSON.stringify({ cookies: [], origins: [] }));
						},
					},
					close: async () => closedModes.push(headed),
				};
			},
		});

		assert.deepEqual(headedModes, [false, true, false]);
		assert.deepEqual(closedModes, [false, true, false]);
		assert.equal(interactiveStarts, 1);
		assert.equal(result.fileName, 'Queensland Curriculum.docx');
		assert.equal(result.state, 'QLD');
		assert.equal(result.sourceUrl, AUSTRALIAN_SYLLABUS_SOURCES.QLD.url);
		assert.ok(visitedUrls.length > 0);
		assert.ok(visitedUrls.every(url => url === AUSTRALIAN_SYLLABUS_SOURCES.QLD.url));
		assert.equal(await readFile(result.filePath, 'utf8'), 'downloaded syllabus');
		assert.deepEqual(JSON.parse(await readFile(storageStatePath, 'utf8')), { cookies: [], origins: [] });
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.fetch.missing-download
test('authenticated syllabus download reports a missing Word download and closes its session once', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'syllabus-download-failure-'));
	let closeCount = 0;
	try {
		await assert.rejects(
			fetchAustralianSyllabus({
				state: 'QLD',
				storageStatePath: path.join(root, 'state.json'),
				outputDirectory: path.join(root, 'output'),
				createSession: async () => ({
					browser: {},
					context: {
						newPage: async () => ({
							url: () => AUSTRALIAN_SYLLABUS_SOURCES.QLD.url,
							goto: async () => {},
							locator: selector => {
								assert.equal(selector, 'body');
								return { isVisible: async () => true, innerText: async () => 'Curriculum resources' };
							},
							getByRole: (role, opts) => {
								assert.equal(role, 'button');
								assert.equal(opts.name.toString(), '/download as word/i');
								return { click: async () => {} };
							},
							waitForEvent: async (event, opts) => {
								assert.equal(event, 'download');
								assert.equal(opts.timeout, 30_000);
								throw new Error('download event timed out');
							},
						}),
						storageState: async ({ path: tgt }) => writeFile(tgt, JSON.stringify({ cookies: [], origins: [] })),
					},
					close: async () => closeCount++,
				}),
			}),
			/The QLD curriculum page did not start a Word download\./u,
		);
		assert.equal(closeCount, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.fetch.save-failure
test('syllabus download preserves a save failure and closes its session', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'syllabus-save-failure-'));
	let closeCount = 0;
	// hygiene-ignore single-use -- Keep the fake syllabus page as a fixture so navigation and readiness calls share state.
	const page = {
		url: () => AUSTRALIAN_SYLLABUS_SOURCES.QLD.url,
		goto: async () => {},
		locator: selector => {
			assert.equal(selector, 'body');
			return { isVisible: async () => true, innerText: async () => 'Curriculum resources' };
		},
		getByRole: (role, opts) => {
			assert.equal(role, 'button');
			assert.equal(opts.name.toString(), '/download as word/i');
			return { click: async () => {} };
		},
		waitForEvent: async event => {
			assert.equal(event, 'download');
			return {
				suggestedFilename: () => 'Queensland Curriculum.docx',
				saveAs: async () => {
					throw new Error('disk full');
				},
			};
		},
	};

	try {
		await assert.rejects(
			fetchAustralianSyllabus({
				state: 'QLD',
				outputDirectory: root,
				createSession: async () => ({
					browser: {},
					context: { newPage: async () => page, storageState: async () => ({ cookies: [], origins: [] }) },
					close: async () => closeCount++,
				}),
			}),
			/disk full/u,
		);
		assert.equal(closeCount, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id syllabus.fetch.auth-required
test('syllabus download fails clearly and closes its session when authentication is missing', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'syllabus-auth-required-'));
	let closeCount = 0;
	try {
		await assert.rejects(
			fetchAustralianSyllabus({
				state: 'QLD',
				storageStatePath: path.join(root, 'state.json'),
				createSession: async () => {
					// hygiene-ignore single-use -- The context retains one mutable page across navigation calls.
					const page = {
						currentUrl: 'about:blank',
						/**
						 * Current page address.
						 *
						 * @return The current address.
						 */
						url() {
							return this.currentUrl;
						},
						/**
						 * Navigates the stub to the sign-in page.
						 *
						 * @param url Destination page address.
						 */
						async goto() {
							this.currentUrl = 'https://curriculum.example/login';
						},
					};
					return { browser: {}, context: { newPage: async () => page }, close: async () => closeCount++ };
				},
			}),
			/The curriculum page requires sign-in/u,
		);
		assert.equal(closeCount, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
