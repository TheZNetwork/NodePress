// 삭제 확인
document.addEventListener('submit', (e) => {
  const msg = e.target.dataset?.confirm;
  if (msg && !confirm(msg)) e.preventDefault();
});

// 에디터 툴바
document.querySelectorAll('.toolbar').forEach((bar) => {
  const ta = document.getElementById(bar.dataset.target);
  const wrap = (open, close) => {
    const { selectionStart: s, selectionEnd: e, value } = ta;
    ta.value = value.slice(0, s) + open + value.slice(s, e) + close + value.slice(e);
    ta.focus();
    ta.setSelectionRange(s + open.length, e + open.length);
  };
  bar.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (b.dataset.tag === 'ul') return wrap('<ul>\n  <li>', '</li>\n</ul>');
    if (b.dataset.tag) return wrap(`<${b.dataset.tag}>`, `</${b.dataset.tag}>`);
    if (b.dataset.act === 'link') {
      const url = prompt('링크 주소(URL)'); if (url) wrap(`<a href="${url}">`, '</a>');
    }
    if (b.dataset.act === 'image') {
      const url = prompt('이미지 주소 (예: /uploads/파일명.jpg)'); if (url) wrap(`<img src="${url}" alt="${sel}">`, '');
    }
  });
});
