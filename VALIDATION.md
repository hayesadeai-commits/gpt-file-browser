# Validation

Documentation reviewed against the source on December 31, 2026. Earlier checks below describe the revisions and conditions on their respective dates.

## Audit and local verification on December 31, 2026

The audit covered the Rust coordinator, WebView callbacks, embedded service scripts, local interface, previews, exports, build script, notice generator and regression tests. An independent reviewer checked the proposed fixes and the implementation. The published 1.0.2 archive remains unchanged.

| Area | Finding and correction |
| --- | --- |
| Trash and restore | A stale node or full listing could override the stricter quick lookup. All three paths now check the ID and a recent Trash timestamp. An ambiguous rejection remains uncertain. Restore retries only its readback. Preflight rejects a change to a special artifact. |
| Listing completeness | Queries no longer inherit unknown browser filters. Library and Trash share a streaming 2 MiB limit, bounded read retries and field selection. A malformed Trash page fails before its rows are merged. Nullable names and parent fields now follow the same fallback rules as preflight. |
| Session and diagnostics | App-issued listing replies cannot supply session credentials. Session changes invalidate outstanding schema captures, clear their display and discard prior-account UI state. Exported diagnostics redact dynamic names and query values. Quota summaries contain only the fields used by the meter. |
| Queue and receipts | A failed final write blocks promotion. A synchronous start failure writes the abandoned state even when no callback will arrive. Compact receipts serialize the required fields directly. Running counts and a completed-ID index replace repeated searches through prior results. |
| Interface | Native eligibility controls selection. Reserved removals preserve visible ordering. Counts update incrementally, folder paths change with folder data, and collapsed details defer row creation. Thumbnail callbacks use a page index keyed by ID and revision. Diagnostic rows append without replacing earlier selections. |
| Packaging | Bare filenames in the Cargo allowlist matched four documents in a discarded release copy. Anchoring the patterns at the package root excludes those copies even when their names match current documentation. |

Local checks passed for 57 Rust tests, strict Clippy, Rust formatting, JavaScript syntax, the Node regression suite and the offline notice verification. The notice check compared 84 Cargo components and 55 notice and index files against the local cache, toolchain and preserved license digests. It made no upstream requests.

The path-remapped Windows x64 release built offline with the locked dependencies. The isolated startup check exited successfully and confirmed both the synthetic WebView2 response and the hidden browser's active state. The window stayed within the monitor's work area. The executable contained the updated UI and session markers and passed local path checks. The source package listing matched all 88 expected paths. The original 1.0.2 release ZIP still matched its saved SHA-256.

### Browser measurements

The [Chromium fixture](tests/ui.cjs) ran in local headless Chrome 159 with the production HTML, CSS and scripts, synthetic data and a mock IPC bridge. It checked table stability, source and destination counts, pending and completed details, select-all across pages, disabled rows, review of 5,000 files, Cancel focus, view switches and access to Stop and paging controls. The interface was visually checked at 980×680 in light mode and 1280×720 in dark mode.

In the initial 980×680 comparison, the median for 40 simulated verification updates fell from 2,363 ms in the pre-audit working copy to 6.4 ms after the UI changes. Both runs used the system dark theme, 10,000 synthetic files sorted by natural name, 100 reservations and 50 pending checks. The fixture takes five samples after a warm-up and explicitly calls the render function after each update. The collapsed details list went from 90 hidden result and pending rows to zero. Follow-up runs took 7.1–7.9 ms in light mode and 7.3–11.6 ms in dark mode. These measurements cover synchronous script and DOM work. They exclude painting, native IPC, receipt writes and network time. System load can affect the timings.

### Limits of this audit

There was no signed-in test or live cloud operation. The request marker, response limits, stricter Trash checks and current service compatibility still need validation with an authorized account. A Trash timestamp can be up to two minutes earlier than the request or two minutes ahead of the local clock. This accommodates clock differences and cannot establish which client made the change. A missing or out-of-window timestamp can leave an otherwise successful move unconfirmed. Refresh both lists before deciding whether to retry.

## Local verification on December 27, 2026

All 51 Rust tests, formatting, strict Clippy, JavaScript syntax checks, the Node regression suite and the path-remapped offline release build passed. The Windows startup smoke test passed with an isolated profile. No signed-in service checks or live file changes were performed. The inventory tests now check the header checkbox for partial and complete selections, hidden selections, blocked-only matches and a replaced result after a row removal.

In Node 24, 500 calls to `selectRange` took a median of 444 ms at commit `92c07bb` and 3.7 ms with the position index. Each run used a fresh 10,000-row array with string IDs, every 53rd row blocked, and alternating check states over the last 100 rows five times without Shift. The median covers seven runs after one warm-up and includes building the index. It excludes rendering, selection totals and network work.

All local Markdown file links resolved. The lockfile digest, Rust compiler version and 53 bundled notice files matched the manifest. The archived 1.0.2 ZIP matched its SHA-256 checksum and remains unchanged. The local source includes changes since that release.

## Local verification on December 26, 2026

All 51 Rust tests, strict Clippy, formatting, JavaScript syntax checks, the Node regression suite and the path-remapped offline release build passed. The Windows startup smoke test passed with a temporary LOCALAPPDATA directory. No signed-in service checks or live file changes were run. The existing 1.0.2 release archive remains unchanged.

Regression checks cover a failed final receipt blocking queue promotion, delayed and persistently missing restored files with a single restore request, and a mock shell running the complete inventory script. The shell checks conflicting listings, selection preservation, unknown review sizes and clearing both views and batch details on sign-in changes. The tests do not simulate a live account switch during a batch.

A Node 24 comparison against commit `92c07bb` used 10,000 synthetic names in shuffled numeric order, sorted by name with the full list already cached. Each run searched for `f`, `fi`, `fil`, `file`, `file 1`, `file 12`, then cleared the search. The median of seven runs after warm-up fell from 131 ms to 4 ms. Ordered IDs matched at every step. This measures filtering and collecting IDs, excluding rendering, initial sorting and network time.

The locked dependency digest, installed compiler version and all 53 bundled notice files matched the local manifest. The online notice generator was not rerun.

## Earlier checks through November 22, 2026

- 50 Rust unit tests passed.
- JavaScript regression groups passed: preflight comparisons, Trash verification and pagination, the listing fetch (bounded retry, backoff, slim rows), hover lifecycle/retry behavior, Shift-click ranges, queue visibility with whole-collection filtering/sorting/caching, size and file-kind formatting, and JPG content fallback.
- JavaScript syntax checks, `cargo fmt --check`, strict Clippy, and the release build (with path remapping) passed.
- Startup smoke testing passed on the release build. Comparing the checkout before and after startup found no newly created files there.
- The interface was reviewed in a Chromium preview that loads the production markup, stylesheet, and scripts with a mock native bridge and synthetic file data. States covered: empty, scanning, listed, selection, review dialogs for Trash and restore, running/finished/failed batches, Trash, the browser toolbar, and diagnostics, in light and dark themes at 1280x720 and at the 980x680 minimum window size.
- Privacy audit of everything Git holds: every version of every file in every commit, together with commit messages, authors, and dates, was searched for user and machine names, user-profile and absolute paths, email addresses, tokens, keys, cookies, signed URLs, account-style IDs, and IP addresses. The same content was compared with a private inventory export for real file IDs, names, sizes, and timestamps. None are present. Release executables built with the documented path remapping were searched for the user, machine, and checkout names; none were present.

Not verified against the live service in a recorded test:

- Larger-than-50 file pages and large-scale concurrent folder reads. Their fallback (step down to the node-listing service default with no size parameter) is covered by unit tests only. The scan-complete status line reports file count and elapsed seconds so the effect can be seen on a real Library.
- The name filter (`q`) combined with `trashed_only`. A November 22 read-only check confirmed that the ID filter (`allowlist_ids`) can find existing Trash entries. The complete Trash listing remains the fallback when a direct lookup is unavailable.
- Trash and restore with the current confirmation reads. Each file still gets exactly one mutation, in the same sequence.

These results describe the tested revision. Re-run checks after changes; they are not a guarantee about future service responses or later additions to the repository.

## Automated coverage

Rust unit tests cover:

- Complete pagination and folder traversal, duplicate handling, explicit page limits (including requests still in flight), and missing/repeated cursors.
- Overlapping folder requests: a scan completes only after every issued page is accepted, and stopping a scan makes outstanding replies inert.
- Page-size fallback: stepping down on refusals and unanswered requests, keeping a size once a scan completes with it, and restoring the fastest size when even the service default fails.
- Classifying listing replies (rejected sign-in, refusal, no answer) before they reach the inventory, and equivalence of slim and full listing rows.
- Rebuilding listing URLs without inherited search/type/size filters and rejecting unrelated hosts.
- Mutation eligibility, blocked-file isolation, four concurrent Trash sends and four independent verification slots, stopping without abandoning in-flight checks, out-of-order receipt tracking, sequential restore, FIFO batch promotion, duplicate reservations, and queue limits.
- Merging of Trash lookup hints, and assembly of the mutation script: each placeholder appears once, a hostile file name stays inside its JSON string, and no permanent or batch delete is requested.
- Account-change invalidation of pending Trash requests and cached rows.
- Diagnostic schema redaction, bounded structural output, and CSV formula protection.
- Validation of the browser-pane rectangle and of IDs placed into ChatGPT URLs.
- Assembly of the shell document: no unresolved placeholders, the content security policy, every native callback, and no remote resources.
- Icon dimensions, transparency, near-full-canvas opaque bounds, and the private runtime directory resolver.

The [Node regression harness](tests/preflight.cjs) executes production script text with mocked browser/service objects. It covers:

- Legacy null timestamps and changed identity, ownership, filename, size, folder, or content version.
- Missing normal-node lookup after trashing, delayed Trash visibility, and issuing only one mutation.
- Confirming a move with one filtered Trash request regardless of Trash size; learning which filter works; polling a proven lookup while the listing lags; dropping refused or ignored filters; and sending no filtered requests once both are known not to work.
- Rejecting stale timestamps on filtered, node and full-list reads. A rejected request needs a known opposite state to count as unchanged. Missing evidence stays uncertain and a failed pre-check sends no mutation.
- Restoring a file beyond the first 5,000 Trash entries; rejecting missing/repeated cursors and exhausted pagination limits.
- The listing fetch: retrying only throttling/gateway statuses with backoff and a retry cap, reducing items to the parsed fields without inventing a cursor, passing unexpected shapes and non-JSON error pages through with their status, and the response size limit.
- Hover dismissal, late responses, cached re-entry, scroll dismissal, bounded retries, and dismissal when the table is rebuilt.
- Shift-click ranges across pages, deselection, blocked rows, missing anchors and header state after filtering or updating the list.
- Original JPG fallback after thumbnail HTTP, network, or decode failure.
- Confirmed queue IDs are hidden and unselected immediately; releasing reservations restores unprocessed rows without reselecting them.
- Whole-collection filtering and sorting: natural name order, unknown values last, case-insensitive search, type filter, folder descendants with cyclic parents, the separate Trash store, reuse of the unfiltered order after clearing a search, invalidation on reservations and row changes, per-store totals and localized date formatting.

The image/DOM mocks test control flow, not native image codecs, real pointer geometry, or every visual layout. Unit tests do not contact ChatGPT or change cloud files.

## Manual and integration evidence

The following manual checks were made on earlier revisions and have not been repeated for the current listing, interface, and confirmation code: sign-in and persistence, complete inventory browsing, sorting/filtering, native preview/download cancellation, and a disposable-file Trash/restore round trip. An existing JPG was decoded through the real WebView loader. Hover event behavior is covered by the mocked regression harness rather than claimed as a complete visual test.

Startup uses `%LOCALAPPDATA%\GPTStorageBrowser` and does not create session or report files in the checkout. A startup test alone does not prove that a saved session remains authenticated.

The GPT File Browser executable's Windows icon resource contains six sizes. The smiling folder icon was rendered and visually checked at 256 pixels; its silhouette reaches nearly to the canvas edges. Windows FileDescription, ProductName, and OriginalFilename fields were checked for the product name.

Live service behavior can change. Do not claim a real bulk-mutation test from mocked results; use an explicitly authorized disposable file for any future live mutation validation.

## Reproduce the checks

Use the environment setup and commands in [README.md](README.md#build-and-tests). They keep Cargo output in the ignored `work/` folder and remap personal build paths. The JavaScript tests use Node.js with built-in Fetch support and require no npm packages. The recorded run used Node 24.

Run `node tests/ui.cjs` and open `work/ui-check.html` in a local Chromium browser. The tab title reports the median time, count of collapsed detail rows and pass or failure. To compare an earlier compatible UI, supply the path to its `src` directory as the first argument. That mode runs the shared checks and skips assertions specific to the updated interface. Regenerate the fixture after changing the UI.

The `--smoke-test` option creates both WebViews and checks local interface readiness before exiting. The README temporarily redirects `LOCALAPPDATA` to a disposable location. Without that override the app uses its normal private profile. The check does not verify authentication, inventory completeness or cloud mutations.

## Runtime storage and sharing

Profiles, generated reports, and action receipts use `%LOCALAPPDATA%\GPTStorageBrowser`. The resolver rejects missing/relative `LOCALAPPDATA` instead of falling back to the executable directory. The private data directory is intentionally persistent and must not be shared.

Keep browser profiles, exports, action receipts, live account diagnostics, shortcuts, and generated builds out of Git. Ignore rules protect future staging but do not remove information already committed; re-audit current files, staged content, history, and release binaries before publishing.

Queued multi-batch behavior is covered by unit tests and mocked UI execution. No live cloud deletion was performed to validate this feature.

## License bundle validation

The root license and Cargo package metadata declare MIT for this project's own code. The third-party notice generator resolves the locked Windows dependency graph, includes build dependencies, and preserves upstream license/copyright/notice texts with SHA-256 digests. Missing WebView2 crate licenses are taken from the exact crate revisions; the native loader notice is taken from its official SDK package license. Rust standard-library notices come from the installed toolchain's copyright bundle.

Run `python scripts/generate_notices.py --check --offline` and `cargo package --list --locked --offline --allow-dirty` to check the local bundle and packaging. The offline check uses pinned digests for the preserved WebView2 license texts. Omit `--offline` from the Python command to compare against upstream sources. Source and executable distributions must keep `LICENSE`, `THIRD_PARTY_NOTICES.md`, and all referenced `third-party/` files. Recheck after changes to dependencies, Windows target or toolchain.

In this checkout the package should contain the tracked tree except `.gitignore`, plus Cargo’s two generated metadata files. Stage intended source additions before running this comparison. Any output from `Compare-Object` needs review.

```powershell
$listed = cargo package --list --locked --offline --allow-dirty
if ($LASTEXITCODE -ne 0) { throw 'Cargo package listing failed' }
$actual = $listed | ForEach-Object { $_.Replace('\', '/') }
$expected = @(git ls-files | Where-Object { $_ -ne '.gitignore' }) + @('.cargo_vcs_info.json', 'Cargo.toml.orig')
Compare-Object -ReferenceObject $expected -DifferenceObject $actual
```

## Reviewed advisory: glib on non-Windows targets

On November 16, 2026, Dependabot alert [#1](https://github.com/hayesadeai-commits/gpt-file-browser/security/dependabot/1) was reviewed for [GHSA-wrw7-89jp-8q8g / RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html), affecting `glib >=0.15.0, <0.20.0`.

`Cargo.lock` includes `glib 0.18.5` through the Linux GTK dependencies of Tao/Wry. The supported Windows target (`x86_64-pc-windows-msvc`) does not resolve or compile this crate. This can be checked without downloading dependencies:

```powershell
cargo tree --locked --offline --target all -i glib
cargo tree --locked --offline --target x86_64-pc-windows-msvc -i glib
```

The first command shows the GTK dependency chain; the Windows command reports nothing to print. This is target exclusion, not a claim that the affected library has been patched. The specific alert is dismissed as **vulnerable code is not used** for the current Windows build. Dependency alerts, secret scanning, push protection, and private vulnerability reporting remain enabled.

Reassess and reopen the alert if Linux support is added, target/dependency configuration changes bring glib into a supported build, or new evidence contradicts this exclusion. A Linux build must address the affected dependency before it is supported or distributed.

## Library session discovery compatibility

The live signed-in Library was observed issuing `POST /backend-api/files/library` without issuing the legacy initial `GET /backend-api/files/library/nodes` request. Requiring only the latter left the scanner waiting for a session until its connection timeout, even though the embedded browser displayed files.

Session discovery now recognizes both request forms on the exact HTTPS ChatGPT origin. The POST request supplies session headers only; its search/filter body is not retained. The existing nodes endpoint remained usable and restored scanning in that fix; the faster hybrid scanner documented below now uses it for folder discovery and compatibility fallback. A full live scan completed successfully with the corrected discovery logic, including folder traversal, without reauthentication or cloud mutations. Personal filenames, IDs, totals, and session values are intentionally omitted here.

A regression test covers current/legacy discovery, pagination-bearing requests, and rejection of unrelated hosts, ports, methods, and mutation paths. Rust tests, strict Clippy, and the JavaScript regressions pass. This successful listing test does not change the separate unverified-live-mutation limitations described above.

## Verified faster file listing

A read-only live comparison traversed the full legacy node listing, all pages of the 50-item POST listing, and the folder-only node listing. File ID sets and every normalized metadata field matched exactly: no missing, extra, duplicate, or changed files. Folder metadata matched exactly as well. A second complete POST listing produced the same result. The combined POST/folder traversal took less than half the legacy traversal time in that comparison; exact private inventory counts and timings remain outside this repository.

The default scanner now combines the verified 50-item POST file listing with folder-only discovery. It keeps separate cursor namespaces, waits for both traversals, and falls back to a fresh legacy scan after invalid/refused fast responses. Unit tests cover nested folder metadata, completion with outstanding requests, cursor namespace separation, ignored scopes, repeated files, discarding partial fast results before fallback, and limiting a fallback caused by an unanswered request to the scan in progress. The JavaScript transport harness verifies POST body preservation and bounded retry as well as the legacy GET behavior.

This comparison verified listing and metadata equivalence, not mutation speed or live deletion/restore behavior. No cloud files were changed during the investigation. A successful 100-item first-page probe was not used to claim full coverage or to increase the production page size.

The updated application also completed a full live hybrid scan with the same file total and folder metadata as the reference traversal. Its end-to-end elapsed time was less than half the earlier application scan in this session. Exact account-level totals remain in the private comparison report, not in source documentation.

## Bounded deletion concurrency

Trash batches now run four request slots and four independent verification slots simultaneously, retaining the existing preflight and readback checks. Pending confirmations do not impose a separate backlog cap on sending. Each request is associated with its batch nonce and file ID. A send slot is released after the mutation response; the file remains reserved until its verified/failed/uncertain result. Progress distinguishes requests sent from verified moves. Restores remain sequential. Stop/failure/context changes prevent new dispatch and allow already-started verification to complete; the next batch cannot start while any file remains in flight.

The Rust tests exercise independent send/readback capacity, continued sending beyond 12 unfinished files, duplicate send callbacks, readback draining after Stop, receipt credential exclusion, the four-request cap, out-of-order completion, duplicate prevention, stopping with another file outstanding, receipt persistence for all active files, reserving a group of sends for one receipt write and abandoning that group unsent if the write fails, a bounded pending list in the progress data, and sequential restore. The Node harness runs the actual per-file script with a simulated delayed service and asserts that each overlapping file receives its own preflight, exactly one delete, and positive Trash readback. A controlled-latency comparison demonstrated lower elapsed time with four in flight; this is not a live-service throughput measurement. No cloud files were deleted for this change.

## Confirmation bridge and bounded diagnostic log

The send/verify handoff accepts exact safe integer values encoded as either integer or floating-point JSON. Fractional, negative, oversized and nonnumeric values remain rejected. The startup smoke test now exercises this handoff through the actual WebView2 DevTools bridge using synthetic data without a network request or cloud mutation. Unit tests cover numeric encodings and log retention by age, size and malformed lines. The automatic diagnostic log is capped at 30 days and 10 MiB; it records only event codes and aggregate fields outside the checkout.

The Windows smoke test reproduced the cause: DevTools returned the timestamp as floating-point JSON while the HTTP status was integer JSON. The corrected parser accepted both and the live bridge smoke test passed. This test performs no cloud changes.

## Window placement and wording

Window bounds are saved outside the checkout, once the window rests after moving or resizing and on close; the write itself is not covered by an automated test. Placement tests cover taskbar clearance, a disconnected display, oversized saved bounds, and negative monitor coordinates. Smoke tests do not overwrite saved window settings. Helper text, progress messages, browser sign-in guidance and troubleshooting instructions use plain English. Queue logs distinguish active sends, active checks and waiting checks without recording file identities.

The Windows startup smoke test also checks the actual window frame against the monitor work area, including taskbar clearance, and passed. The existing diagnostic log parsed successfully and its queue counts were internally consistent.

## Windows release package

The 1.0.3 Windows x64 ZIP contains the path-remapped executable, README, validation summary, MIT license, third-party notices and bundled license texts. Browser profiles, logs, settings, receipts, build caches and Git metadata are excluded. The package version in Cargo also sets the file and product versions shown by Windows.

To check the release, compare the result of `Get-FileHash .\GPT-File-Browser-1.0.3-windows-x64.zip -Algorithm SHA256` with the value in `SHA256SUMS.txt` on the [1.0.3 release page](https://github.com/hayesadeai-commits/gpt-file-browser/releases/tag/v1.0.3).

## Browser activity while the file list is open

Library requests share the embedded ChatGPT browser. The app hides its native pane while keeping the WebView2 page active. The Windows smoke test checks both settings. A live read-only check with the pane hidden retrieved and rendered PNG and JPG previews, and confirmed existing Trash entries using the same filtered listing as the app. The check performed only reads and reported timings, outcomes and HTTP codes. Preview logging now records the first occurrence of each outcome for thumbnails and larger previews per launch.
