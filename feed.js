import * as cheerio from 'cheerio';
import { fetchHtml } from './http.js';

const BASE = 'https://2chmm.com';

// 2chmm.com のページ種別
export const FEED_PAGES = {
  arrival:   { path: '/arrival.html',   label: '更新順' },
  top:       { path: '/',               label: 'サイト別' },
  shuffle:   { path: '/shuffle.html',   label: 'シャッフル' },
  allpost:   { path: '/allpost.html',   label: '全サイト更新順' },
  '2ch':     { path: '/2ch/',           label: 'ネタ速報' },
  life:      { path: '/life/',          label: '生活' },
  hobby:     { path: '/hobby/',         label: '趣味' },
  anime:     { path: '/anime/',         label: '漫画アニメ' },
  game:      { path: '/game/',          label: 'ゲーム' },
  science:   { path: '/science/',       label: '雑学' },
  money:     { path: '/money/',         label: 'マネー' },
  overseas:  { path: '/overseas/',      label: '海外' },
  baseball:  { path: '/baseball/',      label: '野球' },
  soccer:    { path: '/soccer/',        label: 'サッカー' },
  entertainment: { path: '/entertainment/', label: 'エンタメ' },
};

// 一覧に混ざるノイズ（共有ボタン・カテゴリナビ・アンテナ内部リンク）を落とす
const SKIP_HOSTS = /(^|\.)(x\.com|twitter\.com|b\.hatena\.ne\.jp|facebook\.com|line\.me|2chmm\.com|kaigaimm\.com|okanemm\.com)$/i;
const SKIP_TITLE = /^(前日|翌日|設定|about|ピックアップブログ|サイト別|更新順|ゆっくり|シャッフル|全サイト更新順)$/;

/**
 * livedoor のリダイレクタ（blog.livedoor.com/matomeportal/r?...&url=本来のURL）から
 * 実体URLを取り出す。トラッキング経由を避けてブログ本体を直接叩くため。
 */
function unwrapUrl(raw) {
  try {
    const u = new URL(raw, BASE);
    const inner = u.searchParams.get('url');
    if (inner && /^https?:\/\//.test(inner)) return inner;
    // 2chmm.com/r/123456 形式は最終URLが不明なのでそのまま返す（サーバ側でリダイレクト追跡）
    return u.toString();
  } catch {
    return null;
  }
}

function normalizeTime(text) {
  const t = (text || '').trim();
  return /^(\d+分前|\d+時間前|\d+日前|\d{1,2}\/\d{1,2}|\d{1,2}:\d{2})$/.test(t) ? t : '';
}

/** 「◯分前」表記を分に直して並べ替えに使う */
export function ageToMinutes(t) {
  const m = /^(\d+)分前$/.exec(t);      if (m) return +m[1];
  const h = /^(\d+)時間前$/.exec(t);    if (h) return +h[1] * 60;
  const d = /^(\d+)日前$/.exec(t);      if (d) return +d[1] * 1440;
  return 99999;
}

/**
 * 一覧ページから記事エントリを抽出する。
 * 2chmm はブログ単位のブロック（見出し + 記事リンク）で構成されているので、
 * 直近の見出しをサイト名として引き継ぐ。
 */
export async function fetchFeed(pageKey = 'arrival') {
  const page = FEED_PAGES[pageKey] || FEED_PAGES.arrival;
  const html = await fetchHtml(BASE + page.path);
  const $ = cheerio.load(html);

  const items = [];
  const seen = new Set();
  let currentSite = '';

  $('h1, h2, h3, h4, li, a').each((_, el) => {
    const $el = $(el);
    const tag = el.tagName?.toLowerCase();

    if (tag && /^h[1-4]$/.test(tag)) {
      const t = $el.text().trim();
      if (t && !SKIP_TITLE.test(t)) currentSite = t;
      return;
    }

    const $a = tag === 'a' ? $el : $el.find('a').first();
    const href = $a.attr('href');
    if (!href) return;

    // 画像だけのリンク（共有ボタン）は除外
    const title = $a.text().replace(/\s+/g, ' ').trim();
    if (!title || title.length < 4 || SKIP_TITLE.test(title)) return;

    const url = unwrapUrl(href);
    if (!url) return;
    let host;
    try { host = new URL(url).hostname; } catch { return; }
    if (SKIP_HOSTS.test(host) && !/^https?:\/\/2chmm\.com\/r\//.test(url)) return;

    if (seen.has(url)) return;
    seen.add(url);

    // 直前のテキストノード（「◯分前」）を拾う
    const prevText = $el.prev().text?.().trim() || $a.parent().prev().text?.().trim() || '';

    items.push({
      title,
      url,
      site: currentSite || host,
      host,
      age: normalizeTime(prevText),
    });
  });

  return { page: page.label, key: pageKey, count: items.length, items };
}
