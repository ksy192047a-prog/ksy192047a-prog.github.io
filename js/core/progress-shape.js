// 기록의 기본 모양과 모양 검사. PC 서버와 휴대폰(서비스 워커)이 같이 쓴다.

export function defaultProgress() {
  return {
    version: 1,
    activeSeasonId: null,
    seasons: [],
    cards: {},
    settings: { voice: null, rate: 1 },
  };
}

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** 기록이 앱이 읽을 수 있는 모양인지. 틀리면 화면이 전부 멈추므로 저장 전에 본다. */
export function isValidProgress(data) {
  if (!isPlainObject(data)) return false;
  if (!Array.isArray(data.seasons) || !isPlainObject(data.cards)) return false;
  if (data.settings !== undefined && !isPlainObject(data.settings)) return false;
  if (data.freeRuns !== undefined && !Array.isArray(data.freeRuns)) return false;
  if (data.partRuns !== undefined && !Array.isArray(data.partRuns)) return false;
  if (data.chat !== undefined && !isPlainObject(data.chat)) return false;
  return data.seasons.every(
    (s) =>
      isPlainObject(s) &&
      typeof s.id === 'string' &&
      (s.plan === undefined || isPlainObject(s.plan)) &&
      (s.missions === undefined || isPlainObject(s.missions)) &&
      (s.examRuns === undefined || Array.isArray(s.examRuns)),
  );
}
