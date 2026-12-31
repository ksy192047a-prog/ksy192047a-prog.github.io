// 시즌 일정: 시험일을 기준으로 12개 미션을 날짜에 나눠 놓는다.
// 선생님의 "시험 전 1주일 집중 셀프훈련 코스" 운영예시 3가지를 따른다.

export const PRESETS = {
  // 운영예시 1: 12시간 (6일 전부터)
  basic: [
    { daysBefore: 6, missions: ['m1'] },
    { daysBefore: 5, missions: ['m2'] },
    { daysBefore: 4, missions: ['m3'] },
    { daysBefore: 3, missions: ['m4'] },
    { daysBefore: 2, missions: ['m5', 'm6'] },
    { daysBefore: 1, missions: ['m7', 'm8', 'm9', 'm10', 'm11', 'm12'] },
  ],
  // 운영예시 2: 바쁜 직장인 6시간 (핵심만)
  busy: [
    { daysBefore: 5, missions: ['m1'] },
    { daysBefore: 4, missions: ['m2'] },
    { daysBefore: 3, missions: ['m3', 'm4'] },
    { daysBefore: 2, missions: ['m5', 'm6'] },
    { daysBefore: 1, missions: ['m8', 'm11', 'm12'] },
  ],
  // 운영예시 3: 시간이 많은 경우 20시간+
  plenty: [
    { daysBefore: 5, missions: ['m1', 'm2'] },
    { daysBefore: 4, missions: ['m3', 'm4'] },
    { daysBefore: 3, missions: ['m5', 'm6'] },
    { daysBefore: 2, missions: ['m7', 'm8', 'm9', 'm10'] },
    { daysBefore: 1, missions: ['m11', 'm12'] },
  ],
};

const DAY = 24 * 60 * 60 * 1000;

function toTime(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  const time = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  if (Number.isNaN(time)) throw new RangeError(`날짜 모양이 올바르지 않아요: ${date}`);
  return time;
}

/** 'YYYY-MM-DD'에 n일을 더한 날짜. */
export function addDays(date, n) {
  return new Date(toTime(date) + n * DAY).toISOString().slice(0, 10);
}

/** a에서 b까지 남은 날 수 (b가 뒤면 양수). */
export function daysBetween(a, b) {
  return Math.round((toTime(b) - toTime(a)) / DAY);
}

/** 날짜별 미션 계획을 만든다. 이미 지난 날짜에 놓일 미션은 오늘로 모은다. */
export function planSeason(examDate, today, preset) {
  const slots = PRESETS[preset];
  if (!slots) throw new RangeError(`없는 일정이에요: ${preset}`);
  if (daysBetween(today, examDate) < 0) throw new RangeError('시험일이 이미 지났어요');
  const plan = {};
  for (const slot of slots) {
    let date = addDays(examDate, -slot.daysBefore);
    if (daysBetween(today, date) < 0) date = today;
    (plan[date] ||= []).push(...slot.missions);
  }
  return plan;
}

export function stepNeedsRecording(step) {
  return step.kind === 'cards' || step.kind === 'record' || step.kind === 'exam';
}

/** missionProgress = season.missions[mission.id]. 선택 단계는 안 해도 완료다. */
export function isMissionDone(mission, missionProgress) {
  const steps = missionProgress?.steps || {};
  return mission.steps.filter((s) => !s.optional).every((s) => Boolean(steps[s.id]?.doneAt));
}

/** 홈 화면에 보여 줄 오늘의 상태. */
export function todayView(season, today, missions) {
  const byId = new Map(missions.map((m) => [m.id, m]));
  const isDone = (id) => (byId.has(id) ? isMissionDone(byId.get(id), season.missions?.[id]) : false);
  const view = { dday: daysBetween(today, season.examDate), today: [], overdue: [], upcoming: [], done: 0, total: 0 };
  for (const date of Object.keys(season.plan || {}).sort()) {
    const ids = season.plan[date];
    view.total += ids.length;
    view.done += ids.filter(isDone).length;
    const gap = daysBetween(today, date);
    if (gap > 0) view.upcoming.push({ date, ids: [...ids] });
    else (gap === 0 ? view.today : view.overdue).push(...ids.filter((id) => !isDone(id)));
  }
  return view;
}

/**
 * 시험장 모드 한 번이 미션 단계를 완료로 칠 만한지:
 * 끝까지 봤고, 마이크로 녹음이 하나라도 됐고, 미션이 정한 세트(wanted)가 있으면 그 세트여야 한다.
 */
export function examRunCompletesStep({ completed, useMic, recorded, wanted = null, mockId = null }) {
  return Boolean(completed && useMic && recorded > 0 && (!wanted || wanted === mockId));
}

/** 분을 "1시간 10분"처럼. */
export function timeLabel(minutes) {
  if (minutes < 60) return `${minutes}분`;
  return `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}`;
}

/** 일정 종류 하나의 미션 수, 전체 시간(분), 가장 긴 날의 시간(분). missions는 missions.json의 내용. */
export function presetSummary(preset, missions) {
  const minutesOf = new Map(missions.map((m) => [m.id, m.minutes || 0]));
  const days = PRESETS[preset].map((slot) => slot.missions.reduce((sum, id) => sum + (minutesOf.get(id) || 0), 0));
  return {
    count: PRESETS[preset].reduce((n, slot) => n + slot.missions.length, 0),
    minutes: days.reduce((a2, b) => a2 + b, 0),
    heaviest: Math.max(...days),
  };
}

/** 시험 날짜를 바꾼다. 일정만 오늘 기준으로 새로 짜고, 이미 한 것(미션·시험 기록)은 그대로 둔다. */
export function rescheduleSeason(season, examDate, today) {
  const plan = planSeason(examDate, today, season.preset); // 날짜가 잘못되면 여기서 RangeError
  season.examDate = examDate;
  season.plan = plan;
  return season;
}

/**
 * 미션 단계의 진행을 적는다. patch는 기존 내용에 덧붙이고(예: { recorded: 12 }),
 * doneAt을 주면 완료로 적는다. 이미 완료된 단계의 완료 시각은 바꾸지 않는다.
 */
export function recordStep(season, missionId, stepId, patch = {}, doneAt = null) {
  season.missions ||= {};
  const mission = (season.missions[missionId] ||= { steps: {} });
  mission.steps ||= {};
  const prev = mission.steps[stepId] || {};
  const next = { ...prev, ...patch };
  if (prev.doneAt) next.doneAt = prev.doneAt;
  else if (doneAt) next.doneAt = doneAt;
  mission.steps[stepId] = next;
  return next;
}
