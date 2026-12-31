// 기록 저장소. 화면(창) 하나가 하나씩 가진다.
// - 기록은 한 번만 받아 와서 같은 객체를 계속 쓴다.
// - 저장할 때 "내가 읽은 판 번호"를 같이 보내서, 다른 창이나 git이 먼저 바꿨으면
//   최신 기록을 다시 받아 그 위에 내 변경만 다시 얹는다(서로의 기록을 지우지 않는다).
// - 저장에 실패한 변경은 버리지 않고 들고 있다가 다음 저장 때 함께 적는다.

const SAVE_FAILED = '기록을 저장하지 못했어요';

export function createProgressStore({ fetch, onStatus = () => {} }) {
  let loading = null;
  let progress = null;
  let rev = null;
  let recovered = null;
  let pending = []; // 아직 파일에 적히지 않은 변경들
  let chain = Promise.resolve();

  async function fetchFresh() {
    const res = await fetch('/api/progress');
    if (!res.ok) throw new Error('기록을 불러오지 못했어요');
    const data = await res.json();
    rev = res.headers.get('x-progress-rev');
    if (data.recoveredFrom) {
      recovered = data.recoveredFrom;
      delete data.recoveredFrom;
    }
    return data;
  }

  /** 기록을 불러온다. 몇 번을 불러도 같은 객체를 돌려준다. */
  function load() {
    loading ||= fetchFresh().then(
      (data) => (progress = data),
      (err) => {
        loading = null;
        throw err;
      },
    );
    return loading;
  }

  async function flush() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const sent = pending.length;
      const res = await fetch('/api/progress', {
        method: 'PUT',
        body: JSON.stringify(progress),
        headers: rev ? { 'X-Progress-Rev': rev } : {},
      });
      if (res.ok) {
        rev = res.headers.get('x-progress-rev') || rev;
        pending = pending.slice(sent);
        return;
      }
      if (res.status !== 409) throw new Error(SAVE_FAILED);
      // 다른 창이 먼저 저장했다: 최신 기록을 받아 같은 객체에 담고, 내 변경을 다시 얹는다.
      const fresh = await fetchFresh();
      for (const key of Object.keys(progress)) delete progress[key];
      Object.assign(progress, fresh);
      for (const change of pending) {
        try {
          change(progress);
        } catch {
          // 최신 기록에는 맞지 않는 변경(예: 끝난 시즌에 대한 것)은 건너뛴다.
        }
      }
    }
    throw new Error(SAVE_FAILED);
  }

  /** 기록을 고치고 파일에 적는다. 저장은 한 번에 하나씩 차례로 한다. 실패하면 reject. */
  function update(change) {
    // 이미 불러온 뒤라면 변경을 그 자리에서 바로 적용한다(화면이 곧바로 새 값을 본다).
    return progress ? apply(change) : load().then(() => apply(change));
  }

  async function apply(change) {
    const p = progress;
    change(p);
    pending.push(change);
    const run = chain
      .catch(() => {})
      .then(flush)
      .then(
        () => onStatus({ ok: true }),
        (error) => {
          onStatus({ ok: false, error });
          throw error;
        },
      );
    chain = run;
    await run;
    return p;
  }

  return {
    load,
    update,
    /** 못 적은 변경을 다시 적어 본다. */
    retry: () => update(() => {}),
    /** 아직 파일에 적히지 않은 변경이 있는지. */
    unsaved: () => pending.length > 0,
    /** 깨진 기록 파일을 옮겨 두었다면 그 파일 이름, 아니면 null. */
    recoveredFrom: () => recovered,
  };
}
