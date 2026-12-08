import http from 'node:http';
import { join } from 'node:path';
import './lib/db.js';                       // DB 초기화
import { dispatch } from './lib/router.js';
import './routes/admin.js';                 // 관리자 라우트를 먼저 등록
import { UPLOAD_DIR } from './routes/admin.js';
import { notFoundPage } from './routes/front.js'; // 프런트(/:slug 포함)는 마지막에 등록

const PORT = Number(process.env.PORT) || 3000;
const publicDir = join(import.meta.dirname, 'public');

const server = http.createServer((req, res) =>
  dispatch(req, res, {
    publicDir,
    uploadDir: UPLOAD_DIR,
    notFound: notFoundPage,
    onError(ctx, res, err) {
      const status = err.status || (err instanceof URIError ? 400 : 500);
      if (status === 500) console.error(err);
      if (res.headersSent) return res.end();
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(status === 500 ? '서버 오류가 발생했습니다.' : err.message);
    },
  })
);

server.listen(PORT, () => console.log(`NodePress 실행 중 → http://localhost:${PORT}  (관리자: /admin)`));
process.on('SIGINT', () => server.close(() => process.exit(0)));
