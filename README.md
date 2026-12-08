# NodePress

Node.js + 내장 `node:sqlite`로 만든 워드프레스 스타일 미니 CMS. **외부 의존성 0개.**

## 실행
```bash
node -v        # 22.13 이상 필요
npm start      # http://localhost:3000
```
첫 실행 시 콘솔에 관리자 계정(`admin`)과 임시 비밀번호가 출력됩니다.
`ADMIN_PASSWORD=원하는값 npm start` 로 지정할 수도 있습니다. (`PORT`, `DB_PATH` 환경변수 지원)

## 기능
- 글/페이지(고정 페이지, `/슬러그`), 임시저장/공개, 카테고리, 한글 슬러그
- 관리자 대시보드(`/admin`), HTML 에디터 툴바, 글 미리보기(초안)
- 댓글(승인 대기 → 승인/스팸/삭제, 허니팟·도배 방지)
- 미디어 업로드(이미지 매직바이트 검증), 사용자/역할(관리자·편집자), 사이트 설정
- 검색, 카테고리 아카이브, 페이지네이션, RSS(`/feed.xml`), 다크모드 테마
- 보안: scrypt 비밀번호, 해시 저장 세션, HttpOnly 쿠키, CSRF 토큰, 로그인 시도 제한

## 구조
```
server.js          진입점
lib/db.js          SQLite 스키마·초기 데이터
lib/router.js      라우터/세션/정적 파일
lib/views.js       테마·관리자 레이아웃
routes/front.js    공개 사이트
routes/admin.js    관리자
public/            CSS/JS
```
> 주의: 글 본문은 HTML을 그대로 출력하므로 편집자 계정은 신뢰할 수 있는 사람에게만 주세요.
> 운영 시에는 HTTPS 리버스 프록시 뒤에 두고 쿠키에 `Secure` 옵션을 추가하세요.

(Claude를 사용해 제작됨/ 수정 및 재배포 가능(재배포시 README나 사이트의 한쪽에 이 사이트와 NodePress의 Github를 가르키는 링크를 넣을 것))
