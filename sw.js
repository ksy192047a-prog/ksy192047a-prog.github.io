// 휴대폰용 서비스 워커: 휴대폰 안에서 PC 로컬 서버 역할을 하고, 인터넷이 없어도 화면이 열리게 한다.
// build-phone.js 가 아래의 버전 이름과 화면 파일 목록을 채운다.
import { createPhoneBackend } from '/js/core/phone-backend.js';

const BUILD = '202612311416-beaaea';
const SHELL = 'shell-' + BUILD;
const SHELL_FILES = ["/","/icon-192.png","/icon-512.png","/index.html","/js/audio.js","/js/core/cards.js","/js/core/chat.js","/js/core/exam-history.js","/js/core/guard.js","/js/core/heard.js","/js/core/pack.js","/js/core/phone-backend.js","/js/core/planner.js","/js/core/practice.js","/js/core/progress-shape.js","/js/core/progress-store.js","/js/core/runner.js","/js/core/score.js","/js/core/timeline.js","/js/core/transcribe.js","/js/core/validate.js","/js/core/voice.js","/js/dom.js","/js/env.js","/js/hear-worker.js","/js/hear.js","/js/main.js","/js/meter.js","/js/nav.js","/js/store.js","/js/ui/cards.js","/js/ui/chat.js","/js/ui/exam.js","/js/ui/home.js","/js/ui/mission.js","/js/ui/pdf.js","/js/ui/pdfview.js","/js/ui/settings.js","/manifest.webmanifest","/phone-boot.js","/styles.css","/vendor/pdfjs/LICENSE","/vendor/pdfjs/pdf.min.mjs","/vendor/pdfjs/pdf.worker.min.mjs"];

const backend = createPhoneBackend({
  user: { match: (k) => caches.open('user').then((c) => c.match(k)), put: (k, r) => caches.open('user').then((c) => c.put(k, r)) },
  pack: { match: (k) => caches.open('pack').then((c) => c.match(k)), put: (k, r) => caches.open('pack').then((c) => c.put(k, r)) },
});

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('shell-') && n !== SHELL).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

/** 녹음 채점용 음성 인식 파일: 처음 쓸 때 한 번 받아 두고, 앱이 새 버전이 돼도 다시 받지 않는다. */
async function fromHear(event, path) {
  const cache = await caches.open('hear');
  const hit = await cache.match(path);
  if (hit) return hit;
  const res = await fetch(event.request);
  if (res.status === 200) event.waitUntil(cache.put(path, res.clone()));
  return res;
}

async function fromShell(request) {
  const url = new URL(request.url);
  const cache = await caches.open(SHELL);
  const hit = await cache.match(url.pathname, { ignoreSearch: true });
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch {
    if (request.mode === 'navigate') return (await cache.match('/index.html')) || Response.error();
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return; // 음성 인식 등 바깥 주소는 그대로
  if (url.pathname.startsWith('/pack/') || url.pathname === '/build.json') return; // 늘 새로 받는다
  if (url.pathname.startsWith('/vendor/hear-')) {
    event.respondWith(fromHear(event, url.pathname).catch(() => Response.error()));
    return;
  }
  event.respondWith(
    backend.handle(event.request).then((res) => res || fromShell(event.request)).catch(() => new Response('휴대폰 저장소를 읽지 못했어요', { status: 500 })),
  );
});
