# Test follow-up

This is a short list of verified coverage work, not a generated source-function count. The test manifest and owning suites are listed in [README.md](README.md).

- [x] Add focused assertions for Canvas URL/file helpers, course and module selection, page reads, downloads, exports, and URL-secret sanitization in `tests/canvas.test.mjs`. This is behavior coverage, not exhaustive branch coverage.
- [x] Check that `checkCollection` rejects nonexistent captured files while allowing a repeated source ID when the later row is explicitly marked `duplicate`.
- [x] Assert `checkCollection` reports missing identity labels, invalid provenance URLs, and captured rows without a local path.
- [x] Validate imported collection status strings at runtime; TypeScript unions do not validate parsed JSON or JavaScript callers.
- [x] Audit both `collection.ts` exports and test HTTP/HTTPS provenance, malformed URLs, every status value, missing-reason rules, duplicate IDs, and captured-file boundaries.
- [x] Run the actual Quality wrapper in scope-inspection mode from repository and nested-package roots; assert resolved scope, config, and forwarded arguments without running the expensive checks.
- [x] Exercise the Quality wrapper's actual injected dispatch from repository, `config/`, and nested-package roots; assert transformed config, `--fix` defaults, warning/safe-fix handling, outside-root rejection, and temporary-config cleanup.
- [x] Add Canvas URL/filename boundaries and failures for empty page reads, redirected downloads, failed downloads, and response disposal.
- [x] Verify `safeCanvasUrl` redacts credentials as well as query and fragment data when malformed URL syntax forces its fallback path.
- [x] Keep malformed percent-encoded Canvas fragments usable as stable source keys; a URL parser accepts them even though `decodeURIComponent` throws.
- [x] Verify a successful Canvas HTTP response containing an HTML preview is rejected as a file, recorded as inaccessible, and disposed.
- [x] Verify duplicate transcript mapping basenames do not attach either mapping's provenance to unrelated source files.
- [x] Test `canvas-export` option forms (`--name=value` and `--name value`), group aliases, boolean switches, and pre-browser validation.
- [x] Test `syllabus-fetch` option forms, positive timeout validation, and case normalization without contacting a curriculum site.
- [x] Exercise syllabus timeout parsing at empty, negative, zero, fractional, nonnumeric, unsafe, minimum valid, and maximum safe-integer boundaries.
- [x] Audit `cli/options.ts` as one module: assert the full default objects, separated and inline values, parser aliases, switch interactions, and timeout boundaries through its pure parsers.
- [x] Verify an authenticated syllabus page that does not start a Word download returns a useful error and closes its browser session exactly once.
- [x] Verify a downloaded syllabus whose filesystem save fails preserves the save error and still closes its browser session exactly once.
- [x] Exercise `normalizeSyllabusDocument` rejection of unsupported files and ZIPs that contain no eligible syllabus Word document.
- [x] Verify ZIP entry paths cannot escape the selected syllabus output directory during document extraction.
- [x] Verify `acquireWorkflowSlot` recovers a malformed lock record before writing the current process ID and releasing the slot.
- [x] Verify `acquireWorkflowSlot` reclaims a lock whose recorded process has exited before acquiring and releasing the slot.
- [x] Expand package-entry smoke tests to assert each intended function export for every declared package subpath.
- [x] Reconcile the checked public-function inventory against functions actually re-exported from `src/index.ts`, so a newly added root API function cannot silently escape the assertion-bearing test requirement.
- [x] Connect manifest results to the shared reporting package and replace per-suite-only XML output with the stable domain-grouped `tests/results/report.xlsx` and `report.pptx` contract; partial runs update only the selected test file's identities and preserve other domains.
- [x] Keep workbook worksheets keyed by product domain when the installed Reporting package groups by test file; retain the original test path in the detail row, and exclude nonvisual unit cases from screenshot decks.
- [x] Audit each callable export across the package entry point and declared subpaths against an owning behavior suite. `tests/package.test.mjs` verifies the runtime export surface and requires each root export to be called inside an assertion-bearing behavior case outside the export smoke test; retain manual review because static linkage cannot judge assertion quality or branch coverage.
- [x] Add direct browser lifecycle assertions for default storage-path sanitization, launch options and saved-state loading, idempotent resource cleanup, callback result/error preservation, and the fallback close path in `tests/browser.test.mjs`.
- [x] Assert Chromium cleanup when browser context creation rejects, including preservation of the original context error if browser close also rejects.
- [x] Verify an interactive-start callback failure closes both the initial and visible authentication sessions, preserves the callback error, and does not persist unauthenticated state.
- [x] Assert persistent Chromium cleanup when `launchPersistentContext` returns a context without a `Browser` handle.
- [x] Verify app-specific readiness-check rejections propagate unchanged, close the session, and do not get mistaken for a normal unauthenticated state that should be captured.
- [x] Verify authenticated-state serialization failures preserve the original error, close the successful browser session exactly once, and leave no state file.
- [x] Exercise interactive-auth timeout cleanup in `tests/browser.test.mjs`: force the deadline boundary deterministically, assert the session closes exactly once, and assert invalid state is never persisted. This complements readiness polling; neither fixture case proves a real provider sign-in.
- [x] Review changed Canvas and CLI contracts against their behavior assertions: URL/filename handling, response disposal, empty page errors, module-file attachment capture, CLI option aliases/forms, and pre-browser validation.
- [x] Verify report aggregation through executable TAP mapping, workbook/deck domain grouping, and partial-run retention assertions in `tests/reporting.test.mjs`.
- [x] Verify TAP skip/todo annotations become skipped rows, suite summaries are omitted, missing durations normalize to zero, and failed-case diagnostics survive; fix the skip classifier so `# SKIP` and `# TODO` are not misreported as passed.
- [x] Assert expected-meeting `wrong-week`, `unassigned-week`, and optional `missing` statuses through the transcript CLI; verify only required gaps appear in the manifest and CLI summary.
- [x] Verify explicit transcript week mappings override conflicting filename hints, while sources beyond the requested week range are excluded from week outputs and retained as manifest diagnostics.
- [x] Verify `canvas-transcripts --help` documents all public options and missing required paths exit before creating output.
- [x] Check the curriculum source table against all eight supported jurisdictions, validate HTTPS host URLs, and lock the NSW default selection in `tests/syllabus.test.mjs`.
- [x] Add source-to-test markers and a Standards-validator manifest for all four runtime declarations in `src/cli/options.ts`; keep it opt-in until the shared validator is released and CI can use it.
- [ ] After `@terra-symposium/testing` publishes the coverage API, wire the manifest-backed source-to-test validator into this repo's `pnpm test` and CI. The installed `0.3.3` exposes only test-plan APIs, so the current 123-row repository-wide source inventory is locally validated but not enforced by CI.
- [x] Extend the validator scope to both named functions and the owner-covered missing-file callback in `src/collection.ts`, linked to the collection behavior cases.
- [x] Add source-to-test rows for all seven function-like declarations in `src/workflows/parallel.ts`; assert worker-count invalid boundaries and link queue helpers and the release callback to their owner behavior cases.
- [x] Assert workflow slot acquisition supplies its fallback cancellation error when the abort signal has no usable reason.
- [x] Verify a slot waiter rejects promptly when cancellation occurs after it has encountered an occupied lock.
- [x] Inject a lock-owner write failure after exclusive creation; require descriptor closure and lock-file removal so later runs do not wait on a live PID with a partial lock.
- [x] Simulate `process.kill(pid, 0)` returning `EPERM`; assert the slot manager keeps the lock as owned and cancellation stops waiting without deleting it.
- [x] Simulate unsupported lock-directory `chmod`; assert acquisition, lock ownership, and release still work on platforms that cannot apply the requested permissions.
- [x] Reject zero, negative, fractional, unsafe, and non-finite workflow pool sizes before creating the lock directory.
- [x] Map all eleven function-like declarations in `src/workflows/syllabus.ts`; add filename sanitization and rejected-body assertions, and link each browser/download callback to the owner workflow case.
- [x] Map all 18 function-like declarations in `src/cli/transcripts.mjs`; link report, matching, normalization, and output behavior to assertion-bearing CLI cases, and reject malformed JSON and invalid meeting/mapping shapes.
- [x] Map all 16 function-like declarations in `src/workflows/browser.ts`; exercise missing state, persistent close errors, failure capture, and readiness polling, and classify each callback by its owner case.
- [x] Map all 42 function-like declarations in `src/canvas.ts`; execute serialized DOM/readiness callbacks, assert locked and linked-item handling, and cover fallback discovery and interactive export. Classify 14 callback rows with their behavior-owning cases.
- [x] Extract an injectable `runSyllabusCli` command entry point and assert the exact interactive sign-in notice and its ordering before the JSON result, without launching a browser or signing in.
- [x] Assert `runSyllabusCli` reports a rejected syllabus workflow through the error output and returns status `1` without printing a success result.
- [x] Audit the whole `src/cli/syllabus.ts` module: verify injected help skips workflow startup and non-`Error` rejections are rendered as text with failure status.
- [x] Extract an injectable `runCanvasExportCli` entry point and assert parsed options, JSON output, scrape failure handling, and exit status without launching a browser.
- [x] Audit the whole `src/cli/export.ts` module: link shipped help and missing-URL subprocess cases, then verify injected help short-circuits and non-`Error` scrape rejections become readable error text.
- [x] Cover the empty Canvas dashboard export path: redact credentials, query, and fragment data from the surfaced error and failure log, write only the export log, and close the authenticated session.
- [x] Treat transcript mapping URLs as untrusted metadata: retain only HTTP(S) URLs and remove credentials, query strings, and fragments before writing reports.
- [x] Separate invalid-jurisdiction page preparation into an assertion-linked case that verifies rejection happens before any navigation side effect.
- [x] Assert course discovery uses an anchor accessible label when dashboard title metadata and visible text are absent; this local DOM-reader fallback check does not prove Canvas markup in every account theme.

## Verification boundaries

- Browser, Canvas, curriculum, and download workflows use deterministic Playwright/API fixtures. Live Canvas session/course/module/file/download behavior is unverified. No live curriculum host has been checked for the eight configured jurisdictions, including the NSW picker and Word download controls; see the explicit gates in [README.md](README.md).
- Export presence and a passing case count do not establish exhaustive branch coverage. The test suites target material behavior, invalid inputs, and important cleanup/failure paths; do not treat syntax-based function inventories as coverage.
- The authored JavaScript/TypeScript AST inventory finds 123 runtime function-like declarations across 20 source files: 104 declarations in `src/`, 8 in `scripts/test-support/quality-runner.mjs`, and 11 in `scripts/test-support/record-suite.mjs`. All 123 rows classify as 68 behaviors, 16 owner-covered helpers, and 39 callbacks. This includes nested callbacks, so audit ownership before treating each declaration as a separate behavior. Local validator passes; repository-wide function coverage remains incomplete until the shared package exposes coverage validation to `pnpm test` and CI.

Keep generated evidence in `tests/results/`. Do not count types, callback parameters, or third-party Playwright methods as repository functions requiring direct tests.
