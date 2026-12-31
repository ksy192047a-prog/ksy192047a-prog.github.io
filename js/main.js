// 화면 전환. 주소의 # 뒤를 보고 알맞은 화면을 그린다.
import { h, mount, notice } from './dom.js';
import { loadProgress, onSaveStatus, retrySave, recoveredFrom, hasUnsaved } from './store.js';
import { askToLeave } from './nav.js';

const routes = [];
let cleanup = null;

/** pattern 예: '/', '/cards', '/mission/:id' */
export function route(pattern, navKey, load) {
  const names = [];
  const source = pattern.replace(/:[a-z]+/g, (m) => {
    names.push(m.slice(1));
    return '([^/]+)';
  });
  routes.push({ regex: new RegExp(`^${source}$`), names, navKey, load });
}

export function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  return { path: pathPart || '/', query: new URLSearchParams(queryPart) };
}

async function render() {
  const app = document.getElementById('app');
  if (cleanup) {
    try { cleanup(); } catch { /* 화면 정리 중 오류는 무시 */ }
    cleanup = null;
  }
  document.body.classList.remove('exam-running');

  const { path, query } = parseHash();
  for (const r of routes) {
    const m = r.regex.exec(path);
    if (!m) continue;
    const params = {};
    r.names.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
    for (const a of document.querySelectorAll('[data-nav]')) {
      if (a.dataset.nav === r.navKey) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    mount(app, h('p', { class: 'muted' }, '불러오는 중이에요…'));
    try {
      const module = await r.load();
      const result = await module.render(app, params, query);
      if (typeof result === 'function') cleanup = result;
      // 화면 읽기 프로그램과 키보드가 새 화면의 처음에서 시작하게 한다.
      const title = app.querySelector('h1');
      if (title && !document.body.classList.contains('exam-running')) {
        title.setAttribute('tabindex', '-1');
        title.focus({ preventScroll: true });
      }
    } catch (err) {
      console.error(err);
      mount(app, notice('화면을 여는 중에 문제가 생겼어요. 페이지를 새로 고쳐 보세요. (' + err.message + ')', 'bad'));
    }
    return;
  }
  mount(app, notice('없는 화면이에요.'), h('a', { href: '#/' }, '홈으로 가기'));
}

route('/', 'home', () => import('./ui/home.js'));
route('/cards', 'cards', () => import('./ui/cards.js'));
route('/chat', 'chat', () => import('./ui/chat.js'));
route('/exam', 'exam', () => import('./ui/exam.js'));
route('/practice', 'practice', () => import('./ui/exam.js').then((m) => ({ render: m.renderPractice })));
route('/mission/:id', 'home', () => import('./ui/mission.js'));
route('/settings', 'settings', () => import('./ui/settings.js'));
route('/pdf', 'home', () => import('./ui/pdf.js'));
route('/dev/pdf', '', () => import('./ui/devpdf.js'));

// 저장이 안 되면 어느 화면에서든 위쪽에 알린다. 다시 저장되면 사라진다.
const saveAlert = document.getElementById('save-alert');
onSaveStatus(({ ok }) => { saveAlert.hidden = ok; });
document.getElementById('save-retry').addEventListener('click', () => { retrySave().catch(() => {}); });

// 기록 파일이 깨져 있어서 서버가 옆으로 옮겨 두었으면 그 사실을 알린다.
loadProgress().then(() => {
  const kept = recoveredFrom();
  if (!kept) return;
  const box = document.getElementById('recovered-alert');
  document.getElementById('recovered-text').textContent =
    `기록 파일이 깨져 있어서 읽지 못했어요. 지우지 않고 「기록/${kept}」로 옮겨 두고, 빈 기록으로 열었어요. 예전 기록을 되살리려면 새 시즌을 시작하기 전에 Claude에게 "기록 파일 복구해 줘"라고 말해 주세요.`;
  box.hidden = false;
  document.getElementById('recovered-close').addEventListener('click', () => { box.hidden = true; });
}).catch(() => {});

// 시험 중에 뒤로 가기(휴대폰의 뒤로 가기 제스처 포함)를 누르면 한 번 묻는다. 그대로 있겠다고 하면 주소를 되돌린다.
let shownHash = location.hash;
window.addEventListener('hashchange', () => {
  if (!askToLeave()) {
    history.pushState(null, '', shownHash || '#/');
    return;
  }
  shownHash = location.hash;
  render();
});

// 저장하지 못한 기록이 남아 있으면 창을 닫기 전에 브라우저가 한 번 묻는다.
window.addEventListener('beforeunload', (e) => {
  if (!hasUnsaved()) return;
  e.preventDefault();
  e.returnValue = '';
});

render();
