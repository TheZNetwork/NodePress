import { writeFile, unlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { db, getOption, setOption, tx } from '../lib/db.js';
import { route } from '../lib/router.js';
import { esc, slugify, sha256, randomToken, hashPassword, verifyPassword, fmtDateTime, RESERVED_SLUGS } from '../lib/util.js';
import { adminLayout, csrfField, loginPage } from '../lib/views.js';

export const UPLOAD_DIR = join(process.cwd(), 'uploads');
const SESSION_TTL = 7 * 24 * 3600;
const now = () => new Date().toISOString();
const back = (ctx, to, msg) => ctx.redirect(`${to}${msg ? (to.includes('?') ? '&' : '?') + 'msg=' + encodeURIComponent(msg) : ''}`);

// 로그인/CSRF/권한 검사 래퍼
const guard = (fn, { admin = false } = {}) => async (ctx) => {
  if (!ctx.user) return ctx.redirect('/admin/login');
  if (admin && ctx.user.role !== 'admin')
    return ctx.html(adminLayout(ctx, { title: '권한 없음', body: '<p>이 화면에 접근할 권한이 없습니다.</p>' }), 403);
  if (ctx.req.method === 'POST' && ctx.field('_csrf') !== ctx.csrf) return ctx.html('잘못된 요청입니다 (CSRF).', 403);
  return fn(ctx);
};
const page = (ctx, title, body, active) => ctx.html(adminLayout(ctx, { title, body, active }));

// ───────── 로그인 / 로그아웃 ─────────
const attempts = new Map();
route('GET', '/admin/login', (ctx) => (ctx.user ? ctx.redirect('/admin') : ctx.html(loginPage(ctx))));
route('POST', '/admin/login', (ctx) => {
  const a = attempts.get(ctx.ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return ctx.html(loginPage(ctx, '시도 횟수가 너무 많습니다. 잠시 후 다시 시도하세요.'), 429);
  const u = db.prepare('SELECT * FROM users WHERE username=?').get((ctx.field('username') || '').trim());
  const ok = u && verifyPassword(ctx.field('password') || '', u.password_hash);
  if (!ok) {
    a.n++;
    if (a.n >= 5) { a.n = 0; a.until = Date.now() + 5 * 60_000; }
    attempts.set(ctx.ip, a);
    return ctx.html(loginPage(ctx, '아이디 또는 비밀번호가 올바르지 않습니다.'), 401);
  }
  attempts.delete(ctx.ip);
  const token = randomToken(32);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha256(token), u.id, Date.now() + SESSION_TTL * 1000);
  ctx.redirect('/admin', { 'Set-Cookie': ctx.setCookie(token, SESSION_TTL) });
});
route('POST', '/admin/logout', guard((ctx) => {
  db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(ctx.token));
  ctx.redirect('/admin/login', { 'Set-Cookie': ctx.setCookie('', 0) });
}));

// ───────── 대시보드 ─────────
route('GET', '/admin', guard((ctx) => {
  const n = (sql) => db.prepare(sql).get().n;
  const recent = db.prepare("SELECT id, title, status, created_at FROM posts WHERE type='post' ORDER BY created_at DESC LIMIT 5").all();
  const body = `<div class="cards">
  <div class="card"><b>${n("SELECT COUNT(*) n FROM posts WHERE type='post'")}</b><span>글</span></div>
  <div class="card"><b>${n("SELECT COUNT(*) n FROM posts WHERE type='page'")}</b><span>페이지</span></div>
  <div class="card"><b>${n("SELECT COUNT(*) n FROM comments WHERE status='approved'")}</b><span>댓글</span></div>
  <div class="card"><b>${n("SELECT COUNT(*) n FROM comments WHERE status='pending'")}</b><span>승인 대기</span></div></div>
  <div class="panel"><h2>최근 글</h2><table>${recent.map((p) =>
    `<tr><td><a href="/admin/posts/${p.id}/edit">${esc(p.title)}</a></td><td>${p.status === 'publish' ? '공개' : '임시저장'}</td><td>${fmtDateTime(p.created_at)}</td></tr>`).join('')}</table>
  <p><a class="btn primary" href="/admin/posts/new">새 글 쓰기</a></p></div>`;
  page(ctx, '대시보드', body, 'dash');
}));

// ───────── 글 / 페이지 ─────────
route('GET', '/admin/posts', guard((ctx) => {
  const type = ctx.url.searchParams.get('type') === 'page' ? 'page' : 'post';
  const status = ['publish', 'draft'].includes(ctx.url.searchParams.get('status')) ? ctx.url.searchParams.get('status') : null;
  const rows = db.prepare(
    `SELECT p.id, p.title, p.slug, p.status, p.created_at, u.display_name AS author FROM posts p
     LEFT JOIN users u ON u.id = p.author_id WHERE p.type=? ${status ? 'AND p.status=?' : ''} ORDER BY p.created_at DESC`
  ).all(...(status ? [type, status] : [type]));
  const label = type === 'page' ? '페이지' : '글';
  const body = `<p><a class="btn primary" href="/admin/posts/new?type=${type}">새 ${label} 추가</a>
  <span class="filters"><a href="?type=${type}">전체</a> | <a href="?type=${type}&status=publish">공개</a> | <a href="?type=${type}&status=draft">임시저장</a></span></p>
  <table class="list"><thead><tr><th>제목</th><th>작성자</th><th>상태</th><th>날짜</th><th></th></tr></thead><tbody>
  ${rows.map((p) => `<tr><td><a href="/admin/posts/${p.id}/edit"><strong>${esc(p.title)}</strong></a></td>
  <td>${esc(p.author || '-')}</td><td>${p.status === 'publish' ? '공개' : '<em>임시저장</em>'}</td><td>${fmtDateTime(p.created_at)}</td>
  <td class="actions"><a href="${type === 'page' ? '/' : '/post/'}${encodeURIComponent(p.slug)}" target="_blank">보기</a>
  <form method="post" action="/admin/posts/${p.id}/delete" class="inline" data-confirm="정말 삭제할까요?">${csrfField(ctx)}<button class="link danger">삭제</button></form></td></tr>`).join('') || '<tr><td colspan="5">항목이 없습니다.</td></tr>'}
  </tbody></table>`;
  page(ctx, label, body, type === 'page' ? 'pages' : 'posts');
}));

function editor(ctx, p, selected = []) {
  const cats = db.prepare('SELECT id, name FROM categories ORDER BY name').all();
  const isPage = p.type === 'page';
  const body = `<form method="post" action="/admin/posts/save" class="editor">
  ${csrfField(ctx)}<input type="hidden" name="id" value="${p.id || ''}"><input type="hidden" name="type" value="${p.type}">
  <div class="cols"><div class="main">
    <input class="title-input" name="title" value="${esc(p.title)}" placeholder="제목 입력" required maxlength="200">
    <label>슬러그 (URL)<input name="slug" value="${esc(p.slug)}" placeholder="비워두면 제목으로 자동 생성"></label>
    <div class="toolbar" data-target="content">
      <button type="button" data-tag="strong">굵게</button><button type="button" data-tag="em">기울임</button>
      <button type="button" data-tag="h2">H2</button><button type="button" data-tag="h3">H3</button>
      <button type="button" data-tag="blockquote">인용</button><button type="button" data-tag="ul">목록</button>
      <button type="button" data-act="link">링크</button><button type="button" data-act="image">이미지</button>
    </div>
    <textarea id="content" name="content" rows="20">${esc(p.content)}</textarea>
    <label>요약문 (선택)<textarea name="excerpt" rows="3">${esc(p.excerpt)}</textarea></label>
  </div>
  <div class="side">
    <div class="panel"><h3>게시</h3>
      <label>상태<select name="status"><option value="publish" ${p.status === 'publish' ? 'selected' : ''}>공개</option><option value="draft" ${p.status !== 'publish' ? 'selected' : ''}>임시저장</option></select></label>
      <button class="btn primary">${p.id ? '업데이트' : '저장'}</button></div>
    ${isPage ? '' : `<div class="panel"><h3>카테고리</h3>${cats.map((c) =>
      `<label class="check"><input type="checkbox" name="cat" value="${c.id}" ${selected.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>`}
    <p><a href="/admin/media" target="_blank">미디어 라이브러리 열기</a></p>
  </div></div></form>`;
  return body;
}

route('GET', '/admin/posts/new', guard((ctx) => {
  const type = ctx.url.searchParams.get('type') === 'page' ? 'page' : 'post';
  page(ctx, type === 'page' ? '새 페이지' : '새 글', editor(ctx, { type, title: '', slug: '', content: '', excerpt: '', status: 'draft' }), type === 'page' ? 'pages' : 'posts');
}));

route('GET', '/admin/posts/:id/edit', guard((ctx) => {
  const p = db.prepare('SELECT * FROM posts WHERE id=?').get(ctx.params.id);
  if (!p) return back(ctx, '/admin/posts', '글을 찾을 수 없습니다.');
  const sel = db.prepare('SELECT category_id FROM post_categories WHERE post_id=?').all(p.id).map((r) => r.category_id);
  page(ctx, p.type === 'page' ? '페이지 편집' : '글 편집', editor(ctx, p, sel), p.type === 'page' ? 'pages' : 'posts');
}));

function uniqueSlug(base, ownId, type) {
  let slug = base, i = 2;
  const taken = (s) => {
    const row = db.prepare('SELECT id FROM posts WHERE slug=?').get(s);
    return (row && row.id !== ownId) || (type === 'page' && RESERVED_SLUGS.has(s));
  };
  while (taken(slug)) slug = `${base}-${i++}`;
  return slug;
}

route('POST', '/admin/posts/save', guard((ctx) => {
  const id = Number(ctx.field('id')) || null;
  const type = ctx.field('type') === 'page' ? 'page' : 'post';
  const title = (ctx.field('title') || '').trim();
  if (!title) return back(ctx, '/admin/posts', '제목이 필요합니다.');
  const slug = uniqueSlug(slugify(ctx.field('slug')?.trim() || title), id, type);
  const status = ctx.field('status') === 'publish' ? 'publish' : 'draft';
  const content = ctx.field('content') || '', excerpt = ctx.field('excerpt') || '';
  const cats = ctx.fields('cat').map(Number).filter(Boolean);

  const savedId = tx(() => {
    let pid = id;
    if (id) {
      if (!db.prepare('SELECT 1 FROM posts WHERE id=?').get(id)) throw new Error('존재하지 않는 글');
      db.prepare('UPDATE posts SET title=?, slug=?, content=?, excerpt=?, status=?, updated_at=? WHERE id=?')
        .run(title, slug, content, excerpt, status, now(), id);
    } else {
      pid = db.prepare('INSERT INTO posts(type,title,slug,content,excerpt,status,author_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(type, title, slug, content, excerpt, status, ctx.user.id, now(), now()).lastInsertRowid;
    }
    db.prepare('DELETE FROM post_categories WHERE post_id=?').run(pid);
    if (type === 'post') {
      const ins = db.prepare('INSERT OR IGNORE INTO post_categories VALUES(?,?)');
      const valid = cats.length ? cats : [db.prepare("SELECT id FROM categories WHERE slug='uncategorized'").get()?.id].filter(Boolean);
      for (const c of valid) ins.run(pid, c);
    }
    return pid;
  });
  back(ctx, `/admin/posts/${savedId}/edit`, '저장되었습니다.');
}));

route('POST', '/admin/posts/:id/delete', guard((ctx) => {
  const p = db.prepare('SELECT type FROM posts WHERE id=?').get(ctx.params.id);
  db.prepare('DELETE FROM posts WHERE id=?').run(ctx.params.id);
  back(ctx, `/admin/posts?type=${p?.type || 'post'}`, '삭제되었습니다.');
}));

// ───────── 카테고리 ─────────
route('GET', '/admin/categories', guard((ctx) => {
  const rows = db.prepare(`SELECT c.id, c.name, c.slug, COUNT(pc.post_id) n FROM categories c LEFT JOIN post_categories pc ON pc.category_id=c.id GROUP BY c.id ORDER BY c.name`).all();
  page(ctx, '카테고리', `<form method="post" action="/admin/categories" class="panel inline-form">${csrfField(ctx)}
  <input name="name" placeholder="새 카테고리 이름" required maxlength="50"><button class="btn primary">추가</button></form>
  <table class="list"><thead><tr><th>이름</th><th>슬러그</th><th>글 수</th><th></th></tr></thead><tbody>
  ${rows.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.slug)}</td><td>${c.n}</td><td class="actions">
  <form method="post" action="/admin/categories/${c.id}/delete" class="inline" data-confirm="삭제할까요?">${csrfField(ctx)}<button class="link danger">삭제</button></form></td></tr>`).join('')}</tbody></table>`, 'cats');
}));
route('POST', '/admin/categories', guard((ctx) => {
  const name = (ctx.field('name') || '').trim();
  if (!name) return back(ctx, '/admin/categories', '이름을 입력하세요.');
  const slug = slugify(name);
  try { db.prepare('INSERT INTO categories(name,slug) VALUES(?,?)').run(name, slug); back(ctx, '/admin/categories', '추가되었습니다.'); }
  catch { back(ctx, '/admin/categories', '이미 존재하는 카테고리입니다.'); }
}));
route('POST', '/admin/categories/:id/delete', guard((ctx) => {
  db.prepare('DELETE FROM categories WHERE id=? AND slug != ?').run(ctx.params.id, 'uncategorized');
  back(ctx, '/admin/categories', '삭제되었습니다.');
}));

// ───────── 댓글 ─────────
route('GET', '/admin/comments', guard((ctx) => {
  const st = ['pending', 'approved', 'spam'].includes(ctx.url.searchParams.get('status')) ? ctx.url.searchParams.get('status') : 'pending';
  const rows = db.prepare(`SELECT c.*, p.title, p.slug FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.status=? ORDER BY c.created_at DESC`).all(st);
  const act = (c, a, label, cls = '') => `<form method="post" action="/admin/comments/${c.id}/${a}" class="inline">${csrfField(ctx)}<button class="link ${cls}">${label}</button></form>`;
  page(ctx, '댓글', `<p class="filters"><a href="?status=pending">승인 대기</a> | <a href="?status=approved">승인됨</a> | <a href="?status=spam">스팸</a></p>
  <table class="list"><tbody>${rows.map((c) => `<tr><td><strong>${esc(c.author)}</strong> <small>${esc(c.email)}</small><br>${esc(c.content).replace(/\n/g, '<br>')}</td>
  <td><a href="/post/${encodeURIComponent(c.slug)}" target="_blank">${esc(c.title)}</a><br><small>${fmtDateTime(c.created_at)}</small></td>
  <td class="actions">${st !== 'approved' ? act(c, 'approve', '승인') : ''}${st !== 'spam' ? act(c, 'spam', '스팸') : ''}${act(c, 'delete', '삭제', 'danger')}</td></tr>`).join('') || '<tr><td>댓글이 없습니다.</td></tr>'}</tbody></table>`, 'comments');
}));
route('POST', '/admin/comments/:id/:action', guard((ctx) => {
  const { id, action } = ctx.params;
  if (action === 'delete') db.prepare('DELETE FROM comments WHERE id=?').run(id);
  else if (action === 'approve' || action === 'spam')
    db.prepare('UPDATE comments SET status=? WHERE id=?').run(action === 'approve' ? 'approved' : 'spam', id);
  back(ctx, '/admin/comments', '처리되었습니다.');
}));

// ───────── 미디어 ─────────
const IMG = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAGIC = [[0xff, 0xd8, 0xff], [0x89, 0x50, 0x4e, 0x47], [0x47, 0x49, 0x46, 0x38], [0x52, 0x49, 0x46, 0x46]];

route('GET', '/admin/media', guard((ctx) => {
  const rows = db.prepare('SELECT * FROM media ORDER BY created_at DESC').all();
  page(ctx, '미디어 라이브러리', `<form method="post" action="/admin/media" enctype="multipart/form-data" class="panel inline-form">
  ${csrfField(ctx)}<input type="file" name="file" accept="image/*" required><button class="btn primary">업로드</button><small>jpg, png, gif, webp · 최대 5MB</small></form>
  <div class="grid">${rows.map((m) => `<div class="thumb"><img src="/uploads/${esc(m.filename)}" alt="">
  <input readonly value="/uploads/${esc(m.filename)}" onclick="this.select()">
  <form method="post" action="/admin/media/${m.id}/delete" class="inline" data-confirm="삭제할까요?">${csrfField(ctx)}<button class="link danger">삭제</button></form></div>`).join('') || '<p>업로드된 파일이 없습니다.</p>'}</div>`, 'media');
}));
route('POST', '/admin/media', guard(async (ctx) => {
  const f = ctx.parts?.find((p) => p.filename);
  if (!f?.filename) return back(ctx, '/admin/media', '파일을 선택하세요.');
  const ext = '.' + f.filename.split('.').pop().toLowerCase();
  const okMagic = MAGIC.some((m) => m.every((b, i) => f.data[i] === b));
  if (!IMG[ext] || !okMagic) return back(ctx, '/admin/media', '지원하지 않는 파일 형식입니다.');
  if (f.data.length > 5 * 1024 * 1024) return back(ctx, '/admin/media', '파일이 너무 큽니다 (최대 5MB).');
  const name = `${Date.now().toString(36)}-${randomToken(4)}${ext}`;
  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(join(UPLOAD_DIR, name), f.data);
  db.prepare('INSERT INTO media(filename,original_name,mime,size,created_at) VALUES(?,?,?,?,?)')
    .run(name, f.filename.slice(0, 200), IMG[ext], f.data.length, now());
  back(ctx, '/admin/media', '업로드되었습니다.');
}));
route('POST', '/admin/media/:id/delete', guard(async (ctx) => {
  const m = db.prepare('SELECT filename FROM media WHERE id=?').get(ctx.params.id);
  if (m) { db.prepare('DELETE FROM media WHERE id=?').run(ctx.params.id); await unlink(join(UPLOAD_DIR, m.filename)).catch(() => {}); }
  back(ctx, '/admin/media', '삭제되었습니다.');
}));

// ───────── 사용자 (관리자 전용) ─────────
route('GET', '/admin/users', guard((ctx) => {
  const rows = db.prepare('SELECT id, username, display_name, role, created_at FROM users ORDER BY id').all();
  page(ctx, '사용자', `<form method="post" action="/admin/users" class="panel stack">${csrfField(ctx)}<h3>사용자 추가</h3>
  <label>아이디<input name="username" required pattern="[A-Za-z0-9_.\\-]{3,32}"></label>
  <label>표시 이름<input name="display_name" required maxlength="50"></label>
  <label>비밀번호 (8자 이상)<input name="password" type="password" minlength="8" required></label>
  <label>역할<select name="role"><option value="editor">편집자</option><option value="admin">관리자</option></select></label>
  <button class="btn primary">추가</button></form>
  <table class="list"><thead><tr><th>아이디</th><th>이름</th><th>역할</th><th></th></tr></thead><tbody>
  ${rows.map((u) => `<tr><td>${esc(u.username)}</td><td>${esc(u.display_name)}</td><td>${u.role === 'admin' ? '관리자' : '편집자'}</td><td class="actions">
  ${u.id !== ctx.user.id ? `<form method="post" action="/admin/users/${u.id}/delete" class="inline" data-confirm="삭제할까요?">${csrfField(ctx)}<button class="link danger">삭제</button></form>` : '(나)'}</td></tr>`).join('')}</tbody></table>`, 'users');
}, { admin: true }));
route('POST', '/admin/users', guard((ctx) => {
  const username = (ctx.field('username') || '').trim(), pw = ctx.field('password') || '';
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username) || pw.length < 8) return back(ctx, '/admin/users', '아이디 또는 비밀번호 형식이 올바르지 않습니다.');
  try {
    db.prepare('INSERT INTO users(username,password_hash,display_name,role,created_at) VALUES(?,?,?,?,?)')
      .run(username, hashPassword(pw), (ctx.field('display_name') || username).trim().slice(0, 50), ctx.field('role') === 'admin' ? 'admin' : 'editor', now());
    back(ctx, '/admin/users', '사용자가 추가되었습니다.');
  } catch { back(ctx, '/admin/users', '이미 사용 중인 아이디입니다.'); }
}, { admin: true }));
route('POST', '/admin/users/:id/delete', guard((ctx) => {
  if (Number(ctx.params.id) !== ctx.user.id) db.prepare('DELETE FROM users WHERE id=?').run(ctx.params.id);
  back(ctx, '/admin/users', '삭제되었습니다.');
}, { admin: true }));

// ───────── 설정 / 프로필 ─────────
route('GET', '/admin/settings', guard((ctx) => {
  page(ctx, '설정', `<form method="post" action="/admin/settings" class="panel stack">${csrfField(ctx)}
  <label>사이트 제목<input name="site_title" value="${esc(getOption('site_title'))}" required maxlength="100"></label>
  <label>태그라인<input name="tagline" value="${esc(getOption('tagline'))}" maxlength="200"></label>
  <label>페이지당 글 수<input name="posts_per_page" type="number" min="1" max="50" value="${esc(getOption('posts_per_page', '5'))}"></label>
  <button class="btn primary">변경 사항 저장</button></form>`, 'settings');
}, { admin: true }));
route('POST', '/admin/settings', guard((ctx) => {
  setOption('site_title', (ctx.field('site_title') || 'NodePress').trim());
  setOption('tagline', (ctx.field('tagline') || '').trim());
  setOption('posts_per_page', Math.min(50, Math.max(1, Number(ctx.field('posts_per_page')) || 5)));
  back(ctx, '/admin/settings', '설정이 저장되었습니다.');
}, { admin: true }));

route('GET', '/admin/profile', guard((ctx) => {
  page(ctx, '내 프로필', `<form method="post" action="/admin/profile" class="panel stack">${csrfField(ctx)}
  <label>표시 이름<input name="display_name" value="${esc(ctx.user.display_name)}" required maxlength="50"></label>
  <label>현재 비밀번호 (변경 시에만)<input name="current" type="password" autocomplete="current-password"></label>
  <label>새 비밀번호 (8자 이상)<input name="password" type="password" minlength="8" autocomplete="new-password"></label>
  <button class="btn primary">저장</button></form>`, 'profile');
}));
route('POST', '/admin/profile', guard((ctx) => {
  db.prepare('UPDATE users SET display_name=? WHERE id=?').run((ctx.field('display_name') || ctx.user.username).trim().slice(0, 50), ctx.user.id);
  const np = ctx.field('password') || '';
  if (np) {
    const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(ctx.user.id);
    if (np.length < 8 || !verifyPassword(ctx.field('current') || '', row.password_hash))
      return back(ctx, '/admin/profile', '현재 비밀번호가 틀렸거나 새 비밀번호가 너무 짧습니다.');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(np), ctx.user.id);
    // 현재 세션을 제외한 다른 세션 무효화
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash != ?').run(ctx.user.id, sha256(ctx.token));
  }
  back(ctx, '/admin/profile', '저장되었습니다.');
}));
