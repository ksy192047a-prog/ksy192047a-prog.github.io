// 시험 진행 단계를 차례로 실행한다. 소리·화면·녹음은 io로 주입받는다(테스트에서는 가짜 io).

const ABORTED = Symbol('aborted');
const TIMED_OUT = Symbol('timed-out');

/**
 * io = { show(screen, step, index), say(text), playAudio(src), beep(), wait(seconds), startRecording(q), stopRecording(q), stopSound?() }
 * opts = { signal, fast, sayTimeoutMs(숫자 또는 (text) => 숫자), audioTimeoutMs, onStep(index, total) }
 * 돌려주는 값: { completed, recordings: { [문제번호]: stopRecording이 준 값 } }
 */
export async function runSteps(steps, io, opts = {}) {
  const { signal, fast = false, sayTimeoutMs = 90_000, audioTimeoutMs = 120_000, onStep } = opts;
  const recordings = {};
  let recordingQ = null;
  let finished = false;

  const abortPromise = new Promise((resolve) => {
    if (!signal) return;
    if (signal.aborted) resolve(ABORTED);
    else signal.addEventListener('abort', () => resolve(ABORTED), { once: true });
  });
  const aborted = () => Boolean(signal?.aborted);

  // 그만두기와 겨루게 한다. 그만두면 ABORTED를 돌려준다.
  const guard = (promise) => Promise.race([Promise.resolve(promise), abortPromise]);
  const limited = async (promise, ms) => {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
    try {
      const result = await guard(Promise.race([Promise.resolve(promise), timeout]));
      // 끝나지 않는 소리는 끊고 넘어간다(다음 소리와 겹치지 않게).
      if (result === TIMED_OUT) io.stopSound?.();
      return result;
    } finally {
      clearTimeout(timer);
    }
  };
  const sayLimit = (text) => (typeof sayTimeoutMs === 'function' ? sayTimeoutMs(text) : sayTimeoutMs);
  const say = (text) => limited(io.say(text), sayLimit(text));

  const stopSafely = async (q) => {
    try {
      return await io.stopRecording(q);
    } catch {
      return null;
    }
  };

  try {
    for (let i = 0; i < steps.length; i += 1) {
      if (aborted()) break;
      const step = steps[i];
      onStep?.(i, steps.length);
      await io.show(step.screen, step, i);
      const seconds = fast ? Math.min(1, step.seconds ?? 0) : step.seconds;

      if (step.kind === 'directions' || step.kind === 'say') {
        if (!fast) await say(step.text);
      } else if (step.kind === 'audio') {
        if (!fast) {
          const played = await limited(Promise.resolve().then(() => io.playAudio(step.src)).then(() => true, () => false), audioTimeoutMs);
          if (played === false && step.text) await say(step.text);
        }
      } else if (step.kind === 'beep') {
        if (!fast) await guard(io.beep());
      } else if (step.kind === 'wait') {
        await guard(io.wait(seconds, step));
      } else if (step.kind === 'record') {
        // 녹음이 시작되지 않아도(마이크가 끊김) 시험은 멈추지 않는다. 그 문제만 녹음 없음으로 남긴다.
        let started = true;
        try {
          await guard(io.startRecording(step.q));
        } catch {
          started = false;
        }
        if (aborted()) break;
        if (started) recordingQ = step.q;
        await guard(io.wait(seconds, step));
        recordings[step.q] = started ? await stopSafely(step.q) : null;
        recordingQ = null;
      }
    }
    finished = !aborted();
  } finally {
    if (recordingQ !== null) recordings[recordingQ] = await stopSafely(recordingQ);
  }
  return { completed: finished, recordings };
}
