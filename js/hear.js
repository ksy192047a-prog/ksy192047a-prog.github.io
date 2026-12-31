// 녹음 파일을 이 기기 안에서 글자로 바꾼다(녹음으로 채점하기).
import { onPhone } from './env.js';
import { HEAR_DIR, HEAR_FILES, cleanHeard, levelsFromPcm } from './core/heard.js';
import { voiceStats } from './core/score.js';

const RATE = 16000;

/** 인식 파일이 이미 이 기기에 있는지. PC에서는 앱 폴더에 들어 있다. */
export async function hearReady() {
  if (!onPhone) return true;
  try {
    const cache = await caches.open('hear');
    const hits = await Promise.all(HEAR_FILES.map((f) => cache.match(HEAR_DIR + f)));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

async function decode(bytes) {
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  const pcm = new Float32Array(audio.getChannelData(0));
  for (let c = 1; c < audio.numberOfChannels; c += 1) {
    const more = audio.getChannelData(c);
    for (let i = 0; i < pcm.length; i += 1) pcm[i] += more[i];
  }
  if (audio.numberOfChannels > 1) for (let i = 0; i < pcm.length; i += 1) pcm[i] /= audio.numberOfChannels;
  return pcm;
}

/** createHearer({ onProgress(받은 바이트) }) → { load(), hear(녹음 주소) → { text, voice }, close() } */
export function createHearer({ onProgress = () => {} } = {}) {
  const worker = new Worker('/js/hear-worker.js', { type: 'module' });
  const sizes = new Map();
  let waiting = null;
  let closed = false;
  const settle = (fn, value) => {
    const w = waiting;
    waiting = null;
    w?.[fn](value);
  };
  worker.onmessage = ({ data }) => {
    if (data.progress) {
      sizes.set(data.progress.file, data.progress);
      let loaded = 0;
      for (const p of sizes.values()) loaded += p.loaded || 0;
      onProgress(loaded);
    } else if (data.error) settle('reject', new Error(data.error));
    else settle('resolve', data.text || '');
  };
  worker.onerror = (e) => settle('reject', new Error(e.message || '음성 인식을 켜지 못했어요'));
  const ask = (message, transfer = []) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new Error('closed'));
      return;
    }
    waiting = { resolve, reject };
    worker.postMessage(message, transfer);
  });
  return {
    load: () => ask({}),
    async hear(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error('녹음을 열지 못했어요');
      const pcm = await decode(await res.arrayBuffer());
      const voice = voiceStats(levelsFromPcm(pcm, RATE));
      // 말소리가 없으면 인식기가 없는 말을 지어내므로 아예 묻지 않는다.
      const text = voice.speech < 1 ? '' : await ask({ pcm }, [pcm.buffer]);
      return { text: cleanHeard(text, voice), voice };
    },
    close() {
      closed = true;
      worker.terminate();
      settle('reject', new Error('closed'));
    },
  };
}
