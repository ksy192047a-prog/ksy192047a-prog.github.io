// 파트별 연습: 전체 시험에서 한 파트만 떼어 실제 시간으로 연습할 때 쓰는 계산.
// 기록은 progress.partRuns 에 따로 둔다. 전체 시험 기록(examRuns·freeRuns)이나 미션 완료에는 섞지 않는다.

/** 파트의 문제 수와 시간 설명. rule 은 exam-format.json 의 파트 하나. */
export function partTimes(rule) {
  const [first] = rule.response;
  const same = rule.response.every((s) => s === first);
  const answer = !same ? `${rule.response.join('·')}초` : rule.response.length > 1 ? `${first}초씩` : `${first}초`;
  return [`${rule.questions.length}문제`, rule.read ? `표 읽기 ${rule.read}초` : null, `준비 ${rule.prep}초`, `답변 ${answer}`].filter(Boolean).join(' · ');
}

/** 그 파트의 연습 기록. 새것이 먼저. */
export function partRuns(progress, part) {
  return (progress.partRuns || []).filter((r) => r.part === part).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** 세트의 추가 복원 문제 중 이 파트의 것("5번 · 치약", "8~10번 · …"처럼 번호로 시작한다). */
export function extrasFor(mock, rule) {
  return (mock.extras?.items || []).filter((item) => rule.questions.includes(parseInt(item.label, 10)));
}

/** 이 파트의 교정 코칭 녹음({ label, path }). 없으면 null. 자료에는 "파트 4 교정 코칭"처럼 적혀 있다. */
export function coachingFor(mock, format, part) {
  const no = format.parts.findIndex((p) => p.id === part) + 1;
  return mock.review?.more?.find((m) => m.label?.startsWith(`파트 ${no} `)) || null;
}
