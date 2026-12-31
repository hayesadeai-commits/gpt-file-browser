/** Generate a local Chromium fixture from the bundled UI. No server, npm or account.
 * Run node tests/ui.cjs and open work/ui-check.html. Its title reports the result.
 * For before/after timings, an optional argument names a previous source directory.
 */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const input = process.argv[2] || path.join(root, 'src');
const read = name => fs.readFileSync(path.join(input, name), 'utf8');
const output = path.join(root, 'work', 'ui-check.html');

function checkShell() {
  const assert = (ok, label) => { if (!ok) throw Error(label); };
  const file = i => ({
    id: 'libfile_' + i, name: 'Report ' + ((i * 7919) % 10000) + '.txt',
    bytes: i + 1, mime: 'text/plain', modified: '2026-01-14T13:45:00Z',
    parent: '', folder: false, action_blocked: false,
  });
  const rows = Array.from({length: 10000}, (_, i) => file(i));
  const batch = (id, offset, outcomes, pending) => ({
    id, action: 'trash', active: true, stopping: false, offset, outcomes,
    requests_sent: 90, verified: offset + outcomes.length, attention: 0, skipped: 0,
    remaining: 100 - offset - outcomes.length, sending: 4,
    awaiting_confirmation: pending.length, confirmation_rows: pending,
  });
  const pending = rows.slice(40, 90).map((r, i) => ({...r, verifying: i < 4}));
  function run(id) {
    window.invalidateContext();
    window.showInventory({rows, complete: true, busy: false, error: null});
    window.showTrash({rows: [], complete: true, busy: false, error: null});
    sortKey = 'name';
    sortDirection = 1;
    window.showQueue({ids: rows.slice(0, 100).map(r => r.id), files: 0, batches: 0});
    const first = $('filebody').rows[0];
    const start = performance.now();
    for (let i = 0; i < 40; i++) {
      const f = rows[i];
      window.patchView({view: 'trash', upsert: [f], remove: []});
      window.patchView({view: 'files', upsert: [], remove: [f.id]});
      window.showJob(batch(id, i, [{id: f.id, name: f.name, message: 'Confirmed in Trash.', status: 'verified'}], pending));
      renderFiles(); // Force a complete render opportunity for each incoming result.
    }
    const ms = performance.now() - start;
    assert(first === $('filebody').rows[0], 'unaffected rows replaced');
    assert(filteredFiles().length === 9900 && totals(stores.files).files === 9960, 'source count');
    assert(totals(stores.trash).files === 40, 'destination count');
    return ms;
  }
  try {
    run(1);
    const times = [2, 3, 4, 5, 6].map(run).sort((a, b) => a - b);
    const hiddenRows = $('job-list').querySelectorAll('.job-item').length;
    $('job-toggle').click();
    assert($('job-list').querySelectorAll('.job-item').length === 90, 'missing expanded outcomes');
    $('job-toggle').click();
    $('filebody').rows[0].cells[0].firstChild.click();
    assert(selected.size === 1 && $('selectfiltered').indeterminate, 'single selection');
    $('selectfiltered').click();
    assert(selected.size === 9900, 'all pages selected');
    $('clearselection').click();
    assert(!selected.size, 'clear selection');
    window.showReview({nonce: 1, action: 'trash', files: rows.slice(0, 5000)});
    assert($('review-files').children.length === 5000 && document.activeElement === $('review-cancel'), 'review');
    $('review-cancel').click();
    assert(!$('review-dialog').open, 'review cancel');
    assert($('job-stop').getBoundingClientRect().right <= innerWidth, 'stop off screen');
    assert($('nextpage').getBoundingClientRect().right <= innerWidth, 'paging off screen');
    if (!window.benchmarkOnly) {
      assert(!hiddenRows && !$('review-files').children.length, 'hidden details retained');
      const blocked = {...filteredFiles()[0], action_blocked: true, native_only: true};
      window.patchView({view: 'files', upsert: [blocked], remove: []});
      renderFiles();
      const first = $('filebody').rows[0];
      assert(first.querySelector('input').disabled && first.querySelector('.file-flag').textContent === 'Use ChatGPT', 'unavailable file');
      document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', ctrlKey: true, bubbles: true}));
      assert(!selected.has(blocked.id) && selected.size === 9899, 'keyboard selection');
      $('review-selection').click();
      assert($('status').textContent.includes('5,000'), 'oversized batch warning');
      $('clearselection').click();
      $('typefilter').value = 'archive';
      $('nav-trash').click();
      assert($('typefilter').value === 'all', 'stale type filter');
      $('nav-files').click();
      window.showStatus('Checking files in Trash.');
    }
    document.title = 'PASS median ' + times[2].toFixed(1) + ' ms, collapsed rows ' + hiddenRows;
  } catch (error) {
    document.title = 'FAIL ' + error.message;
  }
}

const html = read('ui.html')
  .replace('/*STYLES*/', () => read('ui.css'))
  .replace('/*INVENTORY_SCRIPT*/', () =>
    'window.ipc = {postMessage() {}}; window.benchmarkOnly = ' + Boolean(process.argv[2]) + ';\n' +
    read('inventory.js') + '\n' + read('thumbnails.js'))
  .replace("send('__ready');", () => '(' + checkShell.toString() + ')();');
fs.mkdirSync(path.dirname(output), {recursive: true});
fs.writeFileSync(output, html);
console.log(output);
