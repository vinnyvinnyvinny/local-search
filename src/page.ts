import { KEY_FORM } from './key.js';

/** The page for trying the service in a browser. */
export const PAGE = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Local Search Service</title>
<style>
:root {
  --primary: #4f46e5;
  --primary-dark: #4338ca;
  --success: #10b981;
  --warning: #f59e0b;
  --danger: #ef4444;
  --bg: #0f172a;
  --surface: #1e293b;
  --surface-2: #334155;
  --border: #334155;
  --text: #f1f5f9;
  --text-muted: #94a3b8;
  --radius: 10px;
  --shadow: 0 4px 6px -1px rgba(0,0,0,.3);
}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:var(--bg);color:var(--text);min-height:100vh;padding:28px 20px}
.wrap{max-width:700px;margin:0 auto}
header{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}
header>div{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--text-muted)}
h1{font-size:18px;font-weight:700;letter-spacing:-.3px;color:var(--text)}
.dot{width:9px;height:9px;border-radius:50%;background:var(--surface-2);flex-shrink:0}
.dot.ok{background:var(--success)}.dot.warn{background:var(--warning)}.dot.err{background:var(--danger)}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:20px;margin-bottom:14px;box-shadow:var(--shadow)}
h2,label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--text-muted)}
h2{margin-bottom:14px}
label{margin-bottom:4px;letter-spacing:.05em}
.row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}
.row>.grow{flex:1;min-width:150px}
.gap{margin-top:12px}
.muted{font-size:13px;color:var(--text-muted);line-height:1.5}
.error{font-size:13px;color:var(--danger)}
.btn{display:inline-flex;align-items:center;justify-content:center;padding:9px 18px;border:1px solid transparent;border-radius:7px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;background:var(--primary);color:#fff;text-decoration:none}
.btn:hover:not(:disabled){background:var(--primary-dark)}
.btn:disabled{opacity:.5;cursor:not-allowed}
.btn.quiet{padding:5px 12px;font-size:12px;border-radius:6px;background:transparent;border-color:var(--border);color:var(--text-muted)}
.btn.quiet:hover:not(:disabled){background:var(--surface-2);color:var(--text)}
.full{width:100%}
textarea,input,select{width:100%;background:var(--surface-2);border:1px solid var(--border);border-radius:7px;color:var(--text);font:inherit;font-size:14px;padding:9px 12px}
textarea{resize:vertical;min-height:80px;line-height:1.5}
:focus-visible{outline:2px solid var(--primary);outline-offset:1px}
textarea::placeholder,input::placeholder{color:var(--text-muted)}
.hit{padding:12px 0;border-top:1px solid var(--border)}
.hit-head{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13px;font-weight:600}
.hit-head span:first-child{overflow-wrap:anywhere}
.hit p{font-size:14px;line-height:1.5;margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:12em;overflow-y:auto}
.bar{height:4px;background:var(--surface-2);border-radius:4px;overflow:hidden;margin-top:6px}
.bar div{height:100%;background:var(--primary)}
nav{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:14px}
nav button{flex:1;padding:9px 6px;border:1px solid var(--border);border-radius:7px;background:transparent;color:var(--text-muted);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
nav button[aria-selected=true]{background:var(--surface-2);color:var(--text)}
.link{border:0;padding:0;background:none;color:var(--text);font:inherit;font-weight:600;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.link:hover{text-decoration:underline}
.actions{display:flex;gap:6px;align-items:center;flex-shrink:0}
.tag{font-size:12px;font-weight:600;color:var(--text-muted)}
.tag.failed{color:#fca5a5}.tag.waiting{color:#fcd34d}
.start{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13px;line-height:1.5;margin-top:4px;overflow-wrap:anywhere}
.strip{display:block;width:100%;height:56px;margin-top:8px}
details{margin-top:8px}
summary{cursor:pointer;font-size:13px;color:var(--text-muted)}
.numbers{font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;max-height:12em;overflow:auto;overflow-wrap:anywhere;margin-top:6px}
.map{position:relative;margin-top:12px}
.map canvas{display:block;width:100%;height:460px;border:1px solid var(--border);border-radius:7px;cursor:grab;touch-action:none}
.tip{position:absolute;max-width:240px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg);font-size:12px;line-height:1.4;pointer-events:none;overflow-wrap:anywhere}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--text-muted);margin-top:8px}
.legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}
[hidden],.read-only .write,.read-only-here .here{display:none!important}
</style>
</head>
<body>${KEY_FORM}
<div class="wrap">
  <header>
    <div><div class="dot" id="dot"></div><h1>Local Search Service</h1></div>
    <div><span id="status" role="status">Connecting…</span><span id="version"></span></div>
  </header>

  <section class="card">
    <h2>Collection</h2>
    <div id="chooser" class="row" hidden>
      <div class="grow"><label for="collection">Name</label><select id="collection"></select></div>
      <a class="btn quiet" id="export" download>Export</a>
      <button class="btn quiet write" id="importButton">Import…</button>
    </div>
    <div id="none" hidden>
      <p class="muted">Nothing stored yet.<span class="write"> Add some under Add text, or import an exported file.</span></p>
      <button class="btn quiet gap write" id="importFirst">Import…</button>
    </div>
    <p class="muted gap" id="counts"></p>
    <p class="gap" id="importResult" role="status"></p>
    <input type="file" id="file" accept=".jsonl" aria-label="File to import" hidden>
  </section>

  <nav role="tablist" aria-label="Sections">
    <button role="tab" data-tab="searchTab" aria-controls="searchTab" aria-selected="true">Search</button>
    <button role="tab" data-tab="stored" aria-controls="stored" aria-selected="false">Documents</button>
    <button role="tab" data-tab="mapTab" aria-controls="mapTab" aria-selected="false">Map</button>
    <button class="write" role="tab" data-tab="addTab" aria-controls="addTab" aria-selected="false">Add text</button>
  </nav>

  <section class="card" id="searchTab" role="tabpanel">
    <h2>Search</h2>
    <form id="searchForm">
      <label for="query">Question or text</label>
      <textarea id="query" rows="2" placeholder="When do I put the rubbish out?"></textarea>
      <div class="row gap">
        <div class="grow"><label for="mode">Look for</label>
          <select id="mode">
            <option value="search">The best matches</option>
            <option value="check">Something already recorded</option>
          </select></div>
        <div class="grow" id="containsBox"><label for="contains">Must contain (optional)</label><input id="contains" placeholder="An exact name or phrase" autocomplete="off"></div>
        <button class="btn" id="searchButton">Search</button>
      </div>
    </form>
    <div class="gap" id="results" aria-live="polite"></div>
  </section>

  <div id="stored" role="tabpanel" hidden>
    <section class="card" id="listCard">
      <h2>Stored documents</h2>
      <form id="listForm" class="row">
        <div class="grow"><label for="match">Part of the id or text</label><input id="match" autocomplete="off" spellcheck="false"></div>
        <div><label for="state">Show</label>
          <select id="state">
            <option value="">All</option>
            <option value="ready">Ready to search</option>
            <option value="waiting">Waiting to be embedded</option>
            <option value="failed">Could not be embedded</option>
          </select></div>
        <button class="btn">Show</button>
      </form>
      <p class="muted gap" id="listCount" role="status"></p>
      <div class="gap" id="list"></div>
      <button class="btn quiet full gap" id="more" hidden>Show more</button>
    </section>
    <section class="card" id="documentCard" hidden></section>
  </div>

  <section class="card" id="mapTab" role="tabpanel" hidden>
    <h2>Map of embeddings</h2>
    <p class="muted" id="mapAbout" role="status"></p>
    <div id="mapBody" hidden>
      <div class="row gap">
        <div class="grow"><label for="colour">Colour by label</label><select id="colour"></select></div>
        <button class="btn quiet" id="mapReset">Reset view</button>
        <button class="btn quiet" id="mapReload">Reload</button>
      </div>
      <div class="legend" id="legend"></div>
      <div class="map"><canvas id="canvas" role="img" aria-label="Map of documents by meaning. The Documents tab has the same documents as a list."></canvas><div class="tip" id="tip" hidden></div></div>
      <p class="muted gap">Each dot is a document. Click one to open it, scroll to zoom, and drag to move.</p>
    </div>
  </section>

  <section class="card" id="addTab" role="tabpanel" hidden>
    <h2>Add text</h2>
    <form id="addForm">
      <label for="text">Text</label>
      <textarea id="text" rows="4" placeholder="Bins go out on Tuesday evening."></textarea>
      <div class="row gap">
        <div class="grow"><label for="target">Collection</label><input id="target" value="notes" autocomplete="off" spellcheck="false"></div>
        <div class="grow"><label for="id">Id (optional)</label><input id="id" placeholder="Made for you" autocomplete="off" spellcheck="false"></div>
      </div>
      <p class="muted gap">Adding with an id that is already used replaces that document and its labels.</p>
      <button class="btn full gap" id="addButton">Add</button>
    </form>
    <p class="gap" id="addResult" role="status"></p>
  </section>
</div>

<script>
const $ = id => document.getElementById(id);
const at = name => '/collections/' + encodeURIComponent(name);
let collections = [];
/** Whether the key can change a collection. An app's key may only change some of them. */
let access = {};
const canChange = name => !access.collections ? access.access !== 'read_only'
  : access.collections.some(each => each.access === 'read_write' && (each.name.endsWith('*') ? name.startsWith(each.name.slice(0, -1)) : each.name === name));

async function call(method, url, body) {
  const response = await fetch(url, { method, body, headers: typeof body === 'string' ? { 'content-type': 'application/json' } : {} });
  const answer = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(answer.error || 'The service answered ' + response.status);
  return answer;
}

// Everything stored or typed is shown with textContent, so it can never run as code.
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function say(element, message, isError) {
  element.className = 'gap ' + (isError ? 'error' : 'muted');
  element.textContent = message;
}
const count = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');

async function refresh() {
  try {
    const [health, list, allowed] = await Promise.all([call('GET', '/health'), call('GET', '/collections'), call('GET', '/access')]);
    // A read-only key can't use anything marked "write", so that is hidden. "here" is for changes to the chosen collection.
    access = allowed;
    const readOnly = access.access === 'read_only';
    document.body.classList.toggle('read-only', readOnly);
    $('version').textContent = 'v' + health.version;
    $('dot').className = 'dot ' + (health.model_ready ? 'ok' : 'warn');
    $('status').textContent = !health.model_ready ? 'Waiting for local-embed' : health.waiting ? 'Embedding ' + count(health.waiting, 'document') : readOnly ? 'Read only' : 'Ready';
    collections = list.collections;
    if ($('target').value === 'notes' && !canChange('notes')) $('target').value = access.collections?.find(each => each.access === 'read_write')?.name.replace('*', '') ?? 'notes';
    const before = $('counts').textContent;
    showCollections();
    if ($('counts').textContent !== before) changed();
  } catch {
    $('dot').className = 'dot err';
    $('status').textContent = $('keyForm').hidden ? 'Offline' : 'Locked';
  }
}

function showCollections(choose) {
  const select = $('collection');
  const wanted = choose || select.value;
  const names = collections.map(c => c.name);
  if (names.join('/') !== [...select.options].map(o => o.value).join('/')) {
    select.replaceChildren(...names.map(name => new Option(name, name)));
  }
  if (names.includes(wanted)) select.value = wanted;
  $('chooser').hidden = names.length === 0;
  $('none').hidden = names.length > 0;
  const current = collections.find(c => c.name === select.value);
  document.body.classList.toggle('read-only-here', Boolean(current) && !canChange(current.name));
  $('counts').textContent = !current ? '' : count(current.documents, 'document') + ' in ' + count(current.chunks, 'chunk') +
    (current.waiting ? ', ' + current.waiting.toLocaleString() + ' waiting to be embedded' : '') +
    (current.failed ? ', ' + current.failed.toLocaleString() + ' that could not be embedded' : '') + '.';
  if (current) $('export').href = at(current.name) + '/export';
}

function showResults(name, answer) {
  const hits = answer.results || answer.matches;
  const parts = [];
  if (answer.stopped_by === 'waiting' || answer.stopped_by === 'failed') parts.push(make('p', 'muted', 'Some documents are not searchable yet, so this may be missing some.'));
  if (hits.length === 0) parts.push(make('p', 'muted', 'Nothing found.'));
  for (const hit of hits) {
    const box = make('div', 'hit');
    const head = make('div', 'hit-head');
    const remove = make('button', 'btn quiet write here', 'Remove');
    remove.setAttribute('aria-label', 'Remove ' + hit.id);
    const look = make('button', 'btn quiet', 'Look inside');
    look.setAttribute('aria-label', 'Look inside ' + hit.id);
    look.onclick = () => openDocument(hit.id);
    const side = make('div', 'actions');
    side.append(look, remove);
    remove.onclick = async () => {
      if (!confirm('Remove "' + hit.id + '" from ' + name + '? This cannot be undone.')) return;
      remove.disabled = true;
      try {
        await call('DELETE', at(name) + '/documents/' + encodeURIComponent(hit.id));
        box.remove();
        refresh();
      } catch (err) {
        remove.disabled = false;
        box.append(make('p', 'error', err.message));
      }
    };
    head.append(make('span', '', hit.id), side);
    const details = [hit.exact ? 'Same text' : 'Score ' + hit.score.toFixed(2)];
    if (hit.shared_words !== undefined && !hit.exact) details.push(Math.round(hit.shared_words * 100) + '% of words shared');
    if (hit.words !== undefined) details.push(Math.round(hit.words * 100) + '% of the wording');
    for (const [label, value] of Object.entries(hit.labels)) details.push(label + ': ' + [].concat(value).join(', '));
    const bar = make('div', 'bar');
    const fill = make('div');
    fill.style.width = Math.max(0, Math.min(1, hit.score)) * 100 + '%';
    bar.append(fill);
    box.append(head, ...under(hit.headings), make('p', '', hit.chunk), make('div', 'muted', details.join(' · ')), bar);
    parts.push(box);
  }
  $('results').replaceChildren(...parts);
}

$('collection').onchange = () => { showCollections(); $('results').replaceChildren(); showList(); };

// ── Tabs ───────────────────────────────────────────────────────────────────

const tabs = [...document.querySelectorAll('nav button')];
const isOpen = name => !$(name).hidden;
function open(name) {
  for (const tab of tabs) {
    const chosen = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', chosen);
    tab.tabIndex = chosen ? 0 : -1;
    $(tab.dataset.tab).hidden = !chosen;
  }
}
/** Opens a tab with what is stored now. */
function visit(name) {
  open(name);
  if (name === 'stored') showList();
  if (name === 'mapTab') loadMap();
}
for (const tab of tabs) {
  tab.onclick = () => visit(tab.dataset.tab);
  tab.onkeydown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const shown = tabs.filter(each => each.offsetParent);
    const next = shown[(shown.indexOf(tab) + step + shown.length) % shown.length];
    visit(next.dataset.tab);
    next.focus();
  };
}
/** Something was added, removed or embedded. Leaves a longer list alone, so that it doesn't jump. */
function changed() {
  if (isOpen('stored') && !$('listCard').hidden && $('list').children.length <= PAGE_SIZE) loadList();
}

// ── Stored documents ───────────────────────────────────────────────────────

const PAGE_SIZE = 50;
const STATES = { ready: 'Ready', waiting: 'Waiting', failed: 'Failed' };
let next;
let listing = 0;
const labelled = labels => Object.entries(labels).map(([label, value]) => label + ': ' + [].concat(value).join(', ')).join(' · ');

function showList() {
  $('documentCard').hidden = true;
  $('listCard').hidden = false;
  if (isOpen('mapTab')) loadMap();
  else if (isOpen('stored')) loadList();
}
async function loadList(after) {
  const name = $('collection').value;
  const turn = ++listing;
  if (!name) {
    $('list').replaceChildren();
    $('more').hidden = true;
    return say($('listCount'), 'Nothing stored yet.');
  }
  const match = $('match').value.trim();
  const state = $('state').value;
  try {
    const answer = await call('POST', at(name) + '/documents/list', JSON.stringify({ limit: PAGE_SIZE, ...(match && { match }), ...(state && { state }), ...(after && { after }) }));
    if (turn !== listing) return;
    const rows = answer.documents.map(documentRow);
    if (after) $('list').append(...rows);
    else $('list').replaceChildren(...rows);
    next = answer.next;
    $('more').hidden = answer.complete;
    say($('listCount'), answer.total ? 'Showing ' + $('list').children.length.toLocaleString() + ' of ' + count(answer.total, 'document') + '.' : 'Nothing found.');
  } catch (err) {
    if (turn === listing) say($('listCount'), err.message, true);
  }
}
function documentRow(each) {
  const box = make('div', 'hit');
  const head = make('div', 'hit-head');
  const link = make('button', 'link', each.id);
  link.onclick = () => openDocument(each.id);
  head.append(link, make('span', 'tag ' + each.state, STATES[each.state]));
  box.append(head, make('div', 'start', each.start));
  box.append(make('div', 'muted', [count(each.characters, 'character'), count(each.chunks, 'chunk'), labelled(each.labels)].filter(Boolean).join(' · ')));
  if (each.problem) box.append(make('div', 'error', each.problem));
  return box;
}
$('listForm').onsubmit = event => { event.preventDefault(); loadList(); };
$('state').onchange = () => loadList();
$('more').onclick = () => loadList(next);

// ── One document ───────────────────────────────────────────────────────────

async function openDocument(id) {
  const name = $('collection').value;
  const from = tabs.find(tab => tab.getAttribute('aria-selected') === 'true').dataset.tab;
  const card = $('documentCard');
  open('stored');
  $('listCard').hidden = true;
  card.hidden = false;
  const back = make('button', 'btn quiet', from === 'searchTab' ? 'Back to search' : from === 'mapTab' ? 'Back to the map' : 'Back to the list');
  back.onclick = () => {
    showList();
    if (from !== 'stored') open(from);
  };
  card.replaceChildren(back, make('p', 'muted gap', 'Loading…'));
  scrollTo(0, card.offsetTop - 20);
  try {
    const stored = await call('GET', at(name) + '/documents/' + encodeURIComponent(id) + '?embeddings=true');
    if (!back.isConnected) return;
    const parts = [back, make('h2', 'gap', 'Document'), make('div', 'link', stored.id)];
    parts.push(make('p', 'muted', [STATES[stored.state], count(stored.characters, 'character'), labelled(stored.labels) || 'no labels'].join(' · ')));
    if (stored.problem) parts.push(make('p', 'error', 'The last try at embedding it went wrong: ' + stored.problem));
    if (stored.state === 'waiting' && stored.chunks.length) parts.push(make('p', 'muted', 'Newer text or settings are waiting to be embedded. Until then, searches use the chunks below.'));
    if (stored.state === 'failed') parts.push(make('p', 'muted', 'To try again, send it again or restart the service.'));
    if (stored.model) parts.push(make('p', 'muted', 'Embedded by ' + stored.model + ', with ' + stored.dimensions.toLocaleString() + ' numbers for each chunk.'));
    const whole = make('details');
    whole.append(make('summary', '', 'Whole text'));
    const text = make('div', 'hit');
    text.append(make('p', '', stored.text));
    whole.append(text);
    whole.open = stored.chunks.length === 0;
    parts.push(whole);
    if (stored.chunks.length) parts.push(tryForm(name, id));
    parts.push(make('h2', 'gap', stored.chunks.length ? count(stored.chunks.length, 'chunk') : 'No chunks yet, so searches can’t find this'));
    const boxes = stored.chunks.map((chunk, i) => chunkBox(name, id, chunk, i, stored.chunks.length));
    card.replaceChildren(...parts, ...boxes);
    for (const canvas of card.querySelectorAll('canvas')) canvas.draw();
  } catch (err) {
    if (back.isConnected) card.replaceChildren(back, make('p', 'error gap', err.message));
  }
}

/** Says where this document comes for a question, and why. */
function tryForm(name, id) {
  const form = make('form', 'gap');
  const row = make('div', 'row');
  const box = make('div', 'grow');
  const label = make('label', '', 'Where does it come for a question?');
  const input = make('input');
  input.id = label.htmlFor = 'try';
  input.autocomplete = 'off';
  const result = make('div', 'gap');
  result.setAttribute('role', 'status');
  const button = make('button', 'btn', 'Try');
  box.append(label, input);
  row.append(box, button);
  form.append(row, result);
  form.onsubmit = async event => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return input.focus();
    button.disabled = true;
    try {
      const all = await call('POST', at(name) + '/search', JSON.stringify({ query, limit: 1000 }));
      const place = all.results.findIndex(hit => hit.id === id);
      const hit = all.results[place] || (await call('POST', at(name) + '/search', JSON.stringify({ query, ids: [id] }))).results[0];
      if (!hit) throw new Error('It is not searchable at the moment.');
      const where = place < 0 ? 'After the first ' + all.results.length.toLocaleString() + ' documents.' : 'Number ' + (place + 1).toLocaleString() + (all.stopped_by === 'limit' ? '.' : ' of ' + count(all.results.length, 'document') + '.');
      const lines = [make('p', '', where), make('p', 'muted', 'Score ' + hit.score.toFixed(2) + ' · ' + Math.round(hit.words * 100) + '% of the wording')];
      if (place > 0) lines.push(make('p', 'muted', 'First is ' + all.results[0].id + ', with score ' + all.results[0].score.toFixed(2) + ' and ' + Math.round(all.results[0].words * 100) + '% of the wording.'));
      lines.push(make('p', 'muted', 'Its best chunk starts: ' + hit.chunk.slice(0, 120)));
      result.replaceChildren(...lines);
    } catch (err) {
      result.replaceChildren(make('p', 'error', err.message));
    } finally {
      button.disabled = false;
    }
  };
  return form;
}

/** The headings a chunk is under, if it has any. */
function under(headings) {
  return headings.length ? [make('div', 'muted', headings.join(' › '))] : [];
}

function chunkBox(name, id, { headings, text, embedding }, i, of) {
  const box = make('div', 'hit');
  const head = make('div', 'hit-head');
  const similar = make('button', 'btn quiet', 'Similar documents');
  head.append(make('span', '', 'Chunk ' + (i + 1) + ' of ' + of + ' · ' + count(text.length, 'character')), similar);
  const found = make('div');
  similar.onclick = async () => {
    similar.disabled = true;
    try {
      const { results } = await call('POST', at(name) + '/similar', JSON.stringify({ id, chunk: i, limit: 5 }));
      found.replaceChildren(...results.map(hit => {
        const row = make('div', 'hit');
        const top = make('div', 'hit-head');
        const link = make('button', 'link', hit.id);
        link.onclick = () => openDocument(hit.id);
        top.append(link, make('span', 'tag', 'Score ' + hit.score.toFixed(2)));
        row.append(top, ...under(hit.headings), make('div', 'start', hit.chunk));
        return row;
      }));
      if (!results.length) found.replaceChildren(make('p', 'muted', 'There are no others.'));
    } catch (err) {
      similar.disabled = false;
      found.replaceChildren(make('p', 'error', err.message));
    }
  };
  const canvas = make('canvas', 'strip');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The embedding of chunk ' + (i + 1) + ' as bars. Its numbers are below.');
  canvas.draw = () => drawStrip(canvas, embedding);
  const numbers = make('details');
  numbers.append(make('summary', '', 'Embedding: ' + embedding.length.toLocaleString() + ' numbers, from ' + embedding.reduce((a, b) => Math.min(a, b)).toFixed(3) + ' to ' + embedding.reduce((a, b) => Math.max(a, b)).toFixed(3)));
  numbers.append(make('div', 'numbers', embedding.map(value => value.toFixed(5)).join(', ')));
  box.append(head, ...under(headings), make('p', '', text), canvas, numbers, found);
  return box;
}

/** Sizes a canvas for the screen, and returns what to draw with, in CSS pixels. */
function prepare(canvas) {
  const scale = devicePixelRatio || 1;
  const { clientWidth: width, clientHeight: height } = canvas;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const pen = canvas.getContext('2d');
  pen.scale(scale, scale);
  return { pen, width, height };
}
/** Bars above the middle for positive numbers, and below it for negative ones. */
function drawStrip(canvas, values) {
  const { pen, width, height } = prepare(canvas);
  const most = values.reduce((most, value) => Math.max(most, Math.abs(value)), 1e-9);
  const step = width / values.length;
  values.forEach((value, i) => {
    pen.fillStyle = value > 0 ? '#3987e5' : '#d95926';
    const size = (Math.abs(value) / most) * (height / 2);
    pen.fillRect(i * step, value > 0 ? height / 2 - size : height / 2, Math.max(step * 0.8, 0.5), size);
  });
}

// ── Map ────────────────────────────────────────────────────────────────────

const COLOURS = ['#3987e5', '#d95926', '#199e70'];
const OTHER = '#94a3b8';
let points = [];
let view = { x: 0, y: 0, zoom: 1 };
let mapping = 0;

async function loadMap() {
  const name = $('collection').value;
  const turn = ++mapping;
  $('tip').hidden = true;
  if (!points.length) $('mapBody').hidden = true;
  say($('mapAbout'), name ? 'Loading…' : 'Nothing stored yet.');
  if (!name) return;
  try {
    const answer = await call('GET', at(name) + '/map');
    if (turn !== mapping) return;
    points = answer.points;
    $('mapBody').hidden = !points.length;
    const total = collections.find(each => each.name === name)?.documents;
    say($('mapAbout'), !points.length ? 'Nothing has been embedded yet.'
      : (answer.stopped_by === 'limit' ? 'Shows ' + points.length.toLocaleString() + ' of ' + count(total, 'document') + ', spread evenly. ' : answer.complete ? '' : 'Some documents are not embedded yet, so they are missing. ') +
        'Documents with similar meanings are usually close together. This flat picture keeps only ' + Math.round(answer.kept * 100) + '% of how they differ, so for exact answers, open a document and choose Similar documents.');
    const names = [...new Set(points.flatMap(point => Object.keys(point.labels)))].sort();
    const kept = $('colour').value;
    $('colour').replaceChildren(new Option('None', ''), ...names.map(each => new Option(each, each)));
    if (names.includes(kept)) $('colour').value = kept;
    paint();
    resetView();
  } catch (err) {
    if (turn === mapping) say($('mapAbout'), err.message, true);
  }
}
/** Gives the three commonest values a colour. More would be hard to tell apart. */
function paint() {
  const label = $('colour').value;
  const values = point => label && Object.hasOwn(point.labels, label) ? [].concat(point.labels[label]).map(String) : [];
  const uses = new Map();
  for (const point of points) for (const value of new Set(values(point))) uses.set(value, (uses.get(value) || 0) + 1);
  const top = [...uses].sort((a, b) => b[1] - a[1]).slice(0, COLOURS.length).map(([value]) => value);
  for (const point of points) point.colour = label ? COLOURS[top.findIndex(value => values(point).includes(value))] || OTHER : COLOURS[0];
  const key = (colour, text) => {
    const item = make('span', '', text);
    const mark = make('i');
    mark.style.background = colour;
    item.prepend(mark);
    return item;
  };
  $('legend').replaceChildren(...(label ? [...top.map((value, i) => key(COLOURS[i], value + ' (' + uses.get(value).toLocaleString() + ')')), ...(points.some(point => point.colour === OTHER) ? [key(OTHER, 'Anything else')] : [])] : []));
}
function resetView() {
  view = { x: 0, y: 0, zoom: 1 };
  drawMap();
}
function drawMap() {
  if (!points.length || !isOpen('mapTab')) return;
  const { pen, width, height } = prepare($('canvas'));
  const range = axis => points.reduce(([low, high], point) => [Math.min(low, point[axis]), Math.max(high, point[axis])], [Infinity, -Infinity]);
  const [left, right] = range('x');
  const [bottom, top] = range('y');
  const scale = Math.min((width - 40) / (right - left || 1), (height - 40) / (top - bottom || 1)) * view.zoom;
  pen.strokeStyle = '#1e293b';
  for (const point of points) {
    point.left = width / 2 + view.x + (point.x - (left + right) / 2) * scale;
    point.top = height / 2 + view.y - (point.y - (top + bottom) / 2) * scale;
    pen.beginPath();
    pen.arc(point.left, point.top, 4, 0, 7);
    pen.fillStyle = point.colour;
    pen.fill();
    pen.stroke();
  }
}
function pointAt(event) {
  const box = $('canvas').getBoundingClientRect();
  const [x, y] = [event.clientX - box.left, event.clientY - box.top];
  let best = null;
  let nearest = 12;
  for (const point of points) {
    const distance = Math.hypot(point.left - x, point.top - y);
    if (distance < nearest) [best, nearest] = [point, distance];
  }
  return best;
}
let drag = null;
$('canvas').onpointerdown = event => {
  $('canvas').setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, moved: false };
};
$('canvas').onpointermove = event => {
  if (drag) {
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
    view.x += event.clientX - drag.x;
    view.y += event.clientY - drag.y;
    drag = { x: event.clientX, y: event.clientY, moved: true };
    $('tip').hidden = true;
    return drawMap();
  }
  const point = pointAt(event);
  $('canvas').style.cursor = point ? 'pointer' : '';
  $('tip').hidden = !point;
  if (!point) return;
  $('tip').replaceChildren(make('div', '', point.id), make('div', 'muted', labelled(point.labels)));
  $('tip').style.left = Math.max(0, Math.min(point.left + 10, $('canvas').clientWidth - 250)) + 'px';
  $('tip').style.top = point.top + 10 + 'px';
};
$('canvas').onpointerup = event => {
  const clicked = drag && !drag.moved && pointAt(event);
  drag = null;
  if (clicked) openDocument(clicked.id);
};
$('canvas').onpointercancel = () => { drag = null; };
$('canvas').onpointerleave = () => { $('tip').hidden = true; };
$('canvas').addEventListener('wheel', event => {
  event.preventDefault();
  const box = $('canvas').getBoundingClientRect();
  const zoom = Math.max(0.5, Math.min(60, view.zoom * Math.exp(-event.deltaY * 0.0015)));
  const by = zoom / view.zoom;
  // Keeps what is under the pointer where it is.
  const [x, y] = [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2];
  view = { x: x - (x - view.x) * by, y: y - (y - view.y) * by, zoom };
  $('tip').hidden = true;
  drawMap();
}, { passive: false });
$('colour').onchange = () => { paint(); drawMap(); };
$('mapReset').onclick = resetView;
$('mapReload').onclick = loadMap;
addEventListener('resize', drawMap);

// A plain link can't send the API key, so with one, the page fetches the file itself.
$('export').onclick = async event => {
  if (!sessionStorage.getItem('apiKey')) return;
  event.preventDefault();
  const name = $('collection').value;
  say($('importResult'), 'Exporting…');
  try {
    const response = await fetch(at(name) + '/export');
    if (!response.ok) throw new Error((await response.json()).error);
    const link = make('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = name + '.jsonl';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    say($('importResult'), 'Exported.');
  } catch (err) {
    say($('importResult'), err.message, true);
  }
};

$('mode').onchange = () => { $('containsBox').hidden = $('mode').value === 'check'; };

$('searchForm').onsubmit = async event => {
  event.preventDefault();
  const text = $('query').value.trim();
  const name = $('collection').value;
  if (!text) return $('query').focus();
  if (!name) return $('results').replaceChildren(make('p', 'muted', 'Nothing stored yet.'));
  const mode = $('mode').value;
  const phrase = $('contains').value.trim();
  const body = mode === 'check' ? { text } : { query: text, ...(phrase && { contains: [phrase] }) };
  $('searchButton').disabled = true;
  $('searchButton').textContent = 'Searching…';
  try {
    showResults(name, await call('POST', at(name) + '/' + mode, JSON.stringify(body)));
  } catch (err) {
    $('results').replaceChildren(make('p', 'error', err.message));
  } finally {
    $('searchButton').disabled = false;
    $('searchButton').textContent = 'Search';
  }
};
$('query').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('searchForm').requestSubmit(); }
};

$('addForm').onsubmit = async event => {
  event.preventDefault();
  const text = $('text').value.trim();
  const name = $('target').value.trim();
  if (!text) return $('text').focus();
  if (!name) return $('target').focus();
  // crypto.randomUUID is missing when the page is opened over the network without https.
  const id = $('id').value.trim() || 'note-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  $('addButton').disabled = true;
  $('addButton').textContent = 'Adding…';
  try {
    const { searchable } = await call('PUT', at(name) + '/documents', JSON.stringify({ documents: [{ id, text }], wait: true }));
    say($('addResult'), 'Added as ' + id + (searchable ? ', and ready to search.' : '. It is still being embedded.'));
    $('text').value = $('id').value = '';
    await refresh();
    showCollections(name);
  } catch (err) {
    say($('addResult'), err.message, true);
  } finally {
    $('addButton').disabled = false;
    $('addButton').textContent = 'Add';
  }
};

$('importButton').onclick = $('importFirst').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  const name = prompt('Name for the imported collection:', file.name.replace(/\.jsonl$/, ''));
  if (!name) return;
  let mode = '';
  if (collections.some(c => c.name === name)) {
    if (!confirm(name + ' already exists. Add the file to it? Documents with the same id will be replaced.')) return;
    mode = '?mode=merge';
  }
  say($('importResult'), 'Importing…');
  try {
    const { documents, embeddings } = await call('POST', at(name) + '/import' + mode, file);
    say($('importResult'), 'Imported ' + count(documents, 'document') + (embeddings === 'reused' ? '.' : '. They are being embedded again.'));
    await refresh();
    showCollections(name);
  } catch (err) {
    say($('importResult'), err.message, true);
  }
};

refresh();
setInterval(() => document.hidden || refresh(), 3000);
</script>
</body>
</html>
`;
