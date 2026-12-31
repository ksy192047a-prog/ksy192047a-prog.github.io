// 휴대폰에서 PC 로컬 서버(server.js) 대신 답하는 규칙. 서비스 워커(sw.js)가 쓴다.
// 화면 코드는 PC와 똑같이 /api/progress, /api/recordings, /api/mocks, /materials/... 를 부르고,
// 여기서 휴대폰 저장소(Cache Storage 모양: match/put)로 답한다.
//   user — 휴대폰에서 생긴 것(기록, 녹음). 새 버전을 올려도 지우지 않는다.
//   pack — 잠금을 풀어 담아 둔 앱 자료와 원본 자료, 처음 기록(/__start/progress.json).
import { defaultProgress, isValidProgress } from './progress-shape.js';

const PROGRESS_KEY = '/__user/progress.json';
const START_KEY = '/__start/progress.json';
const NEW_REV = 'new';
const RECORDING_TYPES = { '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.mp4': 'audio/mp4' };
const MAX_PROGRESS_BYTES = 5 * 1024 * 1024;

/** 주소의 경로를 한 가지 모양으로 맞춘다(조각마다 풀었다가 encodeURIComponent 로 다시 싼다). */
export function keyOf(pathname) {
  return pathname
    .split('/')
    .map((part) => {
      try {
        return encodeURIComponent(decodeURIComponent(part));
      } catch {
        return encodeURIComponent(part);
      }
    })
    .join('/');
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const text = (status, body) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

async function revOf(textBody) {
  const hash = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(textBody));
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 녹음 파일의 종류. 시험 결과를 담는 result.json 도 녹음 옆에 둔다. 그 밖의 파일이면 undefined. */
function recordingType(name) {
  if (name === 'result.json') return 'application/json; charset=utf-8';
  return RECORDING_TYPES[(/\.[^.]+$/.exec(name) || [''])[0].toLowerCase()];
}

/** 녹음 이름 → 안전한 조각 배열. 위험하면 null. (server.js 와 같은 규칙) */
function recordingSegments(name) {
  if (!name || /[\\:]/.test(name) || name.startsWith('/')) return null;
  const parts = name.split('/').filter(Boolean);
  if (!parts.length) return null;
  for (const s of parts) {
    if (s === '.' || s === '..' || s.startsWith('.') || /[*?"<>|\0]/.test(s)) return null;
  }
  return recordingType(parts.at(-1)) ? parts : null;
}

/** 음성·PDF는 일부분(Range)만 달라고 할 수 있다. */
async function withRange(request, response) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!range || (range[1] === '' && range[2] === '')) return response;
  const body = new Uint8Array(await response.arrayBuffer());
  const size = body.length;
  let start;
  let end;
  if (range[1] === '') {
    start = Math.max(0, size - Number(range[2]));
    end = size - 1;
  } else {
    start = Number(range[1]);
    end = range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1);
  }
  if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': response.headers.get('content-type') || 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

export function createPhoneBackend({ user, pack }) {
  async function currentText() {
    const hit = await user.match(PROGRESS_KEY);
    return hit ? hit.text() : null;
  }

  async function getProgress() {
    const saved = await currentText();
    if (saved !== null) {
      try {
        const data = { ...defaultProgress(), ...JSON.parse(saved) };
        if (isValidProgress(data)) return json(200, data, { 'X-Progress-Rev': await revOf(saved) });
      } catch {
        // 아래에서 빈 기록으로 연다
      }
    }
    let data = defaultProgress();
    const start = saved === null ? await pack.match(START_KEY) : null;
    if (start) {
      try {
        const parsed = { ...defaultProgress(), ...(await start.json()) };
        if (isValidProgress(parsed)) data = parsed;
      } catch {
        // PC 기록을 못 읽으면 빈 기록
      }
    }
    return json(200, data, { 'X-Progress-Rev': saved === null ? NEW_REV : await revOf(saved) });
  }

  async function putProgress(request) {
    const raw = await request.text();
    if (raw.length > MAX_PROGRESS_BYTES) return json(413, { error: '기록이 너무 커요' });
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return json(400, { error: '기록 형식이 올바르지 않아요' });
    }
    if (!isValidProgress(data)) return json(400, { error: '기록 형식이 올바르지 않아요' });
    const saved = await currentText();
    const current = saved === null ? NEW_REV : await revOf(saved);
    const expected = request.headers.get('x-progress-rev');
    if (expected && expected !== current) {
      return json(409, { error: '다른 창에서 기록이 바뀌었어요', rev: current }, { 'X-Progress-Rev': current });
    }
    delete data.recoveredFrom;
    const body = JSON.stringify(data, null, 2) + '\n';
    await user.put(PROGRESS_KEY, new Response(body, { headers: { 'Content-Type': 'application/json' } }));
    const rev = await revOf(body);
    return json(200, { ok: true, rev }, { 'X-Progress-Rev': rev });
  }

  async function postRecording(request, url) {
    const parts = recordingSegments(url.searchParams.get('name') || '');
    if (!parts) return json(400, { error: '녹음 이름이 올바르지 않아요' });
    const bytes = await request.arrayBuffer();
    await user.put(keyOf('/recordings/' + parts.join('/')), new Response(bytes, { headers: { 'Content-Type': recordingType(parts.at(-1)) } }));
    return json(200, { ok: true, path: parts.join('/') });
  }

  /** 우리가 맡는 주소면 Response, 아니면 null(화면 파일 등은 서비스 워커가 따로 처리). */
  async function handle(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const isRead = request.method === 'GET' || request.method === 'HEAD';

    if (p === '/api/progress') {
      if (isRead) return getProgress();
      if (request.method === 'PUT') return putProgress(request);
      return json(405, { error: 'method' });
    }
    if (p === '/api/recordings') {
      return request.method === 'POST' ? postRecording(request, url) : json(405, { error: 'method' });
    }
    if (p.startsWith('/recordings/')) {
      const hit = await user.match(keyOf(p));
      return hit ? withRange(request, hit) : text(404, '이 녹음을 찾지 못했어요');
    }
    if (p === '/api/mocks' || p === '/api/decks' || p.startsWith('/data/') || p.startsWith('/materials/')) {
      if (!isRead) return json(405, { error: 'method' });
      const hit = await pack.match(keyOf(p));
      if (hit) return withRange(request, hit);
      return text(404, p.startsWith('/materials/') ? '이 자료는 휴대폰에 담지 않았어요. PC에서 볼 수 있어요.' : '자료를 찾지 못했어요. 앱을 새로 고쳐 보세요.');
    }
    return null;
  }

  return { handle };
}
