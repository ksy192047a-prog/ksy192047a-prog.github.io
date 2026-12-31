// 소리 관련: 마이크 녹음, 삐 소리, 영어 읽기 음성, 음성 파일 재생.
import { createSpeaker } from './core/voice.js';

export class MicError extends Error {}

let micStream = null;
let micOpening = null;
let audioContext = null;

/** 마이크를 연다. 거절되거나 없으면 MicError. */
export async function getMic() {
  if (micStream && micStream.active) return micStream;
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new MicError('이 브라우저에서는 마이크를 쓸 수 없어요.');
  }
  // 권한을 묻는 동안 또 부르면 같은 요청을 기다린다(마이크를 두 번 열어 하나가 안 꺼지는 일을 막는다).
  micOpening ||= navigator.mediaDevices.getUserMedia({ audio: true }).finally(() => { micOpening = null; });
  try {
    micStream = await micOpening;
  } catch (err) {
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    throw new MicError(
      denied
        ? '마이크 사용이 허용되지 않았어요. 주소창 왼쪽의 자물쇠(또는 마이크) 아이콘을 눌러 마이크를 허용해 주세요.'
        : '마이크를 찾지 못했어요. 마이크가 연결되어 있는지 확인해 주세요.',
    );
  }
  return micStream;
}

export function releaseMic() {
  if (micStream) for (const track of micStream.getTracks()) track.stop();
  micStream = null;
}

function recorderMime() {
  for (const type of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

/** 녹음기를 만든다. start() 후 stop()이 녹음 파일(Blob)을 돌려준다. */
export async function createRecorder() {
  const stream = await getMic();
  if (!window.MediaRecorder) throw new MicError('이 브라우저에서는 녹음을 할 수 없어요.');
  let recorder = null;
  let chunks = [];
  return {
    get recording() {
      return Boolean(recorder && recorder.state === 'recording');
    },
    start() {
      // 마이크가 뽑혔거나 권한이 사라졌으면 여기서 알린다(부른 쪽이 녹음기를 새로 만든다).
      if (!stream.active) throw new MicError('마이크 연결이 끊겼어요. 마이크를 확인하고 다시 눌러 주세요.');
      chunks = [];
      const mimeType = recorderMime();
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorder.addEventListener('dataavailable', (e) => {
        if (e.data && e.data.size) chunks.push(e.data);
      });
      recorder.start();
    },
    stop() {
      return new Promise((resolve) => {
        if (!recorder || recorder.state === 'inactive') {
          resolve(new Blob(chunks, { type: 'audio/webm' }));
          return;
        }
        recorder.addEventListener(
          'stop',
          () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })),
          { once: true },
        );
        recorder.stop();
      });
    },
  };
}

/** 삐 소리. 끝나면 resolve. */
export function beep(ms = 400, hz = 880) {
  return new Promise((resolve) => {
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioContext.state === 'suspended') audioContext.resume();
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.type = 'sine';
      osc.frequency.value = hz;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(audioContext.destination);
      osc.start();
      osc.stop(audioContext.currentTime + ms / 1000);
      osc.addEventListener('ended', () => resolve(), { once: true });
      setTimeout(resolve, ms + 200);
    } catch {
      setTimeout(resolve, ms);
    }
  });
}

/** 쓸 수 있는 읽기 음성 목록. 브라우저가 늦게 알려 주는 경우를 기다린다. */
export function listVoices() {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return resolve([]);
    const now = speechSynthesis.getVoices();
    if (now.length) return resolve(now);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

/** 영어 음성 목록만. */
export async function listEnglishVoices() {
  return (await listVoices()).filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith('en'));
}

let speaker = null;

/**
 * 영어 문장을 소리 내어 읽는다. 돌려주는 값은 { ok }.
 * ok가 false면 소리로 읽지 못한 것이다(멈췄거나, 쓸 수 있는 음성이 없음).
 * opts.voice: 음성 이름(없으면 자동), opts.rate: 속도(기본 1)
 */
export function speak(text, opts = {}) {
  if (!window.speechSynthesis) return Promise.resolve({ ok: false });
  speaker ||= createSpeaker({
    synth: window.speechSynthesis,
    makeUtterance: (sentence) => new SpeechSynthesisUtterance(sentence),
    getVoices: listVoices,
  });
  return speaker.speak(text, opts);
}

/** 읽던 것을 멈춘다. 아직 읽지 않은 문장도 읽지 않는다. */
export function stopSpeaking() {
  if (speaker) speaker.stop();
  else if (window.speechSynthesis) speechSynthesis.cancel();
}

let currentAudio = null;

/** 음성 파일을 끝까지 재생한다. 파일을 못 열면 reject. */
export function playAudio(url) {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    currentAudio = audio;
    audio.addEventListener('ended', () => resolve(), { once: true });
    audio.addEventListener('error', () => reject(new Error('음성 파일을 열 수 없어요: ' + url)), { once: true });
    audio.play().catch(reject);
  });
}

export function stopAudio() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
}
