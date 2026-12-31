// 기록 불러오기·저장, 자료 주소 만들기.
import { createProgressStore } from './core/progress-store.js';
import { recordStep } from './core/planner.js';

const statusListeners = new Set();
const store = createProgressStore({
  fetch: (url, opts) => fetch(url, opts),
  onStatus: (status) => { for (const fn of statusListeners) fn(status); },
});

export async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json();
}

/** 기록을 불러온다. 한 번 불러오면 같은 객체를 계속 돌려준다. */
export const loadProgress = () => store.load();

/** 기록을 고친 뒤 바로 저장한다. 저장하지 못하면 reject(변경은 들고 있다가 다음에 함께 저장한다). */
export const updateProgress = (change) => store.update(change);

/** 아직 저장되지 않은 변경이 있는지. */
export const hasUnsaved = () => store.unsaved();

/** 저장하지 못한 변경을 다시 저장해 본다. */
export const retrySave = () => store.retry();

/** 저장이 되거나 안 될 때마다 fn({ ok })을 부른다. */
export function onSaveStatus(fn) {
  statusListeners.add(fn);
}

/** 깨진 기록 파일을 옮겨 두었다면 그 파일 이름. */
export const recoveredFrom = () => store.recoveredFrom();

/** 원본 자료의 상대 경로를 주소로 바꾼다. 조각별로 인코딩한다. */
export function materialUrl(relPath) {
  return '/materials/' + relPath.split('/').map(encodeURIComponent).join('/');
}

export function recordingUrl(relPath) {
  return '/recordings/' + relPath.split('/').map(encodeURIComponent).join('/');
}

/** 녹음을 녹음 폴더에 저장하고 저장된 상대 경로를 돌려준다. */
export async function saveRecording(name, blob) {
  const res = await fetch('/api/recordings?name=' + encodeURIComponent(name), { method: 'POST', body: blob });
  if (!res.ok) throw new Error('녹음을 저장하지 못했어요');
  return (await res.json()).path;
}

/** 오늘 날짜를 YYYY-MM-DD(이 PC 시간 기준)로. */
export function todayString(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function activeSeason(p) {
  return p.seasons.find((s) => s.id === p.activeSeasonId) || null;
}

/** 지금 시즌의 미션 단계를 완료로 적는다(이미 완료면 완료 시각은 그대로). 시즌이 없으면 아무것도 안 한다. */
export function markStepDone(missionId, stepId, extra = {}) {
  return updateProgress((p) => {
    const season = activeSeason(p);
    if (season) recordStep(season, missionId, stepId, extra, new Date().toISOString());
  });
}

/** 지금 시즌의 미션 단계에 중간 진행(예: 녹음한 카드 수)을 적어 둔다. 완료로 만들지는 않는다. */
export function noteStepProgress(missionId, stepId, patch) {
  return updateProgress((p) => {
    const season = activeSeason(p);
    if (season) recordStep(season, missionId, stepId, patch);
  });
}
