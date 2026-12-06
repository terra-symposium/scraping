/**
 * src/canvas.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import os from 'node:os';
import path from 'node:path';
import { authenticateWorkflow, resolveWorkflowStorageStatePath } from './workflows/browser.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { checkCollection, safeSourceUrl } from './collection.js';

// TYPES
import type { APIRequestContext, APIResponse, Page } from 'playwright';
import type { WorkflowBrowserSession, WorkflowSessionFactoryOptions } from './workflows/browser.js';
import type { CollectedItem } from './collection.js';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/
const CANVAS_REGEX = /^canvas-+/;

/**
 * One file, page, or external link discovered in a Canvas module group.
 */
export type CanvasItem = { title: string; url: string; type: 'file' | 'page' | 'link' | 'restricted'; parentSourceId?: string };
/**
 * A Canvas course with its display title and canonical course URL.
 */
export type CanvasCourse = { title: string; url: string };
/**
 * A Canvas course module and the resources listed inside it.
 */
export type CanvasGroup = { title: string; items: CanvasItem[] };
/**
 * A locally saved Canvas file with its optional sanitized source URL.
 */
export type CanvasFile = { path: string; name: string; sourceUrl?: string };
/**
 * Captured files, text, links, and per-item errors from one module group.
 */
export type ExportedGroup = { course: CanvasCourse; title: string; files: CanvasFile[]; textPath: string; links: string[]; text: string; errors: string[]; items: CollectedItem[] };
/**
 * Complete local Canvas export manifest with course and module summaries.
 */
export type CanvasExportManifest = { source: string; mode: 'download'; courses: { title: string; url: string; groups: string[] }[]; groups: ExportedGroup[] };
/**
 * Browser, course-selection, output, and logging options for a Canvas export.
 */
export type CanvasScrapeOptions = {
	canvasUrl: string;
	output?: string;
	groupMatches?: string[];
	storageStatePath?: string;
	headed?: boolean;
	interactive?: boolean;
	includeAllCourses?: boolean;
	/**
	 * Optional factory for consumer-specific browser sessions.
	 */
	createSession?: (options: WorkflowSessionFactoryOptions) => Promise<WorkflowBrowserSession>;
	log?: (message: string, failure?: boolean) => void;
};
/**
 * Result returned by a Canvas export after writing its manifest and log.
 */
export type CanvasScrapeResult = { output: string; manifest: CanvasExportManifest; logs: string[] };
/**
 * Authenticated page, request, course, and output inputs for one course scrape.
 */
export type ScrapeCanvasCourseOptions = {
	page: Page;
	request: APIRequestContext;
	course: CanvasCourse;
	output: string;
	groupMatches?: string[];
	log?: (message: string, failure?: boolean) => void;
};

/**
 * Module heading and raw linked resources extracted from Canvas's DOM.
 */
type RawCanvasGroup = { title: string; items: { title: string; url: string; label: string; restricted?: boolean }[] };
/**
 * Visible anchor title and absolute URL read from a Canvas page.
 */
type RawCanvasLink = { title: string; url: string };
const TEXT_EXTS = new Set([
	'.asm',
	'.bat',
	'.c',
	'.cc',
	'.conf',
	'.cpp',
	'.css',
	'.cxx',
	'.def',
	'.diff',
	'.eml',
	'.graphql',
	'.h',
	'.hh',
	'.htm',
	'.html',
	'.ics',
	'.ifb',
	'.ini',
	'.java',
	'.js',
	'.json',
	'.ksh',
	'.list',
	'.log',
	'.mht',
	'.mhtml',
	'.md',
	'.markdown',
	'.mjs',
	'.patch',
	'.pl',
	'.properties',
	'.py',
	'.rst',
	'.s',
	'.sh',
	'.sql',
	'.srt',
	'.text',
	'.toml',
	'.ts',
	'.tsx',
	'.tsv',
	'.txt',
	'.vcf',
	'.vtt',
	'.xml',
	'.yaml',
	'.yml',
]);

/**
 * Absorbs an expected failure from a best-effort Canvas page wait.
 *
 * @return `undefined` so optional page transitions do not stop collection.
 */
// @terra-test-source canvas.ignore-wait-failure
function ignoreCanvasWaitFailure(): undefined {
	return undefined;
}

/**
 * Reports a missing optional Canvas visibility check as not visible.
 *
 * @return `false` so a transient locator timeout does not make the page appear ready.
 */
// @terra-test-source canvas.ignore-visibility-failure
function ignoreCanvasVisibilityFailure(): false {
	return false;
}

/**
 * Discards a progress or failure message when export logging is disabled.
 */
// @terra-test-source canvas.ignore-log
function ignoreCanvasLog(): void {}

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Removes credentials, query parameters, and fragments before a source URL is recorded.
 *
 * @param value - Canvas URL to sanitize before storing or displaying.
 *
 * @return The URL without credentials, query parameters, or fragment data.
 */
// @terra-test-source canvas.safe-url
export function safeCanvasUrl(value: string): string {
	try {
		return safeSourceUrl(value);
	} catch {
		try {
			const url = new URL(value);
			url.username = '';
			url.password = '';
			url.search = '';
			url.hash = '';
			return url.href;
		} catch {
			return String(value)
				.replace(/^([a-z][a-z\d+.-]*:\/\/)[^/?#\s]*@/iu, '$1[redacted]@')
				.replace(/([?#]).*$/, '');
		}
	}
}

/**
 * Converts a course file URL into its stable Canvas file URL.
 *
 * @param value - Canvas course file URL or a URL containing its file route.
 *
 * @return Canonical `/courses/{course}/files/{file}` URL, when recognized.
 */
// @terra-test-source canvas.file-url
export function canvasFileUrl(value: string): string | undefined {
	try {
		const url = new URL(value);
		const match = url.pathname.match(/^\/courses\/(\d+)\/files\/(\d+)(?:\/|$)/);
		return match ? `${url.origin}/courses/${match[1]}/files/${match[2]}` : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Returns Canvas's authenticated file-download endpoint for a course file URL.
 *
 * @param value - Canvas file URL to convert to its authenticated endpoint.
 *
 * @return Download endpoint URL, or `undefined` when no Canvas file route exists.
 */
// @terra-test-source canvas.download-url
export function canvasFileDownloadUrl(value: string): string | undefined {
	const base = canvasFileUrl(value);
	return base ? `${base}/download?download_frd=1` : undefined;
}

/**
 * Produces the stable identity used to match Canvas source routes across imports.
 *
 * @param value - Canvas URL whose stable course, page, or file identity is needed.
 *
 * @return Lower-cased origin and normalized route, retaining a normalized fragment.
 */
// @terra-test-source canvas.source-key
export function canvasSourceKey(value: string): string {
	const url = new URL(value);
	const rawFragment = url.hash.replace(/^#/, '');
	let fragment: string;
	try {
		fragment = decodeURIComponent(rawFragment);
	} catch {
		fragment = rawFragment;
	}
	fragment = fragment.trim().toLowerCase();
	const segments = url.pathname.split('/');
	while (segments.length > 1 && segments.at(-1) === '') segments.pop();
	return `${url.origin.toLowerCase()}${segments.join('/') || '/'}${fragment ? `#${fragment}` : ''}`;
}

/**
 * Detects a Canvas HTML preview that was returned in place of attachment bytes.
 *
 * @param body - Bytes returned by a Canvas attachment request.
 * @param contentType - Response content type supplied by the server.
 *
 * @return `true` when the response resembles a Canvas HTML preview, not a file.
 */
// @terra-test-source canvas.preview-body
export function isCanvasPreviewBody(body: Buffer, contentType: string): boolean {
	if (!/html/i.test(contentType)) return false;
	const head = body.subarray(0, 200_000).toString('utf8');
	return /<html\b/i.test(head) && /ic-Layout|data-attachment_name|id=["']application["']/i.test(head);
}

/**
 * Returns a canonical course URL when the supplied URL is scoped to one Canvas course.
 *
 * @param value - URL that may be scoped to a Canvas course.
 *
 * @return Canonical `/courses/{course}` URL, or `undefined` for another route.
 */
// @terra-test-source canvas.course-url
export function canvasCourseUrl(value: string): string | undefined {
	try {
		const url = new URL(value);
		const match = url.pathname.match(/^\/courses\/(\d+)(?:\/|$)/);
		return match ? `${url.origin}/courses/${match[1]}` : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Removes credential and query data from URLs embedded in progress and error messages.
 *
 * @param value - Message text that may contain Canvas URLs.
 *
 * @return Message text with each detected URL sanitized.
 */
// @terra-test-source canvas.sanitize-message
function sMsg(value: unknown): string {
	return String(value).replace(/https?:\/\/[^\s"'<>]+/g, safeCanvasUrl);
}

/**
 * Produces a stable filesystem component from a course, group, or resource title.
 *
 * @param value - Canvas display name.
 *
 * @return Lowercase ASCII name with a safe fallback.
 */
// @terra-test-source canvas.safe-name
function sName(value: string): string {
	return (
		value
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.replace(/[^a-z0-9]+/gi, '-')
			.replace(/^-+|-+$/g, '')
			.toLowerCase()
			.slice(0, 120)
			.replace(/-+$/g, '') || 'resource'
	);
}

/**
 * Produces a Canvas source slug without repeating the platform name in the local artifact.
 *
 * @param value - Canvas module item title.
 *
 * @return Readable source slug with no leading `canvas-` label.
 */
// @terra-test-source canvas.source-name
function sourceName(value: string): string {
	return sName(value).replace(CANVAS_REGEX, '') || 'resource';
}

/**
 * Produces a safe Canvas download filename while preserving a short extension.
 *
 * @param value - Suggested filename from Canvas or an item title.
 *
 * @return Basename with unsupported characters removed and a safe fallback.
 */
// @terra-test-source canvas.filename
export function sanitizeCanvasFileName(value: string): string {
	const norm = path.basename(value.replaceAll('\\', '/'));
	const ext = path.extname(norm).toLowerCase();
	const sExt = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '';
	// hygiene-ignore single-use -- Keep filename normalization evaluated before the fallback and extension composition.
	const name = sName(sExt ? norm.slice(0, -sExt.length) : norm).replace(CANVAS_REGEX, '');
	return `${name || 'resource'}${sExt}`;
}

/**
 * Removes Canvas navigation labels and duplicate page headings from captured body text.
 *
 * @param value - Text extracted from a Canvas page's content region.
 * @param title - Visible title already stored in the capture provenance header.
 *
 * @return Body text without page chrome.
 */
// @terra-test-source canvas.page-text
export function sanitizeCanvasPageText(value: string, title: string): string {
	const lines = value
		.replaceAll('\u00a0', ' ')
		.split(/\r?\n/u)
		.filter(/* @terra-test-source canvas.page-text.filter */ line => !/^\s*(?:skip to content|previous|next)\s*$/iu.test(line));
	while (lines.length && !lines[0].trim()) lines.shift();
	if (lines[0]?.trim().toLocaleLowerCase() === title.trim().toLocaleLowerCase()) lines.shift();
	return lines
		.join('\n')
		.replace(/[ \t]+\n/gu, '\n')
		.replace(/\n{3,}/gu, '\n\n')
		.trim();
}

/**
 * Corrects a Canvas download's extension using its response content type.
 *
 * @param fileName - Filename from the Canvas response or resource title.
 * @param contentType - HTTP `Content-Type` response header.
 *
 * @return Filename with a content-type extension when one can be inferred.
 */
// @terra-test-source canvas.infer-filename
export function inferCanvasFileName(fileName: string, contentType: string): string {
	const mime = contentType.toLowerCase().split(';')[0].trim();
	const inferred = (
		{
			'application/pdf': '.pdf',
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
			'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
			'image/gif': '.gif',
			'image/jpeg': '.jpg',
			'image/png': '.png',
			'image/webp': '.webp',
		} as Record<string, string>
	)[mime];
	const ext = path.extname(fileName).toLowerCase();
	if (inferred) return ext === inferred ? fileName : ext ? `${fileName.slice(0, -ext.length)}${inferred}` : `${fileName}${inferred}`;
	if (ext && (TEXT_EXTS.has(ext) || /^\.(?:gif|jpeg|jpg|png|webp)$/i.test(ext) || ['.pdf', '.docx', '.pptx'].includes(ext))) return fileName;
	const textExt = ({ 'application/json': '.json', 'application/x-ndjson': '.json' } as Record<string, string>)[mime] || (mime.startsWith('text/') ? '.txt' : '');
	if (textExt && ext) return `${fileName.slice(0, -ext.length)}${textExt}`;
	if (textExt) return `${fileName}${textExt}`;
	if (ext && !TEXT_EXTS.has(ext) && /^(?:text\/|application\/(?:json|x-ndjson))/.test(mime)) return `${fileName.slice(0, -ext.length)}.txt`;
	return fileName;
}

/**
 * Reads a filename from an HTTP `Content-Disposition` header.
 *
 * @param header - Response header with a `filename` or RFC 5987 `filename*` value.
 *
 * @return Decoded filename when one is present.
 */
// @terra-test-source canvas.response-filename
export function canvasResponseFileName(header?: string): string | undefined {
	if (!header) return undefined;
	const encoded = header
		.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i)?.[1]
		?.trim()
		.replace(/^"|"$/g, '');
	if (encoded) {
		try {
			return decodeURIComponent(encoded);
		} catch {
			return encoded;
		}
	}
	return header.match(/filename\s*=\s*"?([^";]+)/i)?.[1]?.trim();
}

/**
 * Fetches a Canvas file through its authenticated download endpoint.
 *
 * @param request - Authenticated Playwright API request context.
 * @param value - Canvas file URL or its download URL.
 *
 * @return HTTP response after resolving Canvas's intermediate download route.
 */
// @terra-test-source canvas.download
export async function downloadCanvasFile(request: APIRequestContext, value: string): Promise<APIResponse> {
	let response = await request.get(canvasFileDownloadUrl(value) || value, { timeout: 60_000 });
	const resolvedDownload = canvasFileDownloadUrl(response.url());
	if (resolvedDownload && resolvedDownload !== response.url()) {
		await response.dispose();
		response = await request.get(resolvedDownload, { timeout: 60_000 });
	}
	return response;
}

/**
 * Discovers courses exposed by the current dashboard or course list.
 *
 * @param page - Authenticated Playwright page positioned on a Canvas page.
 * @param initialUrl - Original Canvas URL used to scope dashboard discovery.
 * @param options - Optional course-title and dashboard-scope controls.
 *
 * @return Unique courses, filtered to semester-like titles unless all are requested.
 */
// @terra-test-source canvas.discover-courses
export async function discoverCanvasCourses(page: Page, initialUrl: string, options: { includeAllCourses?: boolean; dashboardScope?: boolean } = {}): Promise<CanvasCourse[]> {
	await page.waitForLoadState('networkidle').catch(ignoreCanvasWaitFailure);
	await page.locator('.ic-DashboardCard__link, .ic-DashboardCard a[href], a[href*="/courses/"]').first().waitFor({ state: 'attached', timeout: 15_000 }).catch(ignoreCanvasWaitFailure);
	/**
	 * Reads course links matching one selector from the current page.
	 *
	 * @param selector - CSS selector for dashboard or course links.
	 *
	 * @return Canonical course records extracted from those links.
	 */
	// @terra-test-source canvas.discover-courses.collect
	async function collectCourses(selector: string): Promise<CanvasCourse[]> {
		// Extracts canonical course links from Canvas elements in a browser page.
		return page.locator(selector).evaluateAll(
			/* @terra-test-source canvas.discover-courses.dom-reader */ function (nodes: Element[]): CanvasCourse[] {
				const courses: CanvasCourse[] = [];
				for (const node of nodes) {
					const link = node as HTMLAnchorElement;
					const url = new URL(link.href);
					const match = url.pathname.match(/^\/courses\/(\d+)\/?$/);
					if (!match) continue;
					courses.push({
						title:
							link.querySelector('[data-testid="dashboard-card-title"]')?.getAttribute('title')?.trim() ||
							link.getAttribute('title')?.trim() ||
							link.textContent?.trim() ||
							link.getAttribute('aria-label')?.trim() ||
							`Course ${match[1]}`,
						url: `${url.origin}/courses/${match[1]}`,
					});
				}
				return courses;
			},
		);
	}
	const dashboardCourses = await collectCourses('.ic-DashboardCard__link[href]');
	let found = dashboardCourses.length ? dashboardCourses : await collectCourses('a[href]');
	if (!found.length && options.dashboardScope) return [];
	if (!found.length && !/^\/courses(?:\/|$)/.test(new URL(page.url()).pathname)) {
		await page.goto(new URL('/courses', initialUrl).href, { waitUntil: 'domcontentloaded' });
		await page.waitForLoadState('networkidle').catch(ignoreCanvasWaitFailure);
		found = await collectCourses('a[href]');
	}
	const uniqueCourses = new Map<string, CanvasCourse>();
	for (const course of found) uniqueCourses.set(course.url, course);
	if (options.includeAllCourses) return [...uniqueCourses.values()];
	const semesterCourses: CanvasCourse[] = [];
	for (const course of uniqueCourses.values()) {
		if (/\b(?:(?:autumn|spring|summer|winter)\s+\d{4}|\d{4}\s+(?:autumn|spring|summer|winter)|(?:semester|term)\s+\d{1,2}\s+\d{4}|\d{4}\s+(?:semester|term)\s+\d{1,2})\b/i.test(course.title))
			semesterCourses.push(course);
	}
	return semesterCourses;
}

/**
 * Reads and classifies the module groups currently visible on a Canvas course page.
 *
 * @param page - Authenticated page containing a Canvas course module list.
 * @param matches - Optional case-insensitive title fragments for module filtering.
 *
 * @return Module groups with resources classified as files, pages, or links.
 */
// @terra-test-source canvas.module-groups
export async function getCanvasModuleGroups(page: Page, matches: string[] = []): Promise<CanvasGroup[]> {
	await page.locator('#context_modules').waitFor({ state: 'visible', timeout: 10_000 }).catch(ignoreCanvasWaitFailure);
	// Extracts raw module headings and linked resources from Canvas DOM nodes.
	const found = await page.locator('#context_modules .context_module').evaluateAll(
		/* @terra-test-source canvas.module-groups.dom-reader */ function (nodes: Element[]): RawCanvasGroup[] {
			const groups: RawCanvasGroup[] = [];
			for (const node of nodes) {
				const group: RawCanvasGroup = { title: node.querySelector('.name')?.textContent?.trim() || node.querySelector('h2')?.textContent?.trim() || '', items: [] };
				for (const link of node.querySelectorAll<HTMLAnchorElement>('.ig-row a[href], .context_module_item a[href]')) {
					group.items.push({ title: link.textContent?.trim() || 'Untitled resource', url: link.href, label: link.closest('.ig-row, .context_module_item')?.textContent || '' });
				}
				for (const row of node.querySelectorAll<HTMLElement>('.ig-row, .context_module_item')) {
					if (!row.querySelector || row.querySelector('a[href]')) continue;
					const title = row.querySelector('.item_name, .ig-title, .title')?.textContent?.trim() || row.textContent?.trim() || '';
					if (title && (/lock|unpublish|unavailable|not available/i.test(row.textContent || '') || row.querySelector('[aria-label*="Lock"], .icon-lock, .unpublished')))
						group.items.push({
							title,
							url: `${new URL(location.pathname, location.origin).href}#locked-${row.getAttribute('data-item-id') || row.id || `${group.title}-${title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
							label: row.textContent || '',
							restricted: true,
						});
				}
				groups.push(group);
			}
			return groups;
		},
	);
	const groups: CanvasGroup[] = [];
	for (const group of found) {
		if (matches.length) {
			let selected = false;
			for (const match of matches) {
				if (group.title.toLowerCase().includes(match.toLowerCase())) selected = true;
			}
			if (!selected) continue;
		}
		const items: CanvasItem[] = [];
		for (const item of group.items) {
			let type: CanvasItem['type'] = 'link';
			if (item.restricted) type = 'restricted';
			else if (/attachment|file/i.test(item.label)) type = 'file';
			else if (/page/i.test(item.label) || /\/courses\/\d+\/pages\//.test(item.url)) type = 'page';
			else if (/\/files\/|download(?:\?|$)/.test(item.url)) type = 'file';
			items.push({ title: item.title, url: item.url, type });
		}
		groups.push({ title: group.title, items });
	}
	return groups;
}

/**
 * Reads a Canvas page item and returns its text and linked Canvas files.
 *
 * @param page - Authenticated Playwright page to navigate.
 * @param item - Canvas page item discovered from a module group.
 *
 * @return Page text and file links found in its body.
 */
// @terra-test-source canvas.read-page
export async function readCanvasPage(page: Page, item: CanvasItem): Promise<{ text: string; files: CanvasItem[] }> {
	await page.goto(item.url, { waitUntil: 'domcontentloaded' });
	// Checks whether the current URL has left Canvas's transient module-item route.
	await page
		.waitForURL(
			/* @terra-test-source canvas.read-page.route-check */ function (url: URL): boolean {
				return !url.pathname.includes('/modules/items/');
			},
			{ timeout: 30_000 },
		)
		.catch(ignoreCanvasWaitFailure);
	await page.waitForLoadState('networkidle').catch(ignoreCanvasWaitFailure);
	// Detects readable Canvas body content while a page is loading.
	await page
		.waitForFunction(
			/* @terra-test-source canvas.read-page.body-check */ function (): boolean {
				for (const selector of ['#content', '#wiki_page_show .show-content', '.show-content', 'main']) {
					for (const el of document.querySelectorAll(selector)) {
						if (el.textContent?.trim()) return true;
					}
				}
				return false;
			},
			null,
			{ timeout: 30_000 },
		)
		.catch(ignoreCanvasWaitFailure);
	// Reads the most complete Canvas page body after removing navigation and application chrome.
	const captured = await page.evaluate(
		/* @terra-test-source canvas.read-page.capture */ function (): { text: string; links: RawCanvasLink[] } {
			const selectors = ['#wiki_page_show .user_content', '.show-content .user_content', '#wiki_page_show .show-content', '.show-content', 'main', '#content'];
			const chrome = [
				'nav',
				'aside',
				'header',
				'footer',
				'[role="navigation"]',
				'[aria-label="Breadcrumb"]',
				'#left-side',
				'#right-side',
				'#breadcrumbs',
				'.ic-app-header',
				'.ic-app-nav-toggle-and-crumbs',
				'.module-sequence-footer',
				'.course-menu',
				'.page-action-list',
			];
			let best = { text: '', links: [] as RawCanvasLink[] };
			const seen = new Set<HTMLElement>();
			for (const selector of selectors) {
				for (const element of document.querySelectorAll<HTMLElement>(selector)) {
					if (seen.has(element) || element.getBoundingClientRect().height <= 0) continue;
					seen.add(element);
					const clone = element.cloneNode(true) as HTMLElement;
					for (const node of clone.querySelectorAll(chrome.join(','))) node.remove();
					const text = clone.innerText?.trim() || clone.textContent?.trim() || '';
					if (text.length <= best.text.length) continue;
					best = {
						text,
						links: Array.from(
							clone.querySelectorAll<HTMLAnchorElement>('a[href]'),
							/* @terra-test-source canvas.read-page.link-map */ link => ({ title: link.innerText.trim() || link.textContent?.trim() || '', url: link.href }),
						),
					};
				}
			}
			return best;
		},
	);
	const bodyText = sanitizeCanvasPageText(captured.text, item.title);
	if (!bodyText) throw new Error(`Canvas page returned no readable content after redirect to ${safeCanvasUrl(page.url())}.`);
	const seen = new Set<string>();
	const files: CanvasItem[] = [];
	for (const link of captured.links) {
		const fileUrl = canvasFileUrl(link.url);
		if (!fileUrl || seen.has(fileUrl)) continue;
		seen.add(fileUrl);
		files.push({ title: link.title || 'Untitled file', url: link.url, type: 'file' });
	}
	return { text: `${item.title}\n${safeCanvasUrl(item.url)}\n\n${bodyText}`, files };
}

/**
 * Detect Canvas pages that expose only their heading and module navigation.
 *
 * @param text - Captured page text, including its provenance header.
 * @param title - Module item's visible title.
 *
 * @return Whether the page contains source material beyond its shell.
 */
// @terra-test-source canvas.page-content
export function hasCanvasPageContent(text: string, title: string): boolean {
	return text
		.split('\n\n')
		.slice(1)
		.join('\n\n')
		.split('\n')
		.map(/* @terra-test-source canvas.page-content.trim-map */ line => line.trim())
		.some(/* @terra-test-source canvas.page-content.has-material */ line => line && line !== title && line !== 'Previous' && line !== 'Next');
}

/**
 * Scrapes one authenticated Canvas module group and writes its source files locally.
 *
 * @param options - Authenticated Canvas resources, module group, output path, and logger.
 *
 * @return Local text and attachment records, source links, and any item errors.
 */
// @terra-test-source canvas.scrape-group
export async function scrapeCanvasGroup(options: {
	page: Page;
	request: APIRequestContext;
	course: CanvasCourse;
	group: CanvasGroup;
	output: string;
	log?: (message: string, failure?: boolean) => void;
}): Promise<ExportedGroup> {
	const { page, request, course, group } = options;
	const log = options.log || ignoreCanvasLog;
	const folder = path.join(path.resolve(options.output), sName(course.title), sName(group.title));
	await mkdir(folder, { recursive: true });
	log(`staging ${course.title} / ${group.title} (${group.items.length} module items)`);
	const record: ExportedGroup = { course: { title: course.title, url: safeCanvasUrl(course.url) }, title: group.title, files: [], textPath: '', links: [], text: '', errors: [], items: [] };
	const items = [...group.items];
	const downloaded = new Set<string>();
	const seen = new Set<string>();
	for (let index = 0; index < items.length; index++) {
		const item = items[index];
		const identity = canvasFileUrl(item.url) || safeCanvasUrl(item.url);
		const srcId = canvasSourceKey(identity);
		const entry: CollectedItem = {
			sourceId: srcId,
			title: item.title,
			section: group.title,
			safeUrl: safeCanvasUrl(identity),
			type: item.type,
			status: 'inaccessible',
			localPath: null,
			reason: 'Capture did not complete.',
			...(item.parentSourceId ? { parentSourceId: item.parentSourceId } : {}),
		};
		record.items.push(entry);
		if (seen.has(srcId)) {
			entry.status = 'duplicate';
			entry.reason = 'Source already listed in this module.';
			continue;
		}
		seen.add(srcId);
		try {
			if (item.type === 'page') {
				log(`reading page ${item.title}`);
				const content = await readCanvasPage(page, item);
				if (!hasCanvasPageContent(content.text, item.title) && content.files.length === 0) {
					entry.status = 'linked';
					entry.reason = 'Canvas page exposes only its heading and module navigation; source content is unavailable.';
					record.links.push(entry.safeUrl);
					continue;
				}
				record.text += `${record.text ? '\n\n---\n\n' : ''}${content.text}`;
				const pagePath = path.join(folder, `${sName(group.title)}-${index}-${sourceName(item.title)}.txt`);
				await writeFile(pagePath, content.text);
				entry.localPath = pagePath;
				entry.status = 'captured';
				entry.reason = null;
				items.push(...content.files.map(/* @terra-test-source canvas.scrape-group.page-attachments */ file => ({ ...file, parentSourceId: srcId })));
			} else if (item.type === 'file') {
				const src = canvasFileUrl(item.url);
				// hygiene-ignore single-use -- Parse the URL once before branching so malformed URLs retain the same failure point.
				const isModuleItem = /^\/courses\/\d+\/modules\/items\/\d+\/?$/.test(new URL(item.url).pathname);
				if (!src && isModuleItem) {
					// Canvas module file rows may route to a content page that hosts the actual downloads.
					log(`resolving Canvas file page ${item.title}`);
					const content = await readCanvasPage(page, item);
					record.text += `${record.text ? '\n\n---\n\n' : ''}${content.text}`;
					const pagePath = path.join(folder, `${sName(group.title)}-${index}-${sourceName(item.title)}.txt`);
					await writeFile(pagePath, content.text);
					entry.localPath = pagePath;
					entry.status = 'captured';
					entry.reason = null;
					items.push(...content.files.map(/* @terra-test-source canvas.scrape-group.module-attachments */ file => ({ ...file, parentSourceId: srcId })));
					continue;
				}
				if (downloaded.has(identity)) {
					entry.status = 'duplicate';
					entry.reason = 'File already downloaded in this module.';
					continue;
				}
				downloaded.add(identity);
				log(`downloading ${item.title}`);
				const response = await downloadCanvasFile(request, item.url);
				try {
					if (!response.ok()) throw new Error(`download returned HTTP ${response.status()}`);
					const headers = response.headers();
					const fileName = canvasResponseFileName(headers['content-disposition']) || item.title;
					const filePath = path.join(
						folder,
						`${sName((src || canvasFileUrl(response.url()))?.split('/').at(-1) || fileName)}-${sanitizeCanvasFileName(inferCanvasFileName(fileName, headers['content-type'] || ''))}`,
					);
					const body = await response.body();
					if (isCanvasPreviewBody(body, headers['content-type'] || '')) throw new Error('Canvas returned an HTML preview instead of the file download.');
					await writeFile(filePath, body);
					record.files.push({ path: filePath, name: fileName, sourceUrl: src ? safeCanvasUrl(src) : undefined });
					entry.localPath = filePath;
					entry.status = 'captured';
					entry.reason = null;
				} finally {
					await response.dispose();
				}
			} else if (item.type === 'restricted') {
				entry.status = 'restricted';
				entry.reason = 'Canvas did not expose an accessible source link.';
			} else {
				record.links.push(safeCanvasUrl(item.url));
				entry.status = 'linked';
				entry.reason = null;
			}
		} catch (err) {
			const message = `${item.title}: ${sMsg(err instanceof Error ? err.message : err)}`;
			entry.reason = sMsg(err instanceof Error ? err.message : err);
			record.errors.push(message);
			log(message, true);
		}
	}
	const textPath = path.join(folder, `${sName(group.title)}.txt`);
	await writeFile(textPath, record.text);
	record.textPath = textPath;
	record.files.unshift({ path: textPath, name: path.basename(textPath) });
	const coverageErrs = await checkCollection(record.items);
	if (coverageErrs.length) record.errors.push(...coverageErrs);
	return record;
}

/**
 * Scrapes all selected module groups from one authenticated Canvas course.
 *
 * @param options - Authenticated page, request context, course, output, and filters.
 *
 * @return Captured module groups for the course.
 */
// @terra-test-source canvas.scrape-course
export async function scrapeCanvasCourse(options: ScrapeCanvasCourseOptions): Promise<ExportedGroup[]> {
	const { page, request, course } = options;
	const log = options.log || ignoreCanvasLog;
	await page.goto(`${canvasCourseUrl(course.url) || safeCanvasUrl(course.url)}/modules`, { waitUntil: 'domcontentloaded' });
	const selected = await getCanvasModuleGroups(page, options.groupMatches || []);
	if (!selected.length) {
		log(`no matching module groups found for ${course.title}; skipping`);
		return [];
	}
	log(`discovered ${selected.length} module groups in ${course.title}`);
	const exported: ExportedGroup[] = [];
	for (const group of selected) exported.push(await scrapeCanvasGroup({ page, request, course, group, output: path.resolve(options.output), log }));
	return exported;
}

/**
 * Validates and sanitizes the Canvas origin URL used by an export.
 *
 * @param value - User-supplied Canvas URL.
 *
 * @return HTTP or HTTPS URL without credentials, query parameters, or fragment data.
 */
// @terra-test-source canvas.normalize-url
export function normalizeCanvasUrl(value: string): string {
	const url = new URL(value);
	if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Canvas URL must use HTTP or HTTPS.');
	url.username = '';
	url.password = '';
	url.search = '';
	url.hash = '';
	return url.href;
}

/**
 * Checks whether the current page exposes Canvas course or module content.
 *
 * @param page - Playwright page opened at the configured Canvas URL.
 *
 * @return `true` when the page is authenticated and has usable course content.
 */
// @terra-test-source canvas.ready
export async function isCanvasReady(page: Page): Promise<boolean> {
	if (/\/(?:login|saml|auth)(?:\/|$)/i.test(new URL(page.url()).pathname)) return false;
	if (await page.locator('#context_modules').isVisible({ timeout: 1_000 }).catch(ignoreCanvasVisibilityFailure)) return true;
	if (
		await page.locator('.ic-DashboardCard__link[href], .ic-DashboardCard a[href], a[href="/courses"], a[href^="/courses?"]').first().isVisible({ timeout: 1_000 }).catch(ignoreCanvasVisibilityFailure)
	)
		return true;
	const course = canvasCourseUrl(page.url());
	if (!course) return false;
	await page.goto(`${course}/modules`, { waitUntil: 'domcontentloaded' }).catch(ignoreCanvasWaitFailure);
	return page.locator('#context_modules').isVisible({ timeout: 5_000 }).catch(ignoreCanvasVisibilityFailure);
}

/**
 * Runs a complete local export using a visible or headless authenticated browser context.
 *
 * @param options - Canvas source URL, browser mode, course filters, output, and logger.
 *
 * @return Written export directory, manifest data, and sanitized log messages.
 */
// @terra-test-source canvas.scrape
export async function scrapeCanvas(options: CanvasScrapeOptions): Promise<CanvasScrapeResult> {
	const src = normalizeCanvasUrl(options.canvasUrl);
	const output = path.resolve(options.output || path.join(os.homedir(), 'Downloads', 'canvas-export'));
	const headed = options.headed || false;
	const logs: string[] = [];
	/**
	 * Records one sanitized progress or error message for this export.
	 *
	 * @param msg - Progress or error text before URL sanitization.
	 * @param failure - Whether this message represents an export failure.
	 */
	// @terra-test-source canvas.scrape.log
	function log(msg: string, failure = false): void {
		const line = '[canvas-export] ' + sMsg(msg);
		logs.push(line);
		// Writes a message through the default export logger.
		(
			options.log ||
			/* @terra-test-source canvas.scrape.default-log */ function (msg: string, failure = false): void {
				if (failure) console.error(msg);
				else console.log(msg);
			}
		)(line, failure);
	}
	let session: Awaited<ReturnType<typeof authenticateWorkflow<Page>>> | undefined;
	try {
		log('starting download export from ' + safeCanvasUrl(src));
		session = await authenticateWorkflow<Page>({
			sessionName: 'canvas',
			storageStatePath: path.resolve(options.storageStatePath || resolveWorkflowStorageStatePath('canvas')),
			headed,
			interactive: options.interactive ?? headed,
			timeoutMs: 15 * 60_000,
			createSession: options.createSession,
			/* @terra-test-source canvas.scrape.open-page */ open: async (context: import('playwright').BrowserContext): Promise<Page> => {
				const page = await context.newPage();
				await page.goto(src, { waitUntil: 'domcontentloaded' });
				const directCourse = canvasCourseUrl(src);
				if (directCourse) await page.goto(directCourse + '/modules', { waitUntil: 'domcontentloaded' });
				return page;
			},
			isReady: isCanvasReady,
			/* @terra-test-source canvas.scrape.interactive-start */ onInteractiveStart: () => log('complete Canvas sign-in in the opened browser; session state is stored outside this repository'),
			authenticationRequiredMessage: 'Canvas sign-in is required. Rerun with --headed to sign in through a visible browser.',
		});
		const page = session.value;
		const direct = canvasCourseUrl(src);
		const courses = direct
			? [{ title: 'Course ' + direct.split('/').at(-1), url: direct }]
			: await discoverCanvasCourses(page, src, {
					includeAllCourses: options.includeAllCourses,
					dashboardScope: new URL(src).pathname === '/' || /\/dashboard\/?$/.test(new URL(src).pathname),
				});
		if (!courses.length) throw new Error('No matching Canvas courses were found at ' + safeCanvasUrl(src) + '.');
		log('discovered ' + courses.length + ' Canvas courses');
		const manifest: CanvasExportManifest = { source: safeCanvasUrl(src), mode: 'download', courses: [], groups: [] };
		for (const course of courses) {
			const groups = await scrapeCanvasCourse({ page, request: session.context.request, course, output, groupMatches: options.groupMatches, log });
			const groupTitles: string[] = [];
			for (const group of groups) groupTitles.push(group.title);
			manifest.courses.push({ title: course.title, url: safeCanvasUrl(course.url), groups: groupTitles });
			manifest.groups.push(...groups);
		}
		const seenSrcs = new Set<string>();
		for (const group of manifest.groups)
			for (const item of group.items) {
				if (seenSrcs.has(item.sourceId)) {
					item.status = 'duplicate';
					item.reason = 'Source already listed in another module.';
				} else seenSrcs.add(item.sourceId);
			}
		await mkdir(output, { recursive: true });
		await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
		log('download export complete: ' + manifest.groups.length + ' module groups written to ' + output);
		await writeFile(path.join(output, 'canvas-export.log'), logs.join('\n') + '\n');
		return { output, manifest, logs };
	} catch (err) {
		const msg = sMsg(err instanceof Error ? err.message : err);
		log(msg, true);
		await mkdir(output, { recursive: true }).catch(ignoreCanvasWaitFailure);
		await writeFile(path.join(output, 'canvas-export.log'), logs.join('\n') + '\n').catch(ignoreCanvasWaitFailure);
		throw new Error(msg, { cause: err });
	} finally {
		await session?.close();
	}
}
