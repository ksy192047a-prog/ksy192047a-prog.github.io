// 자료 PDF를 앱 안에서 한 쪽씩 본다. 주소: #/pdf?file=<자료 상대경로>&page=3&label=<이름>
// (휴대폰 크롬은 PDF를 새 탭에서 바로 보여 주지 못해서 앱 안에서 그린다. PC도 같은 화면.)
import { h, mount, notice } from '../dom.js';
import { materialUrl } from '../store.js';
import { pdfPageCount, renderPdfPage } from './pdfview.js';

export async function render(el, params, query) {
  const file = query.get('file');
  if (!file) {
    mount(el, notice('열 PDF가 정해지지 않았어요.'), h('a', { href: '#/' }, '홈으로 가기'));
    return;
  }
  const label = query.get('label') || file.split('/').at(-1).replace(/\.pdf$/i, '');
  const url = materialUrl(file);
  let total;
  try {
    total = await pdfPageCount(url);
  } catch (err) {
    console.error(err);
    mount(el, h('h1', null, label), notice('PDF를 열지 못했어요. 자료 파일이 그대로 있는지 확인해 주세요.', 'bad'),
      h('button', { onclick: () => history.back() }, '돌아가기'));
    return;
  }
  let page = Math.min(Math.max(1, Number(query.get('page')) || 1), total);
  const canvas = h('canvas', { class: 'exam-canvas pdf-page', role: 'img' });
  const where = h('span', { class: 'muted', 'aria-live': 'polite' });
  const prev = h('button', { onclick: () => turn(-1) }, '‹ 앞쪽');
  const next = h('button', { onclick: () => turn(1) }, '뒤쪽 ›');

  async function draw() {
    where.textContent = `${page} / ${total}쪽`;
    prev.disabled = page <= 1;
    next.disabled = page >= total;
    canvas.setAttribute('aria-label', `${label} ${page}쪽`);
    const width = Math.min(900, Math.max(280, el.clientWidth - 8));
    try {
      await renderPdfPage(canvas, url, page, { maxWidth: width });
    } catch (err) {
      console.error(err);
    }
  }
  function turn(d) {
    page = Math.min(Math.max(1, page + d), total);
    draw();
    window.scrollTo(0, 0);
  }

  mount(el,
    h('h1', null, label),
    h('div', { class: 'row spread pdf-bar' }, h('div', { class: 'row' }, prev, next, where), h('button', { class: 'quiet', onclick: () => history.back() }, '돌아가기')),
    h('div', { class: 'pdf-wrap' }, canvas));
  await draw();
}
