// demo client: talks to the Service Worker's /api/* (no wasm here).
const $ = (s) => document.querySelector(s);
const form = $('#form'), input = $('#input'), go = $('#go'),
      status = $('#status'), progress = $('#progress'),
      progressBar = progress.firstElementChild, results = $('#results'),
      dicSel = $('#dic'), nbestBox = $('#nbest');

// --- environment check + SW registration ---
const secure = location.protocol === 'https:' ||
               ['localhost', '127.0.0.1'].includes(location.hostname);
if (!('serviceWorker' in navigator) || !secure) {
  $('#env-error').hidden = false;
  go.disabled = true;
  window.swReady = Promise.resolve();
} else {
// Register RELATIVE to the demo page (/demo/): '../sw.js' resolves to the
// repo root in both root and sub-path (/mecab-wasm/) deployments; the SW
// scope ('../' vs the script URL) is the deployment root as well.
  window.swReady = navigator.serviceWorker.register('../sw.js', { scope: '../' })
  .then(async (reg) => {
    await navigator.serviceWorker.ready;      // SW is ACTIVE
    // On the FIRST visit the page itself is not controlled yet: requests
    // issued before clients.claim() takes effect bypass the SW and hit the
    // static server (api/* 404s as HTML there). Wait until this page is
    // actually controlled before making any api call. After a HARD reload
    // (ignoreCache) the document is uncontrolled permanently — ask the SW
    // to re-claim us (see sw.js message handler).
    if (!navigator.serviceWorker.controller) {
      const reg = await navigator.serviceWorker.getRegistration();
      reg && reg.active && reg.active.postMessage({ type: 'claim' });
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
        if (navigator.serviceWorker.controller) resolve();   // claim already landed
      });
    }
    return reg;
  })
  .catch((e) => { window.__swErr = String(e); });
  window.parseActive = false;
  navigator.serviceWorker.addEventListener('message', (e) => {
    // ignore late progress broadcasts that arrive after the parse resolved
    if (e.data?.type === 'progress' && window.parseActive) {
      const p = e.data.payload;
      progress.style.display = 'block';
      const pct = Math.min(100, Math.round((p.received || 0) / (p.totalBytes || 1) * 100));
      progressBar.style.width = pct + '%';
      status.textContent = `辞書ダウンロード中… ${pct}% (${p.file})`;
    }
  });
}

// --- dictionary list ---
async function loadDicts() {
  await window.swReady;
  try {
    const { dicts } = await (await fetch('../api/dicts')).json();
    dicSel.innerHTML = '';
    for (const d of dicts) {
      const o = document.createElement('option');
      o.value = d.name; o.textContent = d.name;
      dicSel.appendChild(o);
    }
  } catch (e) {
    status.innerHTML = `<span class="error">辞書一覧が取れません: ${escapeHtml(String(e.message||e))}</span>`;
  }
}
loadDicts();

// --- samples ---
document.querySelectorAll('.sample').forEach((b) =>
  b.addEventListener('click', () => { input.value = b.textContent; input.focus(); }));

// --- parse ---
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  go.disabled = true;
  results.innerHTML = '';
  const text = input.value;
  if (!text.trim()) {
    status.textContent = 'テキストを入力してください';
    go.disabled = false;
    return;
  }
  status.textContent = '初回ロード中…(ブラウザ内で解析エンジンと辞書を初期化します)';
  progress.style.display = 'none';
  window.parseActive = true;
  const t0 = performance.now();
  try {
    const body = { text, dic: dicSel.value };
    if (nbestBox.checked) body.n = 3;
    const res = await fetch('../api/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!(res.headers.get('content-type') || '').includes('json')) {
      throw new Error(`Service Worker が応答していません(${res.status})。ページを開き直してください`);
    }
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error?.message || res.statusText), data.error);
    const ms = Math.round(performance.now() - t0);
    progress.style.display = 'none';
    if (data.results) { renderNBest(data.results, ms); }
    else { const cnt = render(data.result, results); status.textContent = `${cnt}語・${ms}ms`; }
  } catch (err) {
    status.innerHTML = `<span class="error">エラー: ${escapeHtml(err.message || String(err))}</span>` +
      (err.retryable ? ' <button id="retry">再試行</button>' : '');
    const retry = document.getElementById('retry');
    if (retry) retry.addEventListener('click', () => form.requestSubmit());
  } finally {
    window.parseActive = false;
    go.disabled = false;
  }
});

// unidic-lite node-format-unidic columns:
// 0 表層形 1 読み(pron) 2 表記(orth) 3 見出し(lemma) 4 品詞(連結) 5 活用型 6 活用形 7 aType
const COLS = ['表層形', '読み', '表記', '見出し', '品詞', '活用型', '活用形'];
function render(raw, target) {
  const lines = raw.split('\n').filter((l) => l !== 'EOS' && l !== '');
  const table = document.createElement('table');
  table.innerHTML = `<thead><tr>${COLS.map((c) => `<th>${c}</th>`).join('')}</tr></thead>`;
  const tbody = document.createElement('tbody');
  lines.forEach((line) => {
    const cols = line.split('\t');
    const tr = document.createElement('tr');
    tr.className = 'surface';
    tr.tabIndex = 0;
    tr.setAttribute('aria-expanded', 'false');
    [0, 1, 2, 4, 6].forEach((i) => {
      const td = document.createElement('td');
      td.textContent = cols[i] || '';
      tr.appendChild(td);
    });
    const detail = document.createElement('tr');
    detail.className = 'detail';
    detail.hidden = true;
    const dtd = document.createElement('td');
    dtd.colSpan = COLS.length;
    dtd.textContent = '全フィールド: ' + cols.join(' | ');
    detail.appendChild(dtd);
    const toggle = () => {
      detail.hidden = !detail.hidden;
      tr.setAttribute('aria-expanded', String(!detail.hidden));
    };
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
    tbody.append(tr, detail);
  });
  table.appendChild(tbody);
  target.appendChild(table);
  return lines.length;
}

function renderNBest(raws, ms) {
  let total = 0;
  raws.forEach((raw, i) => {
    const holder = document.createElement('div');
    holder.className = 'nbest';
    const h = document.createElement('h3');
    h.textContent = `候補 ${i + 1}`;
    holder.appendChild(h);
    results.appendChild(holder);
    total += render(raw, holder);
  });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
