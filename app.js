'use strict';

/* ============================================================
 * 状態
 * ============================================================ */
const S = {
  cat: 'arrival',
  items: [],
  queue: [],          // { title, url, site, blocks?, done }
  qi: -1,             // 再生中の記事インデックス
  bi: -1,             // 再生中のブロックインデックス
  chunks: [],         // 現ブロックを読み上げ単位に割ったもの
  ci: 0,
  playing: false,
  voices: [],
};

const $ = (id) => document.getElementById(id);
const synth = window.speechSynthesis;

const PREF_KEYS = ['rate', 'pitch', 'voiceURI', 'pauseOnMedia', 'autoShowImages', 'autoNext', 'q', 'ng'];

/* ============================================================
 * 設定の保存 / 復元
 * ============================================================ */
function loadPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem('2chmm-reader') || '{}'); } catch {}
  if (p.rate) { $('rate').value = p.rate; $('rateOut').value = p.rate; }
  if (p.pitch) { $('pitch').value = p.pitch; $('pitchOut').value = p.pitch; }
  ['pauseOnMedia', 'autoShowImages', 'autoNext'].forEach((k) => {
    if (k in p) $(k).checked = p[k];
  });
  if (p.q) $('q').value = p.q;
  if (p.ng) $('ng').value = p.ng;
  return p;
}
function savePrefs() {
  const p = {
    rate: $('rate').value, pitch: $('pitch').value, voiceURI: $('voice').value,
    pauseOnMedia: $('pauseOnMedia').checked,
    autoShowImages: $('autoShowImages').checked,
    autoNext: $('autoNext').checked,
    q: $('q').value, ng: $('ng').value,
  };
  localStorage.setItem('2chmm-reader', JSON.stringify(p));
}
const prefs = loadPrefs();

/* ============================================================
 * 音声（日本語の声を優先して並べる）
 * ============================================================ */
function fillVoices() {
  S.voices = synth.getVoices();
  const ja = S.voices.filter((v) => /^ja/i.test(v.lang));
  const rest = S.voices.filter((v) => !/^ja/i.test(v.lang));
  const sel = $('voice');
  sel.innerHTML = '';
  [...ja, ...rest].forEach((v) => {
    const o = document.createElement('option');
    o.value = v.voiceURI;
    o.textContent = `${v.name} (${v.lang})`;
    sel.appendChild(o);
  });
  if (prefs.voiceURI && [...sel.options].some((o) => o.value === prefs.voiceURI)) {
    sel.value = prefs.voiceURI;
  } else if (ja[0]) {
    sel.value = ja[0].voiceURI;
  }
}
fillVoices();
synth.onvoiceschanged = fillVoices;

/* ============================================================
 * 記事一覧
 * ============================================================ */
async function loadCategories() {
  const cats = await (await fetch('/api/categories')).json();
  const wrap = $('cats');
  wrap.innerHTML = '';
  cats.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'cat';
    b.textContent = c.label;
    b.setAttribute('aria-pressed', c.key === S.cat);
    b.onclick = () => { S.cat = c.key; loadFeed(); [...wrap.children].forEach((x) => x.setAttribute('aria-pressed', x === b)); };
    wrap.appendChild(b);
  });
}

async function loadFeed() {
  $('listCount').textContent = '読み込み中…';
  $('list').innerHTML = '';
  try {
    const feed = await (await fetch(`/api/feed?page=${encodeURIComponent(S.cat)}`)).json();
    if (feed.error) throw new Error(feed.detail || feed.error);
    S.items = feed.items;
    renderList();
  } catch (e) {
    $('listCount').textContent = '';
    $('list').innerHTML = `<li class="err">一覧を取得できませんでした（${e.message}）。サーバーが動いているか確認してください。</li>`;
  }
}

function matches(item) {
  const q = $('q').value.trim();
  const ng = $('ng').value.trim();
  const hay = (item.title + ' ' + item.site).toLowerCase();
  if (ng && ng.split(/\s+/).some((w) => w && hay.includes(w.toLowerCase()))) return false;
  if (!q) return true;
  return q.split(/\s+/).some((w) => w && hay.includes(w.toLowerCase()));
}

function renderList() {
  const list = $('list');
  list.innerHTML = '';
  const shown = S.items.filter(matches);
  $('listCount').textContent = `${shown.length} / ${S.items.length} 件`;

  shown.forEach((it) => {
    const li = document.createElement('li');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.url = it.url;
    cb.onchange = updateAddBtn;

    const wrap = document.createElement('div');
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = it.title;
    t.title = 'クリックですぐ再生';
    t.onclick = () => { enqueue([it]); startAt(S.queue.length - 1); };

    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = `<span class="src">${esc(it.site)}</span><span>${esc(it.age || '')}</span>`;

    wrap.append(t, meta);
    li.append(cb, wrap);
    list.appendChild(li);
  });
  updateAddBtn();
}

function updateAddBtn() {
  const n = document.querySelectorAll('#list input:checked').length;
  const b = $('addSelected');
  b.disabled = n === 0;
  b.textContent = n ? `キューに追加 (${n})` : 'キューに追加';
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ============================================================
 * キュー
 * ============================================================ */
function enqueue(items) {
  items.forEach((it) => {
    if (S.queue.some((q) => q.url === it.url)) return;
    S.queue.push({ title: it.title, url: it.url, site: it.site, blocks: null, done: false });
  });
  renderQueue();
}

function renderQueue() {
  const ol = $('queue');
  ol.innerHTML = '';
  if (!S.queue.length) {
    ol.innerHTML = '<li class="empty">キューは空です</li>';
    return;
  }
  S.queue.forEach((q, i) => {
    const li = document.createElement('li');
    if (q.done) li.classList.add('done');
    if (i === S.qi) li.classList.add('current');
    li.innerHTML = `<span class="idx">${String(i + 1).padStart(2, '0')}</span>
                    <span class="qt">${esc(q.title)}</span>`;
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '×'; x.title = 'キューから外す';
    x.onclick = (e) => { e.stopPropagation(); S.queue.splice(i, 1); if (S.qi >= i) S.qi--; renderQueue(); };
    li.appendChild(x);
    li.onclick = () => startAt(i);
    ol.appendChild(li);
  });
}

/* ============================================================
 * 本文の描画
 * ============================================================ */
const proxied = (u) => '/api/media?url=' + encodeURIComponent(u);

function renderBody(article) {
  const body = $('body');
  body.innerHTML = '';
  $('nowSite').textContent = article.site;
  $('nowTitle').textContent = article.title;

  article.blocks.forEach((b, i) => {
    if (b.type === 'text') {
      const p = document.createElement('p');
      p.className = 'blk';
      p.id = 'blk' + i;
      p.textContent = b.display;
      p.onclick = () => { S.bi = i - 1; nextBlock(); };
      body.appendChild(p);
      return;
    }

    const box = document.createElement('div');
    box.className = 'media';
    box.id = 'blk' + i;

    if (b.type === 'image') {
      box.innerHTML = `<span class="media-tag">画像</span>`;
      const btn = document.createElement('button');
      btn.textContent = '画像を表示';
      const show = () => {
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = b.alt || '記事内の画像';
        img.src = proxied(b.src);
        img.onerror = () => { img.src = b.src; };   // プロキシが失敗したら直リンクで再試行
        btn.replaceWith(img);
      };
      btn.onclick = show;
      box.appendChild(btn);
      if ($('autoShowImages').checked) queueMicrotask(show);
    } else {
      box.innerHTML = `<span class="media-tag vid">動画</span>`;
      const btn = document.createElement('button');
      btn.className = 'vplay';
      btn.textContent = '▶ 再生';
      btn.onclick = () => {
        pause();                                   // 音がかぶるので読み上げを止める
        let el;
        if (b.provider === 'file') {
          el = document.createElement('video');
          el.controls = true; el.autoplay = true;
          el.src = proxied(b.src);
          if (b.poster) el.poster = proxied(b.poster);
        } else if (b.provider === 'tweet') {
          el = document.createElement('a');
          el.className = 'tw'; el.href = b.embed; el.target = '_blank'; el.rel = 'noopener';
          el.textContent = 'X（Twitter）で開く →';
        } else {
          el = document.createElement('iframe');
          el.src = b.embed + (b.provider === 'youtube' ? '?autoplay=1' : '');
          el.allow = 'autoplay; encrypted-media; picture-in-picture';
          el.allowFullscreen = true;
        }
        btn.replaceWith(el);
      };
      box.appendChild(btn);
      if (b.provider === 'youtube' && b.thumb) {
        const th = document.createElement('img');
        th.src = b.thumb; th.alt = '動画のサムネイル'; th.loading = 'lazy';
        box.appendChild(th);
      }
    }
    body.appendChild(box);
  });
}

function highlight(i) {
  document.querySelectorAll('.blk, .media').forEach((el, idx) => {
    el.classList.toggle('active', idx === i);
    el.classList.toggle('read', idx < i);
  });
  const el = $('blk' + i);
  if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });

  const total = S.queue[S.qi]?.blocks?.length || 1;
  $('railFill').style.height = Math.round(((i + 1) / total) * 100) + '%';
}

/* ============================================================
 * 読み上げ
 * ============================================================ */

// Chrome は 1 発話が長いと途中で止まるので、句点で 150 字程度に割る
function splitForSpeech(text) {
  const out = [];
  let cur = '';
  for (const seg of text.split(/(?<=[。！？\n])/)) {
    if ((cur + seg).length > 150 && cur) { out.push(cur); cur = ''; }
    cur += seg;
  }
  if (cur.trim()) out.push(cur);
  return out.length ? out : [text];
}

function speak(text, onEnd) {
  const u = new SpeechSynthesisUtterance(text);
  const v = S.voices.find((x) => x.voiceURI === $('voice').value);
  if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'ja-JP'; }
  u.rate = parseFloat($('rate').value);
  u.pitch = parseFloat($('pitch').value);
  u.onend = onEnd;
  u.onerror = onEnd;
  synth.speak(u);
}

// Chrome の「15秒で止まる」対策
setInterval(() => {
  if (S.playing && synth.speaking && !synth.paused) { synth.pause(); synth.resume(); }
}, 9000);

async function startAt(i) {
  stop();
  S.qi = i;
  S.bi = -1;
  const q = S.queue[i];
  if (!q) return;
  renderQueue();

  if (!q.blocks) {
    $('nowSite').textContent = q.site;
    $('nowTitle').textContent = q.title;
    $('nowLine').textContent = '本文を取得しています…';
    try {
      const a = await (await fetch('/api/article?url=' + encodeURIComponent(q.url))).json();
      if (a.error) throw new Error(a.detail || a.error);
      q.blocks = a.blocks;
      q.site = a.site;
      q.article = a;
    } catch (e) {
      $('nowLine').textContent = `本文を取得できませんでした（${e.message}）`;
      return;
    }
  }
  renderBody(q.article || { title: q.title, site: q.site, blocks: q.blocks });

  if (!q.blocks.length) {
    $('nowLine').textContent = '読み上げられる本文が見つかりませんでした';
    return;
  }
  S.playing = true;
  $('playPause').textContent = '❙❙';
  nextBlock();
}

function nextBlock() {
  synth.cancel();
  const q = S.queue[S.qi];
  if (!q) return;

  S.bi++;
  if (S.bi >= q.blocks.length) return finishArticle();

  const b = q.blocks[S.bi];
  highlight(S.bi);

  if (b.type !== 'text') {
    // 画像・動画に来たら、その旨を告げてボタンの前で待つ
    const label = b.type === 'image' ? 'ここに画像があります' : 'ここに動画があります';
    $('nowLine').textContent = label;
    $('nowLine').classList.remove('speaking');
    if ($('pauseOnMedia').checked) {
      S.playing = false;
      $('playPause').textContent = '▶';
      speak(label, () => {});
    } else {
      speak(label, () => { if (S.playing) nextBlock(); });
    }
    return;
  }

  S.chunks = splitForSpeech(b.speech);
  S.ci = 0;
  speakChunk();
}

function speakChunk() {
  if (!S.playing) return;
  if (S.ci >= S.chunks.length) return nextBlock();
  const text = S.chunks[S.ci];
  $('nowLine').textContent = text.trim();
  $('nowLine').classList.add('speaking');
  speak(text, () => { S.ci++; if (S.playing) speakChunk(); });
}

function prevBlock() {
  synth.cancel();
  S.bi = Math.max(-1, S.bi - 2);
  nextBlock();
}

function finishArticle() {
  const q = S.queue[S.qi];
  if (q) q.done = true;
  renderQueue();
  $('nowLine').textContent = '記事を読み終わりました';
  $('nowLine').classList.remove('speaking');
  if ($('autoNext').checked) {
    const next = S.queue.findIndex((x, i) => i > S.qi && !x.done);
    if (next !== -1) return startAt(next);
  }
  S.playing = false;
  $('playPause').textContent = '▶';
}

function pause() {
  S.playing = false;
  synth.cancel();
  $('playPause').textContent = '▶';
  $('nowLine').classList.remove('speaking');
}

function resume() {
  if (S.qi < 0) {
    if (S.queue.length) return startAt(0);
    return;
  }
  S.playing = true;
  $('playPause').textContent = '❙❙';
  // 中断した位置から読み直す
  S.bi--;
  nextBlock();
}

function stop() {
  S.playing = false;
  synth.cancel();
  $('playPause').textContent = '▶';
  $('railFill').style.height = '0%';
}

/* ============================================================
 * イベント配線
 * ============================================================ */
$('settingsBtn').onclick = (e) => {
  const s = $('settings');
  s.hidden = !s.hidden;
  e.target.setAttribute('aria-expanded', String(!s.hidden));
};
$('reload').onclick = loadFeed;
$('q').oninput = () => { renderList(); savePrefs(); };
$('ng').oninput = () => { renderList(); savePrefs(); };
$('rate').oninput = (e) => { $('rateOut').value = e.target.value; savePrefs(); };
$('pitch').oninput = (e) => { $('pitchOut').value = e.target.value; savePrefs(); };
$('voice').onchange = savePrefs;
['pauseOnMedia', 'autoShowImages', 'autoNext'].forEach((k) => { $(k).onchange = savePrefs; });

$('addSelected').onclick = () => {
  const urls = [...document.querySelectorAll('#list input:checked')].map((c) => c.dataset.url);
  enqueue(S.items.filter((i) => urls.includes(i.url)));
  document.querySelectorAll('#list input:checked').forEach((c) => { c.checked = false; });
  updateAddBtn();
};
$('clearQueue').onclick = () => { stop(); S.queue = []; S.qi = -1; renderQueue(); $('body').innerHTML = ''; };
$('playPause').onclick = () => (S.playing ? pause() : resume());
$('nextBlock').onclick = () => { if (S.qi >= 0) { S.playing = true; $('playPause').textContent = '❙❙'; nextBlock(); } };
$('prevBlock').onclick = () => { if (S.qi >= 0) { S.playing = true; $('playPause').textContent = '❙❙'; prevBlock(); } };
$('nextArticle').onclick = () => { const n = S.qi + 1; if (S.queue[n]) startAt(n); };
$('stop').onclick = stop;

// スペースで再生 / 一時停止（入力欄にいるときを除く）
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
    e.preventDefault();
    S.playing ? pause() : resume();
  }
});
window.addEventListener('beforeunload', () => synth.cancel());

/* 起動 */
renderQueue();
loadCategories().then(loadFeed);
