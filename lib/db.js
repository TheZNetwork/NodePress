import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashPassword, randomToken } from './util.js';

const DB_PATH = process.env.DB_PATH || 'data/cms.db';
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('admin','editor')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL DEFAULT 'post' CHECK (type IN ('post','page')),
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  content TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('publish','draft')),
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_list ON posts(type, status, created_at DESC);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS post_categories (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, category_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','spam')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS options (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

export const getOption = (key, def = '') =>
  db.prepare('SELECT value FROM options WHERE key = ?').get(key)?.value ?? def;
export const setOption = (key, value) =>
  db.prepare('INSERT INTO options(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));

export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---- 최초 실행 시 초기 데이터 ----
if (!getOption('secret')) setOption('secret', randomToken(32));
if (!getOption('site_title')) {
  setOption('site_title', 'NodePress');
  setOption('tagline', 'Node.js로 만든 또 하나의 워드프레스');
  setOption('posts_per_page', '5');
}

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  const now = new Date().toISOString();
  const pw = process.env.ADMIN_PASSWORD || randomToken(6);
  const { lastInsertRowid: uid } = db
    .prepare('INSERT INTO users(username,password_hash,display_name,role,created_at) VALUES(?,?,?,?,?)')
    .run('admin', hashPassword(pw), '관리자', 'admin', now);
  const { lastInsertRowid: cid } = db.prepare('INSERT INTO categories(name,slug) VALUES(?,?)').run('미분류', 'uncategorized');
  const ins = db.prepare(
    'INSERT INTO posts(type,title,slug,content,excerpt,status,author_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)'
  );
  const { lastInsertRowid: pid } = ins.run(
    'post', '안녕하세요, 세상!', 'hello-world',
    '<p>NodePress에 오신 것을 환영합니다. 이 글을 수정하거나 삭제하고 새 글을 작성해 보세요.</p>',
    '', 'publish', uid, now, now
  );
  db.prepare('INSERT INTO post_categories VALUES(?,?)').run(pid, cid);
  ins.run('page', '소개', 'about', '<p>이곳은 샘플 페이지입니다.</p>', '', 'publish', uid, now, now);

  console.log('\n=================================================');
  console.log(' 초기 관리자 계정이 생성되었습니다.');
  console.log(`   아이디: admin\n   비밀번호: ${pw}`);
  console.log(' (로그인 후 반드시 비밀번호를 변경하세요)');
  console.log('=================================================\n');
}
