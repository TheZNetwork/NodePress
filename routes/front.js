import { db, getOption } from '../lib/db.js';
import { route } from '../lib/router.js';
import { esc, autop, fmtDateTime, stripTags } from '../lib/util.js';
import { frontLayout, postCard, pager } from '../lib/views.js';

const POST_COLS = `p.id, p.title, p.slug, p.content, p.excerpt, p.created_at, u.display_name AS author`;

function attachCats(posts) {
  const q = db.prepare('SELECT c.name, c.slug FROM categories c JOIN post_categories pc ON pc.category_id=c.id WHERE pc.post_id=?');
  for (const p of posts) p.cats = q.all(p.id);
  return posts;
}

function listing(ctx, { where = '', args = [], base, title, heading = '' }) {
  const per = Math.max(1, Number(getOption('posts_per_page', '5')) || 5);
  const page = Math.max(1, parseInt(ctx.url.searchParams.get('page')) || 1);
  const from = `FROM posts p LEFT JOIN users u ON u.id=p.author_id ${where.includes('pc.') ? 'JOIN post_categories pc ON pc.post_id=p.id' : ''}
                WHERE p.type='post' AND p.status='publish' ${where}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...args).n;
  const posts = attachCats(db.prepare(`SELECT ${POST_COLS} ${from} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per));
  const body = `${heading}${posts.map((p) => postCard(p)).join('') || '<p>표시할 글이 없습니다.</p>'}${pager(base, page, Math.ceil(total / per))}`;
  return ctx.html(frontLayout(ctx, { title, body }));
}

route('GET', '/', (ctx) => listing(ctx, { base: '/' }));

route('GET', '/category/:slug', (ctx) => {
  const cat = db.prepare('SELECT * FROM categories WHERE slug=?').get(ctx.params.slug);
  if (!cat) return notFoundPage(ctx);
  return listing(ctx, {
    where: 'AND pc.category_id = ?', args: [cat.id],
    base: `/category/${encodeURIComponent(cat.slug)}`, title: cat.name,
    heading: `<h1 class="archive-title">카테고리: ${esc(cat.name)}</h1>`,
  });
});

route('GET', '/search', (ctx) => {
  const s = (ctx.url.searchParams.get('s') || '').trim().slice(0, 100);
  if (!s) return ctx.redirect('/');
  const like = `%${s.replace(/[\\%_]/g, '\\$&')}%`;
  return listing(ctx, {
    where: "AND (p.title LIKE ? ESCAPE '\\' OR p.content LIKE ? ESCAPE '\\')", args: [like, like],
    base: `/search?s=${encodeURIComponent(s)}`, title: `검색: ${s}`,
    heading: `<h1 class="archive-title">“${esc(s)}” 검색 결과</h1>`,
  });
});

route('GET', '/post/:slug', (ctx) => {
  const p = db.prepare(`SELECT ${POST_COLS}, p.status FROM posts p LEFT JOIN users u ON u.id=p.author_id WHERE p.slug=? AND p.type='post'`).get(ctx.params.slug);
  // 초안은 로그인한 사용자만 미리보기 가능
  if (!p || (p.status !== 'publish' && !ctx.user)) return notFoundPage(ctx);
  attachCats([p]);
  const comments = db.prepare("SELECT author, content, created_at FROM comments WHERE post_id=? AND status='approved' ORDER BY created_at").all(p.id);
  const done = ctx.url.searchParams.get('commented');
  const body = `${p.status !== 'publish' ? '<div class="notice">미리보기: 아직 공개되지 않은 글입니다.</div>' : ''}
${postCard(p, { full: true })}
<section class="comments"><h3>댓글 ${comments.length}개</h3>
${comments.map((c) => `<div class="comment"><strong>${esc(c.author)}</strong> <small>${fmtDateTime(c.created_at)}</small><p>${esc(c.content).replace(/\n/g, '<br>')}</p></div>`).join('')}
${done ? '<div class="notice">댓글이 등록되었습니다. 관리자 승인 후 표시됩니다.</div>' : ''}
<form method="post" action="/post/${encodeURIComponent(p.slug)}/comment" class="comment-form">
  <h4>댓글 남기기</h4>
  <label>이름<input name="author" required maxlength="50"></label>
  <label>이메일 (공개되지 않음)<input name="email" type="email" maxlength="100"></label>
  <label>내용<textarea name="content" rows="4" required maxlength="3000"></textarea></label>
  <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <button class="btn">댓글 등록</button>
</form></section>`;
  return ctx.html(frontLayout(ctx, { title: p.title, body, description: stripTags(p.excerpt || p.content).slice(0, 150) }));
});

// 간단한 IP별 댓글 도배 방지 (메모리)
const lastComment = new Map();
route('POST', '/post/:slug/comment', (ctx) => {
  const p = db.prepare("SELECT id, slug FROM posts WHERE slug=? AND type='post' AND status='publish'").get(ctx.params.slug);
  if (!p) return notFoundPage(ctx);
  const back = `/post/${encodeURIComponent(p.slug)}`;
  if (ctx.field('website')) return ctx.redirect(`${back}?commented=1`); // 허니팟에 걸린 봇은 조용히 무시
  const now = Date.now();
  if (now - (lastComment.get(ctx.ip) || 0) < 15_000) return ctx.html('잠시 후 다시 시도해 주세요.', 429);
  const author = (ctx.field('author') || '').trim().slice(0, 50);
  const content = (ctx.field('content') || '').trim().slice(0, 3000);
  if (!author || !content) return ctx.redirect(back);
  lastComment.set(ctx.ip, now);
  db.prepare('INSERT INTO comments(post_id,author,email,content,status,created_at) VALUES(?,?,?,?,?,?)')
    .run(p.id, author, (ctx.field('email') || '').trim().slice(0, 100), content, 'pending', new Date().toISOString());
  ctx.redirect(`${back}?commented=1#comments`);
});

route('GET', '/feed.xml', (ctx) => {
  const posts = db.prepare("SELECT title, slug, content, excerpt, created_at FROM posts WHERE type='post' AND status='publish' ORDER BY created_at DESC LIMIT 20").all();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${esc(getOption('site_title'))}</title><link>${esc(ctx.origin)}/</link><description>${esc(getOption('tagline'))}</description>
${posts.map((p) => `<item><title>${esc(p.title)}</title><link>${esc(ctx.origin)}/post/${encodeURIComponent(p.slug)}</link>
<guid>${esc(ctx.origin)}/post/${encodeURIComponent(p.slug)}</guid><pubDate>${new Date(p.created_at).toUTCString()}</pubDate>
<description>${esc(p.excerpt || stripTags(p.content).slice(0, 300))}</description></item>`).join('\n')}
</channel></rss>`;
  ctx.send(xml, 'application/rss+xml; charset=utf-8');
});

export function notFoundPage(ctx) {
  return ctx.html(frontLayout(ctx, { title: '페이지를 찾을 수 없음', body: '<h1>404</h1><p>요청하신 페이지를 찾을 수 없습니다. <a href="/">홈으로</a></p>' }), 404);
}

// 고정 페이지: /슬러그  (반드시 마지막에 등록)
route('GET', '/:slug', (ctx) => {
  const p = db.prepare("SELECT title, content, status FROM posts WHERE slug=? AND type='page'").get(ctx.params.slug);
  if (!p || (p.status !== 'publish' && !ctx.user)) return notFoundPage(ctx);
  const body = `<article class="post"><h1 class="post-title">${esc(p.title)}</h1><div class="content">${autop(p.content)}</div></article>`;
  ctx.html(frontLayout(ctx, { title: p.title, body }));
});
