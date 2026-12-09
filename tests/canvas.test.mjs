/**
 * tests/canvas.test.mjs
 * Checks Canvas discovery, navigation, capture, and export.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
	canvasCourseUrl,
	canvasFileDownloadUrl,
	canvasFileUrl,
	canvasSourceKey,
	canvasResponseFileName,
	downloadCanvasFile,
	discoverCanvasCourses,
	getCanvasModuleGroups,
	hasCanvasPageContent,
	inferCanvasFileName,
	isCanvasReady,
	isCanvasPreviewBody,
	normalizeCanvasUrl,
	readCanvasPage,
	safeCanvasUrl,
	sanitizeCanvasFileName,
	sanitizeCanvasPageText,
	scrapeCanvas,
	scrapeCanvasCourse,
	scrapeCanvasGroup,
} from '@terra-symposium/scraping/canvas';

// COMPONENTS
import { Buffer } from 'node:buffer';

// DATA
import { URL } from 'node:url';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Builds an anchor-like Canvas DOM fixture used by serialized browser callbacks.
 *
 * @param o - Anchor URL, optional title and text, module-row label, and dashboard-card title.
 *
 * @returns A minimal DOM-like anchor consumed by Canvas extraction callbacks.
 */
function canvasAnchor(o) {
	const { href, title = '', text = '', label = '', cardTitle = '', ariaLabel = text } = o;
	return {
		href,
		textContent: text,
		querySelector: s => (s === '[data-testid="dashboard-card-title"]' && cardTitle ? { getAttribute: () => cardTitle } : null),
		getAttribute: n => (n === 'title' ? title : n === 'aria-label' ? ariaLabel : null),
		closest: () => ({ textContent: label }),
	};
}

/**
 * Creates a Playwright page fixture for discovery, readiness, reading, and export tests.
 *
 * @param opts - Initial URL, dashboard and course anchors, module nodes, and dashboard readiness.
 *
 * @returns The stub page and a getter for its current URL.
 */
function canvasPageFixture(opts = {}) {
	const { currentUrl: currUrl = 'https://canvas.example/dashboard', dashboardCourses = [], courses = [], modules = [], dashboardReady = false } = opts;
	let pageUrl = currUrl;
	let moduleReady = false;
	return {
		page: {
			url: () => pageUrl,
			goto: async u => {
				pageUrl = String(u);
				if (pageUrl.endsWith('/modules')) moduleReady = true;
			},
			waitForLoadState: async () => {},
			waitForURL: async p => {
				assert.equal(p(new URL(pageUrl)), true);
			},
			waitForFunction: async () => {},
			evaluate: async () => ({ text: 'Canvas course page text', links: [{ title: 'Slides', url: 'https://canvas.example/courses/9/files/44' }] }),
			locator: s => {
				const locator = {
					first: () => locator,
					waitFor: async () => {},
					isVisible: async () => (s === '#context_modules' && moduleReady) || (s.startsWith('.ic-DashboardCard__link') && dashboardReady),
					evaluateAll: async read => {
						if (s === '.ic-DashboardCard__link[href]') return read(dashboardCourses);
						if (s === 'a[href]') return read(typeof courses === 'function' ? courses(pageUrl) : courses);
						if (s === '#context_modules .context_module') return read(modules);
						return read([]);
					},
					locator: nestedSelector => ({ evaluateAll: async read => read(nestedSelector === 'a[href]' ? [canvasAnchor({ href: 'https://canvas.example/courses/9/files/44', text: 'Slides' })] : []) }),
				};
				return locator;
			},
		},
		/**
		 * Current URL of the fixture page.
		 *
		 * @return The page URL.
		 */
		get url() {
			return pageUrl;
		},
	};
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id canvas.url-file-helpers
test('Canvas URL and file helpers normalize routes, names, and preview responses', () => {
	assert.equal(normalizeCanvasUrl('https://student:secret@canvas.example/courses/9?token=private#module'), 'https://canvas.example/courses/9');
	assert.throws(() => normalizeCanvasUrl('file:///tmp/canvas'), /HTTP or HTTPS/u);
	assert.equal(safeCanvasUrl('https://student:secret@canvas.example/courses/9?token=private#module'), 'https://canvas.example/courses/9');
	assert.equal(safeCanvasUrl('ftp://student:secret@canvas.example/courses/9?token=private#module'), 'ftp://canvas.example/courses/9');
	assert.equal(canvasCourseUrl('https://canvas.example/courses/9/modules?view=all'), 'https://canvas.example/courses/9');
	assert.equal(canvasCourseUrl('https://canvas.example/dashboard'), undefined);
	assert.equal(canvasFileUrl('https://canvas.example/courses/9/files/44/download?token=private'), 'https://canvas.example/courses/9/files/44');
	assert.equal(canvasFileDownloadUrl('https://canvas.example/courses/9/files/44?download=1'), 'https://canvas.example/courses/9/files/44/download?download_frd=1');
	assert.equal(canvasResponseFileName("attachment; filename*=UTF-8''Lecture%20notes.pdf"), 'Lecture notes.pdf');
	assert.equal(canvasResponseFileName('attachment; filename="lecture notes.pdf"'), 'lecture notes.pdf');
	assert.equal(canvasResponseFileName(undefined), undefined);
	assert.equal(canvasResponseFileName("attachment; filename*=UTF-8''bad%XXname.pdf"), 'bad%XXname.pdf');
	assert.equal(canvasSourceKey('https://CANVAS.example/courses/9/pages/Intro/?token=private#Section%20One'), 'https://canvas.example/courses/9/pages/Intro#section one');
	assert.equal(canvasSourceKey('https://canvas.example/courses/9/pages/Intro#Bad%XXFragment'), 'https://canvas.example/courses/9/pages/Intro#bad%xxfragment');
	assert.equal(safeCanvasUrl('not a URL?token=private'), 'not a URL');
	const malformedSecretUrl = safeCanvasUrl('https://student:secret@canvas.example invalid/path?token=private#module');
	assert.equal(malformedSecretUrl, 'https://[redacted]@canvas.example invalid/path');
	assert.doesNotMatch(malformedSecretUrl, /student|secret|private|module/u);
	assert.equal(canvasFileUrl('not a URL'), undefined);
	assert.equal(canvasCourseUrl('not a URL'), undefined);
	assert.equal(inferCanvasFileName('lecture.bin', 'application/pdf; charset=binary'), 'lecture.pdf');
	assert.equal(inferCanvasFileName('notes.bin', 'text/plain; charset=utf-8'), 'notes.txt');
	assert.equal(inferCanvasFileName('data.bin', 'application/json'), 'data.json');
	assert.equal(sanitizeCanvasFileName('../../Lecture Notes.pdf'), 'lecture-notes.pdf');
	assert.equal(sanitizeCanvasFileName('Canvas - Lecture Notes.pdf'), 'lecture-notes.pdf');
	assert.equal(sanitizeCanvasPageText(' \nSkip to content\nIntroduction\nRead the notes.\nPrevious\nNext', 'Introduction'), 'Read the notes.');
	assert.equal(isCanvasPreviewBody(Buffer.from('<html><body class="ic-Layout">Preview</body></html>'), 'text/html'), true);
	assert.equal(isCanvasPreviewBody(Buffer.from('<html><body>Not a Canvas preview</body></html>'), 'text/html'), false);
});

// @terra-test-id canvas.download-intermediate-route
test('Canvas download follows an intermediate file route and disposes each response', async () => {
	const requested = [];
	const disposed = [];
	// hygiene-ignore single-use -- Distinct responses verify redirect disposal and final response ownership.
	const responses = [
		{ url: () => 'https://canvas.example/courses/9/files/44', dispose: async () => disposed.push('intermediate') },
		{ url: () => 'https://canvas.example/courses/9/files/44/download?download_frd=1', dispose: async () => disposed.push('final') },
	];
	// hygiene-ignore single-use -- Retain the awaited response to assert its final redirected URL.
	const response = await downloadCanvasFile(
		{
			get: async (url, opts) => {
				requested.push([url, opts]);
				return responses.shift();
			},
		},
		'https://canvas.example/courses/9/files/44?token=private',
	);

	assert.equal(response.url(), 'https://canvas.example/courses/9/files/44/download?download_frd=1');
	assert.deepEqual(
		requested.map(([url]) => url),
		['https://canvas.example/courses/9/files/44/download?download_frd=1', 'https://canvas.example/courses/9/files/44/download?download_frd=1'],
	);
	assert.ok(requested.every(([, opts]) => opts.timeout === 60_000));
	assert.deepEqual(disposed, ['intermediate']);
});

// @terra-test-id canvas.page-empty-error
test('Canvas page read rejects empty content and removes private URL data from the error', async () => {
	// hygiene-ignore single-use -- Keep a readable multi-line page stub for the empty-content failure contract.
	const page = {
		url: () => 'https://canvas.example/courses/9/pages/intro?token=private',
		goto: async () => {},
		waitForURL: async () => {},
		waitForLoadState: async () => {},
		waitForFunction: async () => {},
		evaluate: async () => ({ text: '   ', links: [] }),
	};
	await assert.rejects(readCanvasPage(page, { title: 'Introduction', url: 'https://canvas.example/courses/9/modules/items/1?secret=private', type: 'page' }), err => {
		assert.match(err.message, /no readable content/u);
		assert.match(err.message, /https:\/\/canvas\.example\/courses\/9\/pages\/intro/u);
		assert.doesNotMatch(err.message, /private|secret|token/u);
		return true;
	});
});

// @terra-test-id canvas.module-classification
test('Canvas module discovery classifies pages, files, and external links before filtering', async () => {
	const page = {
		locator: selector =>
			selector === '#context_modules'
				? { waitFor: async () => {} }
				: {
						evaluateAll: async readGroups =>
							readGroups([
								{
									querySelector: name => (name === '.name' ? { textContent: 'Week One' } : null),
									querySelectorAll: () => [
										{ href: 'https://canvas.example/courses/9/pages/intro', textContent: 'Introduction', closest: () => ({ textContent: 'Page' }) },
										{ href: 'https://canvas.example/courses/9/files/44', textContent: 'Lecture slides', closest: () => ({ textContent: 'Attachment File' }) },
										{ href: 'https://example.edu/reading', textContent: 'Reading link', closest: () => ({ textContent: 'External Link' }) },
									],
								},
							]),
					},
	};

	assert.deepEqual(await getCanvasModuleGroups(page, ['week one']), [
		{
			title: 'Week One',
			items: [
				{ title: 'Introduction', url: 'https://canvas.example/courses/9/pages/intro', type: 'page' },
				{ title: 'Lecture slides', url: 'https://canvas.example/courses/9/files/44', type: 'file' },
				{ title: 'Reading link', url: 'https://example.edu/reading', type: 'link' },
			],
		},
	]);
	assert.deepEqual(await getCanvasModuleGroups(page, ['missing week']), []);
});

// @terra-test-id canvas.module-restricted-items
test('Canvas module discovery preserves restricted rows without accessible links', async () => {
	const prevLocation = globalThis.location;
	globalThis.location = { pathname: '/courses/9/modules', origin: 'https://canvas.example' };
	try {
		// hygiene-ignore single-use -- Keep the locked module row as a named DOM fixture for the restricted-resource assertions.
		const lockedRow = {
			textContent: 'Locked notes are not available',
			id: '',
			querySelector: selector => (selector === '.item_name, .ig-title, .title' ? { textContent: 'Locked notes' } : null),
			getAttribute: name => (name === 'data-item-id' ? '55' : null),
		};
		// hygiene-ignore single-use -- Keep the fake Playwright page as one fixture so selector callbacks share the test state.
		const page = {
			locator: selector =>
				selector === '#context_modules'
					? {
							waitFor: async () => {
								throw new Error('optional visibility wait timed out');
							},
						}
					: {
							evaluateAll: async read =>
								read([
									{
										querySelector: name => (name === '.name' ? { textContent: 'Week Locked' } : null),
										querySelectorAll: name => (name.includes('a[href]') ? [] : [lockedRow]),
									},
								]),
						},
		};
		assert.deepEqual(await getCanvasModuleGroups(page), [{ title: 'Week Locked', items: [{ title: 'Locked notes', url: 'https://canvas.example/courses/9/modules#locked-55', type: 'restricted' }] }]);
	} finally {
		if (prevLocation === undefined) delete globalThis.location;
		else globalThis.location = prevLocation;
	}
});

// @terra-test-id canvas.group-dedup-and-sanitization
test('Canvas group export deduplicates downloads and strips secrets from recorded links', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-group-'));
	const requestedUrls = [];
	let disposed = 0;
	try {
		const result = await scrapeCanvasGroup({
			page: {},
			request: {
				get: async url => {
					requestedUrls.push(url);
					return {
						ok: () => true,
						status: () => 200,
						url: () => url,
						headers: () => ({ 'content-disposition': "attachment; filename*=UTF-8''Study%20Guide.pdf", 'content-type': 'application/pdf' }),
						body: async () => Buffer.from('pdf bytes'),
						dispose: async () => disposed++,
					};
				},
			},
			course: { title: 'Course Name', url: 'https://student:secret@canvas.example/courses/9?token=private' },
			group: {
				title: 'Week 1',
				items: [
					{ title: 'Slides', url: 'https://student:secret@canvas.example/courses/9/files/44?token=private', type: 'file' },
					{ title: 'Duplicate Slides', url: 'https://canvas.example/courses/9/files/44/download?other=private', type: 'file' },
					{ title: 'Reading', url: 'https://reader:secret@example.edu/book?token=private#chapter', type: 'link' },
				],
			},
			output: root,
		});

		assert.equal(requestedUrls.length, 1);
		assert.equal(requestedUrls[0], 'https://canvas.example/courses/9/files/44/download?download_frd=1');
		assert.equal(disposed, 1);
		assert.equal(result.course.url, 'https://canvas.example/courses/9');
		assert.deepEqual(result.links, ['https://example.edu/book']);
		assert.equal(result.errors.length, 0);
		assert.equal(result.files.length, 2);
		const downloadedFile = result.files.find(file => file.name === 'Study Guide.pdf');
		assert.ok(downloadedFile);
		assert.equal(path.basename(downloadedFile.path), '44-study-guide.pdf');
		assert.equal(downloadedFile.sourceUrl, 'https://canvas.example/courses/9/files/44');
		assert.equal(await readFile(downloadedFile.path, 'utf8'), 'pdf bytes');
		assert.doesNotMatch(JSON.stringify(result), /student|reader:secret|token=private|other=private/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.group-download-failure
test('Canvas group export records failed downloads and always disposes the response', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-download-failure-'));
	let disposed = 0;
	try {
		const result = await scrapeCanvasGroup({
			page: {},
			request: {
				get: async () => ({ ok: () => false, status: () => 403, url: () => 'https://canvas.example/courses/9/files/44/download?download_frd=1', dispose: async () => disposed++ }),
			},
			course: { title: 'Course', url: 'https://canvas.example/courses/9' },
			group: { title: 'Week 1', items: [{ title: 'Slides', url: 'https://canvas.example/courses/9/files/44', type: 'file' }] },
			output: root,
		});

		assert.equal(result.items[0].status, 'inaccessible');
		assert.equal(result.items[0].reason, 'download returned HTTP 403');
		assert.match(result.errors[0], /Slides: download returned HTTP 403/u);
		assert.equal(disposed, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.group-preview-rejected
test('Canvas group export rejects an HTML preview as a file and disposes the response', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-preview-response-'));
	let disposed = 0;
	try {
		const result = await scrapeCanvasGroup({
			page: {},
			request: {
				get: async url => ({
					ok: () => true,
					status: () => 200,
					url: () => url,
					headers: () => ({ 'content-type': 'text/html' }),
					body: async () => Buffer.from('<html><body class="ic-Layout">Sign in to view this file</body></html>'),
					dispose: async () => disposed++,
				}),
			},
			course: { title: 'Course', url: 'https://canvas.example/courses/9' },
			group: { title: 'Week 1', items: [{ title: 'Slides', url: 'https://canvas.example/courses/9/files/44', type: 'file' }] },
			output: root,
		});

		assert.equal(result.items[0].status, 'inaccessible');
		assert.equal(result.items[0].reason, 'Canvas returned an HTML preview instead of the file download.');
		assert.deepEqual(result.errors, ['Slides: Canvas returned an HTML preview instead of the file download.']);
		assert.equal(result.files.length, 1);
		assert.equal(disposed, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.module-page-attachments
test('Canvas module file pages capture their content and download linked attachments', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-module-file-'));
	const requestedUrls = [];
	const links = [
		{ title: 'F05 structures and file processing.pdf', url: 'https://canvas.example/courses/9/files/51' },
		{ title: 'F05_fullcodes.zip', url: 'https://canvas.example/courses/9/files/52' },
	];
	// hygiene-ignore single-use -- Keep the named page fixture passed to the workflow under test.
	const page = {
		goto: async () => {},
		url: () => 'https://canvas.example/courses/9/pages/forum05-structures-and-file-processing',
		waitForURL: async () => {},
		waitForLoadState: async () => {},
		waitForFunction: async () => {},
		evaluate: async () => ({ text: 'Forum 05\nRead the structures and file-processing notes.\nRelevant chapters: 10 and 11.', links }),
		locator: () => ({ first: () => ({ locator: () => ({ evaluateAll: async () => links }) }) }),
	};
	try {
		const result = await scrapeCanvasGroup({
			page,
			request: {
				get: async url => {
					requestedUrls.push(url);
					return {
						ok: () => true,
						status: () => 200,
						url: () => url,
						headers: () => ({
							'content-disposition': `attachment; filename="${url.endsWith('/51/download?download_frd=1') ? 'F05.pdf' : 'F05.zip'}"`,
							'content-type': url.endsWith('/51/download?download_frd=1') ? 'application/pdf' : 'application/zip',
						}),
						body: async () => Buffer.from(url.endsWith('/51/download?download_frd=1') ? '%PDF-1.7 fixture' : 'zip fixture'),
						dispose: async () => {},
					};
				},
			},
			course: { title: 'Course', url: 'https://canvas.example/courses/9' },
			group: { title: 'Topic 5', items: [{ title: 'FORUM05 - Structures and file processing', url: 'https://canvas.example/courses/9/modules/items/81', type: 'file' }] },
			output: root,
		});

		assert.equal(result.items[0].status, 'captured');
		assert.match(await readFile(result.items[0].localPath, 'utf8'), /Relevant chapters: 10 and 11/u);
		assert.deepEqual(requestedUrls, ['https://canvas.example/courses/9/files/51/download?download_frd=1', 'https://canvas.example/courses/9/files/52/download?download_frd=1']);
		assert.deepEqual(
			result.files.filter(file => file.name.endsWith('.pdf') || file.name.endsWith('.zip')).map(file => file.name),
			['F05.pdf', 'F05.zip'],
		);
		assert.equal(result.items.length, 3);
		assert.ok(result.items.slice(1).every(item => item.status === 'captured'));
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.course-discovery
test('Canvas course discovery canonicalizes and filters the course list', async () => {
	const fixture = canvasPageFixture({
		dashboardCourses: [
			canvasAnchor({ href: 'https://canvas.example/courses/9/?module=1', text: 'Course 9', cardTitle: 'Biology Semester 1 2026' }),
			canvasAnchor({ href: 'https://canvas.example/courses/9', text: 'Duplicate title', cardTitle: 'Biology Semester 1 2026' }),
			canvasAnchor({ href: 'https://canvas.example/courses/10', text: 'Course 10', cardTitle: 'Professional development' }),
			canvasAnchor({ href: 'https://canvas.example/courses/not-a-course', text: 'Invalid course' }),
		],
		courses: [canvasAnchor({ href: 'https://canvas.example/courses/11', text: 'Ignored fallback course' })],
	});

	assert.deepEqual(await discoverCanvasCourses(fixture.page, 'https://canvas.example/dashboard'), [{ title: 'Biology Semester 1 2026', url: 'https://canvas.example/courses/9' }]);
	assert.deepEqual(await discoverCanvasCourses(fixture.page, 'https://canvas.example/dashboard', { includeAllCourses: true }), [
		{ title: 'Biology Semester 1 2026', url: 'https://canvas.example/courses/9' },
		{ title: 'Professional development', url: 'https://canvas.example/courses/10' },
	]);
	const fallback = canvasPageFixture({
		courses: url => (url.endsWith('/courses') ? [canvasAnchor({ href: 'https://canvas.example/courses/12', text: 'Fallback', cardTitle: 'English Semester 2 2026' })] : []),
	});
	assert.deepEqual(await discoverCanvasCourses(fallback.page, 'https://canvas.example/dashboard'), [{ title: 'English Semester 2 2026', url: 'https://canvas.example/courses/12' }]);
	assert.equal(fallback.url, 'https://canvas.example/courses');
	const dashboardOnly = canvasPageFixture();
	assert.deepEqual(await discoverCanvasCourses(dashboardOnly.page, 'https://canvas.example/dashboard', { dashboardScope: true }), []);
	assert.equal(dashboardOnly.url, 'https://canvas.example/dashboard');
});

// @terra-test-id canvas.course-discovery-aria-label
test('Canvas course discovery uses an accessible label when visible title text is absent', async () => {
	// hygiene-ignore single-use -- Keep the prepared Canvas fixture named so setup and the targeted scrape assertion remain connected.
	const fixture = canvasPageFixture({
		courses: [canvasAnchor({ href: 'https://canvas.example/courses/13', ariaLabel: 'Accessible course title' })],
	});

	assert.deepEqual(await discoverCanvasCourses(fixture.page, 'https://canvas.example/courses', { includeAllCourses: true }), [
		{ title: 'Accessible course title', url: 'https://canvas.example/courses/13' },
	]);
});

// @terra-test-id canvas.course-export-selection
test('Canvas course export applies group selection and captures links without requesting downloads', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-course-export-'));
	const requested = [];
	// hygiene-ignore single-use -- Name the minimal Canvas module builder to keep the DOM fixture readable.
	const module = items => ({
		querySelector: selector => (selector === '.name' ? { textContent: 'Week One' } : null),
		querySelectorAll: () => items.map(canvasAnchor),
	});
	const fixture = canvasPageFixture({
		modules: [module([{ href: 'https://example.edu/reading', text: 'Reading', label: 'External Link' }])],
	});
	try {
		const result = await scrapeCanvasCourse({
			page: fixture.page,
			request: { get: async url => requested.push(url) },
			course: { title: 'Course 9', url: 'https://canvas.example/courses/9' },
			output: root,
			groupMatches: ['week one'],
			log: () => {},
		});

		assert.equal(fixture.url, 'https://canvas.example/courses/9/modules');
		assert.equal(result.length, 1);
		assert.equal(result[0].title, 'Week One');
		assert.deepEqual(result[0].links, ['https://example.edu/reading']);
		assert.equal(result[0].items[0].status, 'linked');
		assert.deepEqual(requested, []);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.readiness-routes
test('Canvas readiness rejects sign-in routes and opens a course module page when needed', async () => {
	assert.equal(await isCanvasReady(canvasPageFixture({ currentUrl: 'https://canvas.example/login' }).page), false);
	assert.equal(await isCanvasReady(canvasPageFixture({ dashboardReady: true }).page), true);

	const course = canvasPageFixture({ currentUrl: 'https://canvas.example/courses/9' });
	assert.equal(await isCanvasReady(course.page), true);
	assert.equal(course.url, 'https://canvas.example/courses/9/modules');
	// hygiene-ignore single-use -- Keep captured visibility errors separate so the test can inspect the workflow diagnostic.
	const visibilityErrs = {
		url: () => 'https://canvas.example/dashboard',
		locator: () => ({
			first: () => ({
				isVisible: async () => {
					throw new Error('locator not ready');
				},
			}),
			isVisible: async () => {
				throw new Error('locator not ready');
			},
		}),
	};
	assert.equal(await isCanvasReady(visibilityErrs), false);
});

// @terra-test-id canvas.page-read-results
test('Canvas page reading returns visible text and canonical file links', async () => {
	const content = await readCanvasPage(canvasPageFixture({ currentUrl: 'https://canvas.example/courses/9/modules/items/2' }).page, {
		title: 'Week One',
		url: 'https://canvas.example/courses/9/pages/intro?token=private',
		type: 'page',
	});

	assert.equal(content.text, 'Week One\nhttps://canvas.example/courses/9/pages/intro\n\nCanvas course page text');
	assert.deepEqual(content.files, [{ title: 'Slides', url: 'https://canvas.example/courses/9/files/44', type: 'file' }]);
});

// @terra-test-id canvas.page-browser-callbacks
test('Canvas page reading executes route, readiness, DOM cleanup, and link extraction callbacks', async () => {
	const prevDocument = globalThis.document;
	let chromeRemoved = 0;
	const fileLinks = [
		{ innerText: 'Slides', textContent: 'Slides', href: 'https://canvas.example/courses/9/files/44?token=secret' },
		{ innerText: '', textContent: 'Duplicate slides', href: 'https://canvas.example/courses/9/files/44/download?other=secret' },
	];
	const clone = {
		innerText: 'Introduction\nSkip to content\nUseful material',
		textContent: 'Introduction\nSkip to content\nUseful material',
		querySelectorAll: selector => {
			if (selector === 'a[href]') return fileLinks;
			return [
				{
					remove: () => {
						chromeRemoved++;
						clone.innerText = 'Introduction\nUseful material';
					},
				},
			];
		},
	};
	// hygiene-ignore single-use -- Keep the content element fixture named so its DOM fields remain shared by the mocked reader.
	const contentElement = { textContent: 'Useful material', getBoundingClientRect: () => ({ height: 1 }), cloneNode: () => clone };
	globalThis.document = {
		querySelectorAll: selector => (selector === '#content' || selector === '#wiki_page_show .user_content' ? [contentElement] : []),
	};
	try {
		// hygiene-ignore single-use -- Keep the fake Playwright page as one fixture so selector callbacks share the test state.
		const page = {
			url: () => 'https://canvas.example/courses/9/pages/intro?token=private',
			goto: async () => {},
			waitForURL: async predicate => assert.equal(predicate(new URL('https://canvas.example/courses/9/pages/intro')), true),
			waitForLoadState: async () => {},
			waitForFunction: async predicate => assert.equal(predicate(), true),
			evaluate: async callback => callback(),
		};
		const result = await readCanvasPage(page, { title: 'Introduction', url: 'https://canvas.example/courses/9/modules/items/1?secret=private', type: 'page' });
		assert.equal(chromeRemoved, 1);
		assert.equal(result.text, 'Introduction\nhttps://canvas.example/courses/9/modules/items/1\n\nUseful material');
		assert.deepEqual(result.files, [{ title: 'Slides', url: fileLinks[0].href, type: 'file' }]);
	} finally {
		if (prevDocument === undefined) delete globalThis.document;
		else globalThis.document = prevDocument;
	}
});

// @terra-test-id canvas.page-content-filter
test('Canvas navigation-only pages are not treated as captured source material', () => {
	assert.equal(hasCanvasPageContent('Week8 Lecture Recording\nhttps://canvas.example/courses/9/modules/items/2\n\nWeek8 Lecture Recording\n\nPrevious\nNext', 'Week8 Lecture Recording'), false);
	assert.equal(hasCanvasPageContent('Introduction\nhttps://canvas.example/courses/9/pages/intro\n\nIntroduction\nRead the subject guide.\nPrevious\nNext', 'Introduction'), true);
});

// @terra-test-id canvas.group-page-links-and-item-states
test('Canvas group capture adds page-linked files and records restricted, linked, and duplicate items', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-page-linked-files-'));
	let downloads = 0;
	// hygiene-ignore single-use -- Keep the link collection named so the fake DOM reader returns the exact fixture set.
	const links = [{ title: 'Slides.pdf', url: 'https://canvas.example/courses/9/files/44' }];
	// hygiene-ignore single-use -- Keep the fake Playwright page as one fixture so selector callbacks share the test state.
	const page = {
		url: () => 'https://canvas.example/courses/9/pages/intro',
		goto: async () => {},
		waitForURL: async () => {},
		waitForLoadState: async () => {},
		waitForFunction: async () => {},
		evaluate: async () => ({ text: 'Introduction\nRead this material.', links }),
	};
	try {
		const result = await scrapeCanvasGroup({
			page,
			request: {
				get: async url => {
					downloads++;
					return {
						ok: () => true,
						status: () => 200,
						url: () => url,
						headers: () => ({ 'content-disposition': 'attachment; filename="slides.pdf"', 'content-type': 'application/pdf' }),
						body: async () => Buffer.from('slides'),
						dispose: async () => {},
					};
				},
			},
			course: { title: 'Course', url: 'https://canvas.example/courses/9' },
			group: {
				title: 'Week One',
				items: [
					{ title: 'Introduction', url: 'https://canvas.example/courses/9/pages/intro', type: 'page' },
					{ title: 'Locked', url: 'https://canvas.example/courses/9/modules#locked-55', type: 'restricted' },
					{ title: 'Reading', url: 'https://example.edu/reading?token=private', type: 'link' },
					{ title: 'Reading duplicate', url: 'https://example.edu/reading?different=secret', type: 'link' },
				],
			},
			output: root,
		});
		assert.deepEqual(
			result.items.map(item => item.status),
			['captured', 'restricted', 'linked', 'duplicate', 'captured'],
		);
		assert.equal(result.items[4].parentSourceId, result.items[0].sourceId);
		assert.equal(downloads, 1);
		assert.deepEqual(result.links, ['https://example.edu/reading']);
		assert.equal(await readFile(result.items[0].localPath, 'utf8'), 'Introduction\nhttps://canvas.example/courses/9/pages/intro\n\nRead this material.');
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.course-no-matching-groups
test('Canvas course export skips scraping when no module groups match', async () => {
	// hygiene-ignore single-use -- Keep the prepared Canvas fixture named so setup and the targeted scrape assertion remain connected.
	const fixture = canvasPageFixture();
	const logs = [];
	// hygiene-ignore single-use -- Keep the awaited export result named until its manifest and file assertions finish.
	const exported = await scrapeCanvasCourse({
		page: fixture.page,
		request: {},
		course: { title: 'Course', url: 'https://canvas.example/courses/9' },
		output: '/tmp/canvas-test-output',
		groupMatches: ['missing'],
		log: message => logs.push(message),
	});
	assert.deepEqual(exported, []);
	assert.deepEqual(logs, ['no matching module groups found for Course; skipping']);
});

// @terra-test-id canvas.export-injected-session
test('Canvas export uses the injected session and writes a local manifest and download', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-export-'));
	const output = path.join(root, 'export');
	const storageStatePath = path.join(root, 'state.json');
	// hygiene-ignore single-use -- The injected session reuses one captured page fixture across requests.
	const fixture = canvasPageFixture({
		courses: [canvasAnchor({ href: 'https://canvas.example/courses/9', text: 'Course 9', title: 'Course 9' })],
		modules: [
			(items => ({ querySelector: s => (s === '.name' ? { textContent: 'Week One' } : null), querySelectorAll: () => items.map(canvasAnchor) }))([
				canvasAnchor({ href: 'https://canvas.example/courses/9/files/44?token=private', text: 'Slides', label: 'Attachment File' }),
			]),
		],
	});
	let closeCount = 0;
	let sessionOpts;
	try {
		const result = await scrapeCanvas({
			canvasUrl: 'https://canvas.example/courses/9?token=private',
			output,
			storageStatePath,
			includeAllCourses: true,
			log: () => {},
			createSession: async opts => {
				sessionOpts = opts;
				return {
					browser: {},
					context: {
						newPage: async () => fixture.page,
						request: {
							get: async url => ({
								ok: () => true,
								status: () => 200,
								url: () => url,
								headers: () => ({ 'content-disposition': 'attachment; filename="slides.pdf"', 'content-type': 'application/pdf' }),
								body: async () => Buffer.from('course slides'),
								dispose: async () => {},
							}),
						},
						storageState: async ({ path: tgt }) => {
							await writeFile(tgt, JSON.stringify({ cookies: [], origins: [] }));
						},
					},
					close: async () => closeCount++,
				};
			},
		});

		assert.equal(sessionOpts.headed, false);
		assert.equal(sessionOpts.storageStatePath, storageStatePath);
		assert.equal(closeCount, 1);
		assert.deepEqual(result.manifest.courses, [{ title: 'Course 9', url: 'https://canvas.example/courses/9', groups: ['Week One'] }]);
		assert.equal(result.manifest.groups[0].files[1].name, 'slides.pdf');
		assert.equal(await readFile(result.manifest.groups[0].files[1].path, 'utf8'), 'course slides');
		assert.deepEqual(JSON.parse(await readFile(path.join(output, 'manifest.json'), 'utf8')), result.manifest);
		await access(storageStatePath);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.export-interactive-and-default-logger
test('Canvas export invokes the interactive-start and default logger callbacks', async t => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-export-interactive-'));
	// hygiene-ignore single-use -- Keep the output path named so temporary artifacts and cleanup use the same location.
	const output = path.join(root, 'export');
	// hygiene-ignore single-use -- Keep the URL read counter in the mock closure to verify the page navigation boundary.
	let urlReads = 0;
	let closeCount = 0;
	const consoleMessages = [];
	t.mock.method(console, 'log', message => consoleMessages.push(message));
	// hygiene-ignore single-use -- Keep the fake Playwright page as one fixture so selector callbacks share the test state.
	const page = {
		url: () => (++urlReads === 1 ? 'https://canvas.example/login' : 'https://canvas.example/dashboard'),
		goto: async () => {},
		waitForLoadState: async () => {},
		locator: selector => {
			const locator = { first: () => locator, waitFor: async () => {}, isVisible: async () => selector !== '#context_modules' };
			locator.evaluateAll = async read => read(selector === '.ic-DashboardCard__link[href]' ? [canvasAnchor({ href: 'https://canvas.example/courses/9', cardTitle: 'Biology Semester 1 2026' })] : []);
			return locator;
		},
	};
	try {
		const result = await scrapeCanvas({
			canvasUrl: 'https://student:secret@canvas.example/dashboard?token=private',
			output,
			headed: true,
			interactive: true,
			includeAllCourses: true,
			createSession: async () => ({
				browser: {},
				context: { newPage: async () => page, request: {}, storageState: async ({ path: tgt }) => writeFile(tgt, '{}') },
				close: async () => closeCount++,
			}),
		});
		assert.ok(result.logs.some(line => line.includes('complete Canvas sign-in in the opened browser')));
		assert.ok(consoleMessages.some(line => line.includes('[canvas-export] starting download export')));
		assert.ok(consoleMessages.some(line => line.includes('[canvas-export] download export complete')));
		assert.doesNotMatch(JSON.stringify(result), /student:secret|token=private/u);
		assert.equal(closeCount, 1);
		assert.deepEqual(result.manifest.courses, [{ title: 'Biology Semester 1 2026', url: 'https://canvas.example/courses/9', groups: [] }]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id canvas.export.no-matching-courses
test('Canvas export reports an empty dashboard without leaking URL secrets and closes its session', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'canvas-export-empty-dashboard-'));
	const output = path.join(root, 'export');
	// hygiene-ignore single-use -- Keep the prepared Canvas fixture named so setup and the targeted scrape assertion remain connected.
	const fixture = canvasPageFixture({ dashboardReady: true });
	let closeCount = 0;
	const logs = [];
	try {
		await assert.rejects(
			scrapeCanvas({
				canvasUrl: 'https://student:secret@canvas.example/dashboard?token=private#home',
				output,
				log: (message, failure) => logs.push({ message, failure }),
				createSession: async () => ({
					browser: {},
					context: { newPage: async () => fixture.page, request: {}, storageState: async () => {} },
					close: async () => closeCount++,
				}),
			}),
			/No matching Canvas courses were found at https:\/\/canvas\.example\/dashboard/u,
		);
		assert.equal(closeCount, 1);
		assert.deepEqual(logs.at(-1), {
			message: '[canvas-export] No matching Canvas courses were found at https://canvas.example/dashboard.',
			failure: true,
		});
		assert.doesNotMatch(JSON.stringify(logs), /student:secret|token=private|#home/u);
		assert.deepEqual(await readdir(output), ['canvas-export.log']);
		assert.match(await readFile(path.join(output, 'canvas-export.log'), 'utf8'), /No matching Canvas courses/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
