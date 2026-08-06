import { parseArticle, toSpeech } from './lib/extract.js';

// livedoor 系まとめブログを模した構造のサンプル
const html = `<!DOCTYPE html><html><head>
<meta property="og:title" content="【画像】サンプル記事のタイトル">
</head><body>
<header><nav><a href="/">トップ</a></nav></header>
<div class="article-body-inner">
  <div class="t_h">1: 名無しさん@お腹いっぱい 2026/08/05(火) 12:00:01.23 ID:abc123XY</div>
  <div class="t_b">これはテスト用の一段落目ですｗｗｗｗｗｗ 詳しくはこちら http://example.com/foo</div>
  <div class="t_b">
    ＿人人人人＿<br>
    ＞ 突然のAA ＜<br>
    ￣Y^Y^Y^Y￣
  </div>
  <a href="https://img.example.com/full.jpg"><img src="https://livedoor.blogimg.jp/test/imgs/a/b/photo1.jpg" width="600" height="400" alt="写真1"></a>
  <div class="t_b">&gt;&gt;1 画像のあとに続く段落です。二文目もあります！！！！</div>
  <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" width="560" height="315"></iframe>
  <div class="t_b">動画のあとの最後の段落。</div>
  <img src="https://parts.blog.example.com/icon_logo.gif" width="16" height="16">
  <video src="https://example.com/clip.mp4" poster="https://example.com/p.jpg"></video>
</div>
<div class="related"><a href="/x">関連記事これは読まない</a></div>
<footer>フッターも読まない</footer>
</body></html>`;

const a = parseArticle(html, 'https://example-matome.com/archives/1.html');

console.log('タイトル:', a.title);
console.log('統計:', a.stats);
console.log('--- ブロック ---');
a.blocks.forEach((b, i) => {
  if (b.type === 'text') {
    console.log(`[${i}] text   : ${JSON.stringify(b.speech)}`);
  } else if (b.type === 'image') {
    console.log(`[${i}] image  : ${b.src}`);
  } else {
    console.log(`[${i}] video  : ${b.provider} ${b.embed || b.src}`);
  }
});

console.log('\n--- 読み上げ整形の確認 ---');
[
  '1: 名無しさん 2026/08/05(火) 12:00:01.23 ID:abc これマジかよｗｗｗｗｗ',
  '>>5 それな！！！！！ http://example.com/a',
  'ほんとそう思う(´・ω・｀)',
].forEach((s) => console.log(JSON.stringify(s), '→', JSON.stringify(toSpeech(s))));
