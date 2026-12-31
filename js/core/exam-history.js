// 지난 시험 다시 듣기. 시험이 끝나면 결과(예상 점수, 앱이 들은 내 말, 녹음 목록)를
// 녹음과 같은 폴더의 result.json 에 담아 두고, 나중에 다시 연다.
// 녹음처럼 이 기기에만 남는다(기록/progress.json 에 넣지 않으므로 GitHub에 올라가지 않는다).

export const RESULT_NAME = 'result.json';
const QUESTIONS = Array.from({ length: 11 }, (_, i) => i + 1);
const EXTENSIONS = ['.webm', '.ogg', '.mp4'];
const pad = (n) => String(n).padStart(2, '0');

/** 시즌 안팎의 모든 시험 기록. 새것이 먼저. */
export function examRuns(progress) {
  return [...(progress.freeRuns || []), ...(progress.seasons || []).flatMap((s) => s.examRuns || [])]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** result.json 에 담을 글. blob 주소는 화면을 떠나면 쓸 수 없으니 저장된 경로만 담는다. */
export function resultFile({ mockId, completed, useMic, assessment, recordings }) {
  const kept = Object.fromEntries(Object.entries(recordings).map(([q, rec]) => [q, rec?.path ? { path: rec.path } : null]));
  return JSON.stringify({ version: 1, mockId, completed, useMic, assessment, recordings: kept });
}

/**
 * 지난 시험을 연다. get(녹음 폴더 안 경로, fetch 옵션) → Response.
 * 돌려주는 값: { completed, useMic, assessment, recordings }. 이 기기에 남은 것이 없으면 null.
 */
export async function openRun(run, get) {
  const res = await get(`${run.folder}/${RESULT_NAME}`);
  if (res.ok) {
    try {
      const saved = await res.json();
      if (saved.mockId === run.mockId && saved.recordings) return saved;
    } catch {
      // 깨진 결과 파일이면 아래에서 녹음만 찾는다
    }
  }
  // 결과 파일이 생기기 전에 본 시험: 남아 있는 녹음을 문제 번호로 찾는다.
  const found = await Promise.all(QUESTIONS.map(async (q) => {
    for (const ext of EXTENSIONS) {
      const path = `${run.folder}/q${pad(q)}${ext}`;
      if ((await get(path, { method: 'HEAD' })).ok) return [q, { path }];
    }
    return null;
  }));
  const recordings = Object.fromEntries(found.filter(Boolean));
  if (!Object.keys(recordings).length) return null;
  return { completed: Boolean(run.completed), useMic: true, assessment: null, recordings };
}

/** 저장된 시각(세계 표준시)을 이 기기의 시간으로: 2026-12-28 07:05 */
export function localDateTime(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
