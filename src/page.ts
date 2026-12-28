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
[hidden]{display:none!important}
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
      <button class="btn quiet" id="importButton">Import…</button>
    </div>
    <div id="none" hidden>
      <p class="muted">Nothing stored yet. Add some text below, or import an exported file.</p>
      <button class="btn quiet gap" id="importFirst">Import…</button>
    </div>
    <p class="muted gap" id="counts"></p>
    <p class="gap" id="importResult" role="status"></p>
    <input type="file" id="file" accept=".jsonl" aria-label="File to import" hidden>
  </section>

  <section class="card">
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

  <section class="card">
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
    const [health, list] = await Promise.all([call('GET', '/health'), call('GET', '/collections')]);
    $('version').textContent = 'v' + health.version;
    $('dot').className = 'dot ' + (health.model_ready ? 'ok' : 'warn');
    $('status').textContent = !health.model_ready ? 'Waiting for local-embed' : health.waiting ? 'Embedding ' + count(health.waiting, 'document') : 'Ready';
    collections = list.collections;
    showCollections();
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
    const remove = make('button', 'btn quiet', 'Remove');
    remove.setAttribute('aria-label', 'Remove ' + hit.id);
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
    head.append(make('span', '', hit.id), remove);
    const details = [hit.exact ? 'Same text' : 'Score ' + hit.score.toFixed(2)];
    if (hit.shared_words !== undefined && !hit.exact) details.push(Math.round(hit.shared_words * 100) + '% of words shared');
    if (hit.words !== undefined) details.push(Math.round(hit.words * 100) + '% of the wording');
    for (const [label, value] of Object.entries(hit.labels)) details.push(label + ': ' + [].concat(value).join(', '));
    const bar = make('div', 'bar');
    const fill = make('div');
    fill.style.width = Math.max(0, Math.min(1, hit.score)) * 100 + '%';
    bar.append(fill);
    box.append(head, make('p', '', hit.chunk), make('div', 'muted', details.join(' · ')), bar);
    parts.push(box);
  }
  $('results').replaceChildren(...parts);
}

$('collection').onchange = () => { showCollections(); $('results').replaceChildren(); };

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
  if (!name) return $('results').replaceChildren(make('p', 'muted', 'Add some text first.'));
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
