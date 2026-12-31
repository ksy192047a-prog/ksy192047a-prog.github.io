// 휴대폰에서 앱을 열 때 맨 먼저 도는 파일 (PC에서는 쓰지 않는다).
// 1) 서비스 워커(휴대폰 안의 서버)를 켠다  2) 처음이거나 새 버전이면 비밀번호로 자료를 풀어 휴대폰에 담는다  3) 앱을 연다.
import { deriveKey, unseal } from '/js/core/pack.js';

const BUILD = '202612311416-beaaea';
const KEY_PASS = 'phone.pass';
const KEY_BUILD = 'phone.packBuild';
const KEY_FILES = 'phone.files';

const app = document.getElementById('app');
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function show(...nodes) {
  app.replaceChildren(...nodes);
}
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
}

async function bytesOf(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('자료를 받지 못했어요 (' + res.status + ')');
  return new Uint8Array(await res.arrayBuffer());
}

/** 비밀번호로 자료를 풀어 휴대폰 저장소에 담는다. 비밀번호가 틀리면 Error('wrong'). */
async function unpack(pass, onProgress) {
  const info = await (await fetch('/pack/pack.json', { cache: 'no-store' })).json();
  const key = await deriveKey(pass, b64(info.salt), info.iterations);
  let index;
  try {
    index = JSON.parse(new TextDecoder().decode(await unseal(key, await bytesOf('/pack/' + info.index))));
  } catch (err) {
    if (err instanceof TypeError || /받지 못했어요/.test(err.message)) throw err;
    throw new Error('wrong');
  }
  const cache = await caches.open('pack');
  const keep = new Set();
  for (const [i, f] of index.files.entries()) {
    onProgress(i, index.files.length);
    const plain = await unseal(key, await bytesOf('/pack/' + f.file));
    await cache.put(f.key, new Response(plain, { headers: { 'Content-Type': f.type, 'Content-Length': String(plain.length) } }));
    keep.add(new URL(f.key, location.origin).href);
  }
  for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
  localStorage.setItem(KEY_PASS, pass);
  localStorage.setItem(KEY_BUILD, info.build);
  localStorage.setItem(KEY_FILES, JSON.stringify(index.files.filter((f) => f.key.startsWith('/materials/')).map((f) => f.key)));
  return info.build;
}

function unlockScreen(message = '') {
  return new Promise((resolve) => {
    const input = el('input', { type: 'text', id: 'phone-pass', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', inputmode: 'text', placeholder: '예: river-apple-cloud-1234' });
    const status = el('p', { class: 'small', role: 'status' }, message);
    const button = el('button', { type: 'submit', class: 'primary' }, '열기');
    const form = el('form', { class: 'panel unlock' },
      el('h1', {}, '나만의 스피킹 앱'),
      el('p', {}, '휴대폰에서 처음 여는 거예요. PC의 「휴대폰용」 폴더에 있는 「비밀번호.txt」에 적힌 비밀번호를 넣어 주세요. 한 번만 넣으면 다음부터는 묻지 않아요.'),
      el('label', { for: 'phone-pass' }, '비밀번호'), input, button, status);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pass = input.value.trim().toLowerCase();
      if (!pass) return;
      button.disabled = true;
      try {
        await unpack(pass, (i, n) => { status.textContent = `자료를 휴대폰에 담는 중이에요… ${i + 1} / ${n}`; });
        resolve();
      } catch (err) {
        button.disabled = false;
        status.textContent = err.message === 'wrong' ? '비밀번호가 맞지 않아요. 다시 확인해 주세요.' : '인터넷 연결을 확인하고 다시 눌러 주세요. (' + err.message + ')';
      }
    });
    show(form);
    input.focus();
  });
}

async function ensurePack() {
  if (localStorage.getItem(KEY_BUILD) === BUILD) return;
  const saved = localStorage.getItem(KEY_PASS);
  if (saved) {
    try {
      show(el('p', { class: 'muted', role: 'status' }, '새 버전의 자료를 담는 중이에요…'));
      await unpack(saved, () => {});
      return;
    } catch (err) {
      // 이미 담아 둔 자료가 있으면 인터넷이 없어도 예전 자료로 연다
      if (err.message !== 'wrong' && localStorage.getItem(KEY_BUILD)) return;
      if (err.message !== 'wrong') return unlockScreen('인터넷 연결이 필요해요. 연결한 뒤 비밀번호를 넣어 주세요.');
      return unlockScreen('비밀번호가 바뀌었어요. 새 비밀번호를 넣어 주세요.');
    }
  }
  return unlockScreen();
}

function updateBanner() {
  const box = el('div', { class: 'notice app-alert', role: 'status' },
    el('span', {}, '새 버전이 올라왔어요.'),
    (() => {
      const b = el('button', { type: 'button' }, '새 버전으로 열기');
      b.addEventListener('click', () => location.reload());
      return b;
    })());
  document.body.insertBefore(box, app);
}

async function start() {
  if (!('serviceWorker' in navigator) || !window.caches || !crypto?.subtle) {
    show(el('div', { class: 'notice bad' }, '이 브라우저에서는 휴대폰용 앱을 열 수 없어요. 크롬(Chrome)으로 열어 주세요.'));
    return;
  }
  document.body.classList.add('phone');
  const hadController = Boolean(navigator.serviceWorker.controller);
  await navigator.serviceWorker.register('/sw.js', { type: 'module' });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      setTimeout(resolve, 3000);
    });
    if (!navigator.serviceWorker.controller) {
      location.reload();
      return;
    }
  }
  if (hadController) navigator.serviceWorker.addEventListener('controllerchange', updateBanner, { once: true });

  await ensurePack();
  navigator.storage?.persist?.().catch(() => {});
  globalThis.PHONE = { files: new Set(JSON.parse(localStorage.getItem(KEY_FILES) || '[]')) };
  await import('/js/main.js');
}

start().catch((err) => {
  console.error(err);
  show(el('div', { class: 'notice bad', role: 'alert' }, '앱을 여는 중에 문제가 생겼어요. 인터넷을 연결하고 새로 고쳐 보세요. (' + err.message + ')'));
});
