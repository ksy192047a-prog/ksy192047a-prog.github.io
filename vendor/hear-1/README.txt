녹음을 글자로 바꾸는 파일 (2026-12-28 받음). 모두 공개 파일이고 이 기기 안에서만 돈다.

transformers.mjs
  @huggingface/transformers 4.3.2 의 dist/transformers.web.min.js (Apache-2.0, LICENSE-transformers.txt)
  바꾼 것: "onnxruntime-common" 과 "onnxruntime-web/webgpu" 를 "./ort.wasm.min.mjs" 로 고쳤다.
ort*.mjs, ort*.wasm
  onnxruntime-web 1.31.0-dev.20260914-8d85527a0 의 dist (MIT, Microsoft)
whisper-base.en/
  OpenAI Whisper base.en. huggingface.co/onnx-community/whisper-base.en 의 51eefc0af78b103839eda9e7e4f4186acc6517fe (int8 양자화)

파일을 바꿀 때는 폴더 이름의 번호를 올리고 js/core/heard.js, js/hear-worker.js 도 함께 고친다.
