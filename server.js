import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchFeed, FEED_PAGES, ageToMinutes } from './lib/feed.js';
import { extractArticle } from './lib/extract.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 5173;

app.use(express.static(path.join(__dirname, 'public')));

/** カテゴリ一覧 */
app.get('/api/categories', (_req, res) => {
  res.json(Object.entries(FEED_PAGES).map(([key, v]) => ({ key, label: v.label })));
});

/** 記事一覧 */
app.get('/api/feed', async (req, res) => {
  try {
    const feed = await fetchFeed(req.query.page || 'arrival');
    feed.items.sort((a, b) => ageToMinutes(a.age) - ageToMinutes(b.age));
    res.json(feed);
  } catch (e) {
    res.status(502).json({ error: '一覧を取得できませんでした', detail: e.message });
  }
});

/** 記事本文（テキスト・画像・動画のブロック列） */
app.get('/api/article', async (req, res) => {
  const url = req.query.url;
  if (!/^https?:\/\//.test(url || '')) {
    return res.status(400).json({ error: 'url パラメータが必要です' });
  }
  try {
    res.json(await extractArticle(url));
  } catch (e) {
    res.status(502).json({ error: '本文を取得できませんでした', detail: e.message });
  }
});

/**
 * 画像プロキシ。まとめブログの画像はリファラ制限で直接表示できないことがあるため、
 * サーバー経由で取り直す。画像・動画ファイル以外は通さない。
 */
app.get('/api/media', async (req, res) => {
  const url = req.query.url;
  if (!/^https?:\/\//.test(url || '')) return res.status(400).end();
  try {
    const upstream = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 2chmm-reader/1.0', Referer: new URL(url).origin + '/' },
      signal: AbortSignal.timeout(15000),
    });
    const type = upstream.headers.get('content-type') || '';
    if (!/^(image|video)\//.test(type)) return res.status(415).end();
    res.set('Content-Type', type);
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.status(502).end();
  }
});

app.listen(PORT, () => {
  console.log(`\n  2chmm リーダーを起動しました → http://localhost:${PORT}\n`);
});
