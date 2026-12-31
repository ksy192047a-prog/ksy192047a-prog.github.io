// 녹음으로 채점하기의 계산: 녹음에서 바꾼 글자를 다듬고, 소리 크기를 재고, 어느 문항을 들을지 고른다.
// 소리를 글자로 바꾸는 일은 js/hear.js 와 js/hear-worker.js 가 한다.
import { needsSelfRating } from './score.js';

/** 음성 인식 파일이 있는 곳. 파일을 바꾸면 폴더 번호를 올린다(휴대폰이 옛 파일을 계속 쓰지 않게). */
export const HEAR_DIR = '/vendor/hear-1/';
export const HEAR_FILES = [
  'transformers.mjs',
  'ort.wasm.min.mjs',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'whisper-base.en/config.json',
  'whisper-base.en/generation_config.json',
  'whisper-base.en/preprocessor_config.json',
  'whisper-base.en/tokenizer.json',
  'whisper-base.en/tokenizer_config.json',
  'whisper-base.en/onnx/encoder_model_quantized.onnx',
  'whisper-base.en/onnx/decoder_model_merged_quantized.onnx',
];
export const HEAR_MB = 95;

const bare = (word) => word.toLowerCase().replace(/[^a-z0-9']/g, '');

/** 같은 말(1~8낱말)이 네 번 넘게 잇달아 나오면 한 번만 남긴다. */
function dropLoops(list) {
  const out = [];
  for (let i = 0; i < list.length;) {
    let skip = 0;
    for (let n = 1; n <= 8 && !skip; n += 1) {
      let times = 1;
      while (i + (times + 1) * n <= list.length && list.slice(i, i + n).every((w, k) => bare(w) === bare(list[i + times * n + k]))) times += 1;
      if (times >= 4) {
        out.push(...list.slice(i, i + n));
        skip = times * n;
      }
    }
    if (!skip) {
      out.push(list[i]);
      skip = 1;
    }
    i += skip;
  }
  return out;
}

/** 인식 결과를 다듬는다. 조용한 녹음에서 인식기가 지어낸 말이면 빈 글을 돌려준다. */
export function cleanHeard(text, voice) {
  if (voice.speech < 1) return '';
  const plain = String(text || '').replace(/\[[^\]]*\]|♪/g, ' ');
  if (!/[a-z]/i.test(plain)) return '';
  const list = dropLoops(plain.split(/\s+/).filter(Boolean));
  // 사람은 1초에 다섯 낱말 넘게 이어 말하기 어렵다.
  if (list.length > voice.speech * 5 + 5) return '';
  return list.join(' ');
}

/** 소리 값(-1~1)에서 0.1초마다의 크기(0~1). 재는 방법은 chat.js 의 levelOf 와 같다. */
export function levelsFromPcm(pcm, rate, stepMs = 100) {
  const size = Math.round((rate * stepMs) / 1000);
  const out = [];
  for (let i = 0; i + size <= pcm.length; i += size) {
    let sum = 0;
    for (let k = i; k < i + size; k += 1) sum += pcm[k] * pcm[k];
    out.push(Math.min(1, Math.sqrt(sum / size) * 2.5));
  }
  return out;
}

/** 녹음으로 채점할 문항들. 내가 이미 점수를 고른 문항은 바꾸지 않는다. */
export function waitingForRecording(items, self, recordings) {
  return items.filter((a) => needsSelfRating(a) && !a.listened && self[a.q] === undefined && recordings[a.q]);
}
