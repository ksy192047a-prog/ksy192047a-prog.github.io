// 마이크에 들어오는 소리 크기를 0.1초마다 적는다.
// 대화 연습의 소리 막대와, 예상 점수의 "말한 시간·멈춤" 계산(core/score.js voiceStats)에 쓴다.
// 소리는 이 PC 안에서만 재고 어디로도 보내지 않는다.
import { getMic } from './audio.js';
import { levelOf } from './core/chat.js';

export function createMeter({ stepMs = 100 } = {}) {
  let ctx = null;
  let source = null;
  let timer = null;
  let levels = [];
  let run = 0; // 시작과 멈춤이 엇갈려도 늦게 열린 쪽이 남지 않게 한다

  function halt() {
    run += 1;
    if (timer) clearInterval(timer);
    timer = null;
    try { source?.disconnect(); } catch { /* 이미 끊김 */ }
    source = null;
  }

  return {
    stepMs,
    /** 재기 시작한다. onLevel(크기 0~1)은 잴 때마다 불린다. 마이크를 못 열면 조용히 아무것도 적지 않는다. */
    async start(onLevel) {
      halt();
      levels = [];
      const mine = run;
      try {
        const stream = await getMic();
        if (mine !== run) return;
        ctx ||= new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
        source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        timer = setInterval(() => {
          analyser.getByteTimeDomainData(samples);
          const level = levelOf(samples);
          levels.push(level);
          onLevel?.(level);
        }, stepMs);
      } catch { /* 소리 크기를 못 재도 녹음은 계속된다 */ }
    },
    /** 멈추고 그동안 적은 크기들을 돌려준다. */
    stop() {
      halt();
      const taken = levels;
      levels = [];
      return taken;
    },
    close() {
      halt();
      if (ctx) ctx.close().catch(() => {});
      ctx = null;
    },
  };
}
