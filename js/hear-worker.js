// 녹음을 글자로 바꾸는 일꾼. 화면이 멈추지 않게 따로 돈다. 소리는 이 기기 밖으로 나가지 않는다.
import { pipeline, env } from '/vendor/hear-1/transformers.mjs';

env.allowRemoteModels = false; // 인터넷에서 다른 파일을 받지 않는다
env.allowLocalModels = true;
env.localModelPath = '/vendor/hear-1/';
env.useBrowserCache = false; // 휴대폰에서는 서비스 워커가 담아 둔다
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = new URL('/vendor/hear-1/', self.location.origin).href;

const WINDOW = 30 * 16000;
let recognizer = null;

self.onmessage = async ({ data }) => {
  try {
    recognizer ||= await pipeline('automatic-speech-recognition', 'whisper-base.en', {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (p) => { if (p.status === 'progress') self.postMessage({ progress: { file: p.file, loaded: p.loaded, total: p.total } }); },
    });
    if (!data.pcm) {
      self.postMessage({ done: true });
      return;
    }
    const out = await recognizer(data.pcm, data.pcm.length > WINDOW ? { chunk_length_s: 30, stride_length_s: 5 } : {});
    self.postMessage({ done: true, text: out.text });
  } catch (err) {
    self.postMessage({ done: true, error: String(err?.message || err) });
  }
};
