// 브라우저 음성 인식(Chrome·Edge)을 감싼다. 내 말을 글자로 바꿔 예상 점수 계산에 쓴다.
// 인식 기능(Recognition)은 바깥에서 넣어 준다. 테스트에서는 가짜를 넣는다.
// 주의: 브라우저의 음성 인식은 목소리를 브라우저 회사(구글·마이크로소프트)의 서버로 보낸다.

// 다시 시도해도 소용없는 오류
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'network', 'audio-capture', 'language-not-supported']);
const MAX_RESTARTS = 30;
const EMPTY = () => ({ text: '', confidence: null, error: null });

function summarize(session) {
  const pieces = session.pieces.filter((p) => p.text);
  let weight = 0;
  let sum = 0;
  for (const p of pieces) {
    if (!(p.confidence > 0)) continue;
    const n = p.text.split(/\s+/).length;
    weight += n;
    sum += p.confidence * n;
  }
  return { text: pieces.map((p) => p.text).join(' '), confidence: weight ? sum / weight : null, error: session.error };
}

/**
 * createTranscriber(window.SpeechRecognition || window.webkitSpeechRecognition)
 *  - available: 이 브라우저에서 쓸 수 있는지
 *  - start(): 새 답을 듣기 시작한다(앞 답의 정리가 끝난 뒤에)
 *  - stop(): 듣기를 끝내고 { text, confidence, error } 를 돌려준다. 늦게 오는 마지막 말을 settleMs 까지 기다린다
 *  - cancel(): 결과 없이 그만둔다
 */
export function createTranscriber(Recognition, { lang = 'en-US', settleMs = 1500 } = {}) {
  if (!Recognition) {
    return {
      available: false,
      start: async () => false,
      stop: async () => ({ text: '', confidence: null, error: 'unsupported' }),
      cancel() {},
    };
  }

  let session = null;
  let settling = Promise.resolve();
  let turn = 0; // 시작을 기다리는 사이에 멈추면, 뒤늦게 인식을 열지 않는다

  function open() {
    const s = { pieces: [], active: true, error: null, restarts: 0, rec: null };
    s.done = new Promise((resolve) => { s.finish = resolve; });
    const begin = () => {
      const rec = new Recognition();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i += 1) {
          const result = e.results[i];
          if (result.isFinal) s.pieces.push({ text: String(result[0].transcript || '').trim(), confidence: result[0].confidence });
        }
      };
      rec.onerror = (e) => {
        if (FATAL.has(e.error)) {
          s.error = e.error;
          s.active = false;
        }
      };
      // 조용하면 브라우저가 스스로 인식을 끝낸다. 답하는 중이면 다시 시작해서 이어 듣는다.
      rec.onend = () => {
        if (s.active && s.restarts < MAX_RESTARTS) {
          s.restarts += 1;
          begin();
        } else s.finish();
      };
      s.rec = rec;
      try {
        rec.start();
      } catch {
        s.error ||= 'start-failed';
        s.active = false;
        s.finish();
      }
    };
    begin();
    return s;
  }

  function close(s) {
    s.active = false;
    try { s.rec.abort(); } catch { /* 이미 끝났다 */ }
    s.finish();
  }

  return {
    available: true,
    async start() {
      turn += 1;
      const mine = turn;
      await settling;
      if (mine !== turn) return false;
      if (session) close(session);
      session = open();
      return true;
    },
    stop() {
      turn += 1;
      const s = session;
      session = null;
      if (!s) return Promise.resolve(EMPTY());
      s.active = false;
      try { s.rec.stop(); } catch { /* 이미 끝났다 */ }
      let timer;
      const timeout = new Promise((resolve) => { timer = setTimeout(resolve, settleMs); });
      const result = Promise.race([s.done, timeout]).then(() => {
        clearTimeout(timer);
        try { s.rec.abort(); } catch { /* 이미 끝났다 */ }
        return summarize(s);
      });
      settling = result.then(() => {});
      return result;
    },
    cancel() {
      turn += 1;
      if (session) close(session);
      session = null;
    },
  };
}
