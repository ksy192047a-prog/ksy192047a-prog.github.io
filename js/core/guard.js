// 화면에서 쓰는 작은 안전장치들.

/** fn이 도는 동안 또 부르면 무시한다(버튼을 두 번 눌러도 한 번만). 끝나면 다시 부를 수 있다. */
export function singleFlight(fn) {
  let busy = false;
  return async (...args) => {
    if (busy) return undefined;
    busy = true;
    try {
      return await fn(...args);
    } finally {
      busy = false;
    }
  };
}

/**
 * 녹음기를 (없으면 만들어서) 시작하고, 시작된 녹음기를 돌려준다.
 * 쓰던 녹음기가 시작되지 않으면(마이크가 뽑혔다가 다시 꽂힌 경우 등) 새로 만들어 한 번 더 해 본다.
 * 그래도 안 되면 오류를 낸다. 이때 부른 쪽은 들고 있던 녹음기를 버려야 한다.
 */
export async function startRecorder(current, create) {
  if (current) {
    try {
      current.start();
      return current;
    } catch {
      // 아래에서 새로 만든다.
    }
  }
  const fresh = await create();
  fresh.start();
  return fresh;
}

export const MIN_TAKE_MS = 3000;

/** 말하기 연습 한 번으로 칠 만한 녹음인지(3초 이상이고 비어 있지 않음). */
export function isRealTake({ ms, size }) {
  return size > 0 && ms >= MIN_TAKE_MS;
}
