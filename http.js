import iconv from 'iconv-lite';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/126.0 Safari/537.36 2chmm-reader/1.0 (personal use)';

const cache = new Map();          // url -> { at, html }
const CACHE_MS = 5 * 60 * 1000;

// 相手サイトに連打しないための最小間隔（ホスト単位）
const lastHit = new Map();
const MIN_INTERVAL_MS = 1200;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function throttle(host) {
  const prev = lastHit.get(host) || 0;
  const wait = prev + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}

/** meta charset / Content-Type から文字コードを判定してデコードする */
function decode(buf, contentType) {
  const head = buf.subarray(0, 2048).toString('latin1');
  let charset =
    /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1] ||
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ||
    'utf-8';
  charset = charset.toLowerCase();
  if (charset === 'shift_jis' || charset === 'sjis' || charset === 'x-sjis') charset = 'cp932';
  if (charset === 'euc-jp') charset = 'eucjp';
  try {
    return iconv.decode(buf, charset);
  } catch {
    return buf.toString('utf-8');
  }
}

export async function fetchHtml(url, { useCache = true } = {}) {
  if (useCache) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.html;
  }

  const host = new URL(url).hostname;
  await throttle(host);

  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`取得に失敗しました (${res.status} ${res.statusText})`);

  const buf = Buffer.from(await res.arrayBuffer());
  const html = decode(buf, res.headers.get('content-type'));

  cache.set(url, { at: Date.now(), html });
  return html;
}

/** 最終URLも必要な場合はこちら */
export async function fetchPage(url) {
  const host = new URL(url).hostname;
  await throttle(host);
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`取得に失敗しました (${res.status} ${res.statusText})`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { html: decode(buf, res.headers.get('content-type')), finalUrl: res.url };
}
