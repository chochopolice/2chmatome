import * as cheerio from 'cheerio';
import { fetchPage } from './http.js';

/* ------------------------------------------------------------------ *
 * 本文コンテナの特定
 * ------------------------------------------------------------------ */

// まとめブログでよく使われるテンプレの本文セレクタ（livedoor / FC2 / WordPress 他）
const BODY_SELECTORS = [
  '.article-body-inner', '.article-body-more', '.article-body',
  '#article-contents', '.articleBody', '.article_body',
  '.entry_body', '.entry-content', '.entry-body', '.entry_text',
  '.main-contents', '.mainmore', '.t_b', '#blog_body',
  'article .content', 'article', 'main',
];

// 広告・SNS・関連記事など、本文に見えるが読ませたくない要素
const JUNK = [
  'script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside', 'form',
  '.ad', '.ads', '.adsbygoogle', '[id*="ad-"]', '[class*="banner"]',
  '[class*="share"]', '[class*="sns"]', '[class*="related"]', '[class*="recommend"]',
  '[class*="ranking"]', '[class*="popular"]', '[class*="comment"]',
  '[class*="breadcrumb"]', '[class*="pager"]', '[class*="tag"]',
  '.amazonjs', '.rakuten', 'ins',
].join(',');

function pickBody($) {
  for (const sel of BODY_SELECTORS) {
    const $c = $(sel).first();
    if ($c.length && $c.text().replace(/\s/g, '').length > 200) return $c;
  }
  // フォールバック: リンク密度が低くテキスト量の多いブロックを選ぶ
  let best = null, bestScore = 0;
  $('div, section, td').each((_, el) => {
    const $el = $(el);
    const len = $el.text().replace(/\s/g, '').length;
    if (len < 300) return;
    const linkLen = $el.find('a').text().replace(/\s/g, '').length;
    const score = len * (1 - Math.min(linkLen / len, 0.9)) / Math.sqrt($el.find('div').length + 1);
    if (score > bestScore) { bestScore = score; best = $el; }
  });
  return best || $('body');
}

/* ------------------------------------------------------------------ *
 * 読み上げ用テキストの整形
 * ------------------------------------------------------------------ */

/**
 * AA（アスキーアート）判定。
 * 記号を数えるより「読める文字がどれだけ入っているか」で見たほうが取りこぼしが少ない。
 * ひらがな・カタカナ・漢字・英数字の比率が低い行は読み上げから外す。
 */
function isAsciiArt(line) {
  if (line.length < 5) return false;
  const hasKana = /[ぁ-ん]/.test(line);

  // 「＿人人人人＿」「￣Y^Y^Y^Y￣」のような、漢字や英字で組まれたAAを拾う
  if (!hasKana) {
    if (/(.)\1{3,}/.test(line)) return true;              // 同じ文字が4つ以上続く
    if (/[\^Y]{4,}/i.test(line)) return true;             // Y^Y^Y^Y
    if (/^[＿￣_‾]|[＿￣_‾]$/.test(line)) return true;     // 上下の囲み線
  }

  const readable = line.match(/[ぁ-んァ-ヴー一-龠a-zA-Z0-9。、！？]/g)?.length || 0;
  return readable / line.length < 0.35;
}

/** 画面表示はそのまま、読み上げ用に別テキストを作る */
export function toSpeech(raw) {
  let s = raw;

  s = s.replace(/https?:\/\/\S+/g, '');                       // URL
  s = s.replace(/ID:[\w\/+.]+/gi, '');                        // ID
  s = s.replace(/>>\s?\d+(-\d+)?/g, '');                      // 安価
  s = s.replace(/[ｗwWＷ]{3,}/g, '、');                        // 草
  s = s.replace(/[（(][^）)]{0,20}[ﾟ°´｀▽∀ω・´｀][^）)]{0,20}[）)]/g, ''); // 顔文字
  s = s.replace(/[!?！？]{2,}/g, '！');
  s = s.replace(/[〜～ー]{3,}/g, 'ー');
  s = s.replace(/[…・]{3,}/g, '…');
  s = s.replace(/[\u2500-\u257F\u25A0-\u25FF]/g, '');          // 罫線・図形

  // 「1: 名無しさん@1周年 2026/08/05(火) 12:00:00.00」→「1番、」
  // 名前と日付を毎レス読まれると耳が持たないので、行頭ヘッダはまるごと落とす。
  // 時刻の直後で切る。同じ行に本文が続くテンプレもあるので、行末までは消さない。
  s = s.replace(/^[ \t]*(\d{1,4})[ \t]*[:：].*?\d{1,2}:\d{2}:\d{2}(\.\d+)?[ \t]*/gm, '$1番、');
  // 時刻が無いテンプレ向け（コテハンや「名無し」で終わるヘッダ）
  s = s.replace(/^[ \t]*(\d{1,4})[ \t]*[:：][^\n]{0,30}?(名無し|VIP民|風吹けば名無し)[^\n]{0,20}?[ \t]*/gm, '$1番、');

  s = s.replace(/[^\S\n]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return s;
}

function cleanLines(text) {
  return text
    .split(/\n+/)
    .map((l) => l.replace(/[^\S\n]+/g, ' ').trim())
    .filter((l) => l && !isAsciiArt(l))
    .join('\n');
}

/* ------------------------------------------------------------------ *
 * メディア判定
 * ------------------------------------------------------------------ */

const ICON_HINT = /(icon|logo|avatar|blank|spacer|badge|button|emoji|bar\.gif|1x1|pixel|banner|ad[-_.])/i;

function absUrl(src, base) {
  try { return new URL(src, base).toString(); } catch { return null; }
}

function videoFromIframe(src) {
  if (!src) return null;
  if (/youtube(-nocookie)?\.com|youtu\.be/.test(src)) {
    const id = /(?:embed\/|v=|youtu\.be\/)([\w-]{11})/.exec(src)?.[1];
    return id ? { provider: 'youtube', embed: `https://www.youtube.com/embed/${id}`, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } : null;
  }
  if (/nicovideo\.jp|nicovideo\.net/.test(src)) return { provider: 'niconico', embed: src };
  if (/player\.twitch\.tv|streamable\.com|dailymotion\.com|vimeo\.com/.test(src)) return { provider: 'embed', embed: src };
  if (/(twitter|x)\.com|platform\.twitter/.test(src)) return { provider: 'twitter', embed: src };
  return null;
}

/* ------------------------------------------------------------------ *
 * 本文のブロック化
 * ------------------------------------------------------------------ */

/**
 * 本文を上から順に読んで、text / image / video のブロック列にする。
 * 順序を保つことで「読み上げがここまで来たら画像ボタンを出す」が成立する。
 */
function toBlocks($, $body, baseUrl) {
  const blocks = [];
  const seenMedia = new Set();
  let textBuf = [];

  const flush = () => {
    if (!textBuf.length) return;
    const display = cleanLines(textBuf.join('\n'));
    textBuf = [];
    if (!display) return;
    const speech = toSpeech(display);
    if (speech.replace(/[\s、。]/g, '').length < 2) return;
    blocks.push({ type: 'text', display, speech });
  };

  const walk = (node) => {
    if (node.type === 'text') {
      const t = node.data;
      if (t && t.trim()) textBuf.push(t);
      return;
    }
    if (node.type !== 'tag') return;

    const $n = $(node);
    const tag = node.tagName.toLowerCase();

    if (tag === 'br') { textBuf.push('\n'); return; }

    // --- 画像 ---
    if (tag === 'img') {
      const src = absUrl($n.attr('src') || $n.attr('data-src') || $n.attr('data-original'), baseUrl);
      const w = parseInt($n.attr('width') || '0', 10);
      const h = parseInt($n.attr('height') || '0', 10);
      if (!src || ICON_HINT.test(src) || (w && w < 80) || (h && h < 80)) return;
      if (seenMedia.has(src)) return;
      seenMedia.add(src);
      flush();
      const link = $n.closest('a').attr('href');
      blocks.push({
        type: 'image',
        src,
        full: absUrl(link, baseUrl) || src,
        alt: ($n.attr('alt') || '').trim(),
      });
      return;
    }

    // --- 動画（iframe埋め込み） ---
    if (tag === 'iframe') {
      const v = videoFromIframe($n.attr('src') || $n.attr('data-src'));
      if (!v || seenMedia.has(v.embed)) return;
      seenMedia.add(v.embed);
      flush();
      blocks.push({ type: 'video', ...v });
      return;
    }

    // --- 動画（videoタグ / gifv） ---
    if (tag === 'video') {
      const src = absUrl($n.attr('src') || $n.find('source').first().attr('src'), baseUrl);
      if (!src || seenMedia.has(src)) return;
      seenMedia.add(src);
      flush();
      blocks.push({ type: 'video', provider: 'file', src, poster: absUrl($n.attr('poster'), baseUrl) });
      return;
    }

    // --- Twitter/X 埋め込み ---
    if (tag === 'blockquote' && /twitter-tweet/.test($n.attr('class') || '')) {
      const link = $n.find('a[href*="twitter.com"], a[href*="x.com"]').last().attr('href');
      if (link && !seenMedia.has(link)) {
        seenMedia.add(link);
        flush();
        blocks.push({ type: 'video', provider: 'tweet', embed: link, text: cleanLines($n.text()) });
        return;
      }
    }

    // ブロック要素は前後で区切る
    const isBlock = /^(p|div|li|tr|dd|dt|h[1-6]|blockquote|section|table)$/.test(tag);
    if (isBlock) textBuf.push('\n');
    node.children?.forEach(walk);
    if (isBlock) textBuf.push('\n');
  };

  $body.contents().each((_, n) => walk(n));
  flush();
  return blocks;
}

/* ------------------------------------------------------------------ *
 * 公開関数
 * ------------------------------------------------------------------ */

export async function extractArticle(url) {
  const { html, finalUrl } = await fetchPage(url);
  return parseArticle(html, finalUrl);
}

/** HTML文字列から直接ブロックを組み立てる（テスト・再利用用） */
export function parseArticle(html, finalUrl) {
  const $ = cheerio.load(html);

  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    $('title').text().trim();

  const $body = pickBody($);
  $body.find(JUNK).remove();

  const blocks = toBlocks($, $body, finalUrl);

  // 極端に短い断片をひとつ前のテキストに寄せて、読み上げのブツ切りを減らす
  const merged = [];
  for (const b of blocks) {
    const prev = merged[merged.length - 1];
    if (b.type === 'text' && prev?.type === 'text' && prev.speech.length < 30) {
      prev.display += '\n' + b.display;
      prev.speech += ' ' + b.speech;
    } else {
      merged.push(b);
    }
  }

  return {
    url: finalUrl,
    title,
    site: new URL(finalUrl).hostname,
    blocks: merged,
    stats: {
      text: merged.filter((b) => b.type === 'text').length,
      image: merged.filter((b) => b.type === 'image').length,
      video: merged.filter((b) => b.type === 'video').length,
      chars: merged.reduce((n, b) => n + (b.speech?.length || 0), 0),
    },
  };
}
