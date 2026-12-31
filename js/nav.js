// 화면을 떠나기 전에 물어볼 것. 시험처럼 중간에 나가면 안 되는 화면이 정한다.
let guard = null;

/** fn() 이 false 를 돌려주면 화면을 옮기지 않는다. null 이면 풀린다. */
export function setLeaveGuard(fn) {
  guard = fn;
}

export function askToLeave() {
  if (!guard) return true;
  const ok = guard();
  if (ok) guard = null;
  return ok;
}
