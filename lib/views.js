import { db, getOption } from './db.js';
import { esc, fmtDate, autop, stripTags } from './util.js';

// ───────────── 프런트(테마) ─────────────
export function frontLayout(ctx, { title, body, description = '' }) {
  const site = getOption('site_title');
  const tagline = getOption('tagline');
  const pages = db.prepare("SELECT title, slug FROM posts WHERE type='page' AND status='publish' ORDER BY title").all();
  const cats = db.prepare(
    `SELECT c.name, c.slug, COUNT(p.id) AS n FROM categories c
     LEFT JOIN post_categories pc ON pc.category_id = c.id
     LEFT JOIN posts p ON p.id = pc.post_id AND p.status='publish' AND p.type='post'
     GROUP BY c.id ORDER BY c.name`
  ).all();
  const recent = db.prepare("SELECT title, slug FROM posts WHERE type='post' AND status='publish' ORDER BY created_at DESC LIMIT 5").all();
  const q = ctx.url.searchParams.get('s') || '';

  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title ? `${title} – ${site}` : site)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
<link rel="alternate" type="application/rss+xml" title="${esc(site)}" href="/feed.xml">
<link rel="stylesheet" href="/assets/theme.css">
</head><body>
<header class="site-header"><div class="wrap">
  <div><a class="site-title" href="/">${esc(site)}</a><p class="tagline">${esc(tagline)}</p></div>
  <nav><a href="/">홈</a>${pages.map((p) => `<a href="/${encodeURIComponent(p.slug)}">${esc(p.title)}</a>`).join('')}</nav>
</div></header>
<div class="wrap layout">
  <main>${body}</main>
  <aside class="sidebar">
    <section class="widget"><h3>검색</h3>
      <form action="/search" class="search"><input name="s" value="${esc(q)}" placeholder="검색어…"><button>검색</button></form></section>
    <section class="widget"><h3>최근 글</h3><ul>${recent.map((p) => `<li><a href="/post/${encodeURIComponent(p.slug)}">${esc(p.title)}</a></li>`).join('')}</ul></section>
    <section class="widget"><h3>카테고리</h3><ul>${cats.map((c) => `<li><a href="/category/${encodeURIComponent(c.slug)}">${esc(c.name)}</a> (${c.n})</li>`).join('')}</ul></section>
    <section class="widget"><h3>메타</h3><ul><li><a href="${ctx.user ? '/admin' : '/admin/login'}">${ctx.user ? '사이트 관리' : '로그인'}</a></li><li><a href="/feed.xml">RSS</a></li></ul></section>
  </aside>
</div>
<footer class="site-footer"><div class="wrap">© ${new Date().getFullYear()} ${esc(site)} · Powered by NodePress</div></footer>
</body></html>`;
}

export function postCard(p, { full = false } = {}) {
  const href = `/post/${encodeURIComponent(p.slug)}`;
  const cats = (p.cats || []).map((c) => `<a href="/category/${encodeURIComponent(c.slug)}">${esc(c.name)}</a>`).join(', ');
  const excerpt = p.excerpt || stripTags(p.content).slice(0, 160) + (stripTags(p.content).length > 160 ? '…' : '');
  return `<article class="post">
  <h2 class="post-title">${full ? esc(p.title) : `<a href="${href}">${esc(p.title)}</a>`}</h2>
  <div class="meta">${fmtDate(p.created_at)} · ${esc(p.author || '')}${cats ? ` · ${cats}` : ''}</div>
  <div class="content">${full ? autop(p.content) : `<p>${esc(excerpt)}</p><p><a class="more" href="${href}">계속 읽기 →</a></p>`}</div>
</article>`;
}

export function pager(base, page, pages) {
  if (pages <= 1) return '';
  const sep = base.includes('?') ? '&' : '?';
  return `<nav class="pager">${page > 1 ? `<a href="${base}${sep}page=${page - 1}">← 이전</a>` : '<span></span>'}
<span>${page} / ${pages}</span>${page < pages ? `<a href="${base}${sep}page=${page + 1}">다음 →</a>` : '<span></span>'}</nav>`;
}

// ───────────── 관리자 ─────────────
const NAV = [
  ['/admin', '대시보드', 'dash', false],
  ['/admin/posts', '글', 'posts', false],
  ['/admin/posts?type=page', '페이지', 'pages', false],
  ['/admin/categories', '카테고리', 'cats', false],
  ['/admin/media', '미디어', 'media', false],
  ['/admin/comments', '댓글', 'comments', false],
  ['/admin/users', '사용자', 'users', true],
  ['/admin/settings', '설정', 'settings', true],
  ['/admin/profile', '내 프로필', 'profile', false],
];

export function adminLayout(ctx, { title, body, active = '' }) {
  const msg = ctx.url.searchParams.get('msg');
  const pending = db.prepare("SELECT COUNT(*) AS n FROM comments WHERE status='pending'").get().n;
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} ‹ ${esc(getOption('site_title'))} — 관리</title>
<link rel="stylesheet" href="/assets/admin.css">
</head><body class="admin">
<aside class="admin-menu">
  <div class="brand"><a href="/admin">NodePress</a></div>
  <nav>${NAV.filter((n) => !n[3] || ctx.user.role === 'admin').map(([href, label, key]) =>
    `<a href="${href}" class="${key === active ? 'on' : ''}">${label}${key === 'comments' && pending ? ` <span class="badge">${pending}</span>` : ''}</a>`).join('')}</nav>
</aside>
<div class="admin-main">
  <div class="topbar">
    <a href="/" target="_blank">🏠 ${esc(getOption('site_title'))} 보기</a>
    <span>${esc(ctx.user.display_name)}님
      <form method="post" action="/admin/logout" class="inline"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="link">로그아웃</button></form></span>
  </div>
  <div class="content">
    <h1>${esc(title)}</h1>
    ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
    ${body}
  </div>
</div>
<script src="/assets/admin.js"></script>
</body></html>`;
}

export const csrfField = (ctx) => `<input type="hidden" name="_csrf" value="${ctx.csrf}">`;

export function loginPage(ctx, error = '') {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>로그인 — ${esc(getOption('site_title'))}</title><link rel="stylesheet" href="/assets/admin.css"></head>
<body class="login"><div class="login-box">
<h1><a href="/">${esc(getOption('site_title'))}</a></h1>
${error ? `<div class="notice err">${esc(error)}</div>` : ''}
<form method="post" action="/admin/login">
  <label>아이디<input name="username" autocomplete="username" required autofocus></label>
  <label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>
  <button class="btn primary">로그인</button>
</form><p><a href="/">← 사이트로 돌아가기</a></p></div></body></html>`;
}
