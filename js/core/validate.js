// 데이터 파일 형식 검사. 오류 문장 목록을 돌려준다(없으면 빈 배열).

const PARTS = ['3-4', '5-7', '8-10', '11'];
const filled = (v) => typeof v === 'string' && v.trim() !== '';

/** 모의고사 세트 하나를 검사한다. */
export function validateMock(mock) {
  const errors = [];
  if (!mock || typeof mock !== 'object') return ['세트가 객체가 아니에요'];
  if (!filled(mock.id)) errors.push('id가 비어 있어요');
  if (!filled(mock.title)) errors.push('title이 비어 있어요');
  if (!['class', 'restore'].includes(mock.source)) errors.push(`source가 올바르지 않아요: ${mock.source}`);

  let usesPage = false;
  const page = (item) => {
    if (item?.page === undefined) return false;
    usesPage = true;
    return Number.isInteger(item.page) && item.page > 0;
  };

  for (const key of ['q1', 'q2']) {
    const item = mock[key];
    if (!page(item) && !filled(item?.text)) errors.push(`${key}: 지문(text) 또는 쪽(page)이 필요해요`);
    if (mock.source === 'restore' && item && !item.practiceOnly) errors.push(`${key}: 복원자료 세트의 지문은 practiceOnly 표시가 필요해요`);
  }
  for (const key of ['q3', 'q4']) {
    const item = mock[key];
    if (!page(item) && !filled(item?.image) && !filled(item?.sceneKo)) {
      errors.push(`${key}: 쪽(page), 사진(image), 상황 설명(sceneKo) 중 하나가 필요해요`);
    }
  }

  const three = (key, list) => {
    if (!Array.isArray(list) || list.length !== 3) {
      errors.push(`${key}.questions: 질문이 3개여야 해요`);
      return;
    }
    list.forEach((qa, i) => {
      if (!filled(qa?.text)) errors.push(`${key}.questions[${i}]: text가 비어 있어요`);
    });
  };
  if (!mock.p3) errors.push('p3이 없어요');
  else three('p3', mock.p3.questions);

  if (!mock.p4) errors.push('p4가 없어요');
  else {
    three('p4', mock.p4.questions);
    if (!page(mock.p4)) {
      const table = mock.p4.table;
      if (!table) errors.push('p4: 표(table) 또는 쪽(page)이 필요해요');
      else {
        if (!filled(table.title)) errors.push('p4.table: title이 비어 있어요');
        if (!Array.isArray(table.rows) || !table.rows.length) errors.push('p4.table: rows가 비어 있어요');
        if (mock.source === 'restore' && !mock.p4.reconstructed) errors.push('p4: 다시 만든 표는 reconstructed 표시가 필요해요');
      }
    }
  }

  if (!filled(mock.q11?.text)) errors.push('q11: text가 비어 있어요');
  if (usesPage && !filled(mock.pdf)) errors.push('pdf: 쪽(page)을 쓰는 세트는 pdf 경로가 필요해요');
  return errors;
}

/** 세트가 가리키는 자료 파일의 상대 경로들(있는지 확인할 때 쓴다). */
export function mockMaterialPaths(mock) {
  const paths = [];
  if (mock.pdf) paths.push(mock.pdf);
  if (mock.from) paths.push(mock.from);
  for (const key of ['q3', 'q4']) if (mock[key]?.image) paths.push(mock[key].image);
  for (const part of [mock.p3, mock.p4]) for (const qa of part?.questions || []) if (qa.audio) paths.push(qa.audio);
  if (mock.review?.audio) paths.push(mock.review.audio);
  if (mock.review?.notes) paths.push(mock.review.notes);
  for (const item of mock.review?.more || []) paths.push(item.path);
  return paths;
}

const STEP_KINDS = ['listen', 'cards', 'record', 'exam', 'check'];

/** 미션 목록을 검사한다. decks: 카드 묶음들, mockIds: 모의고사 세트 id들. */
export function validateMissions(missions, { decks = [], mockIds = [] } = {}) {
  const errors = [];
  if (!Array.isArray(missions)) return ['미션 목록이 배열이 아니에요'];
  for (let i = 1; i <= 12; i += 1) {
    if (missions[i - 1]?.id !== `m${i}`) errors.push(`${i}번째 미션의 id가 m${i}가 아니에요`);
  }
  if (missions.length > 12) errors.push('미션이 12개보다 많아요');
  for (const mission of missions) {
    const where = mission?.id || '?';
    if (!filled(mission?.title)) errors.push(`${where}: title이 비어 있어요`);
    if (!(mission?.minutes > 0)) errors.push(`${where}: minutes가 올바르지 않아요`);
    if (!Array.isArray(mission?.steps) || !mission.steps.length) {
      errors.push(`${where}: 단계(steps)가 없어요`);
      continue;
    }
    const seen = new Set();
    for (const step of mission.steps) {
      const at = `${where}/${step?.id || '?'}`;
      if (!filled(step?.id)) errors.push(`${at}: 단계 id가 비어 있어요`);
      else if (seen.has(step.id)) errors.push(`${at}: 단계 id ${step.id}가 겹쳐요`);
      seen.add(step?.id);
      if (!filled(step?.title)) errors.push(`${at}: title이 비어 있어요`);
      if (!STEP_KINDS.includes(step?.kind)) {
        errors.push(`${at}: 단계 종류가 올바르지 않아요: ${step?.kind}`);
        continue;
      }
      if (step.kind === 'cards') {
        const deck = decks.find((d) => d.part === step.deck?.part);
        if (!deck) errors.push(`${at}: 없는 카드 파트예요: ${step.deck?.part}`);
        else {
          for (const g of step.deck.groups || []) {
            if (!deck.groups.some((x) => x.id === g)) errors.push(`${at}: 없는 카드 묶음이에요: ${g}`);
          }
        }
      }
      if ((step.kind === 'cards' || step.kind === 'record') && !(Number.isInteger(step.count) && step.count > 0)) {
        errors.push(`${at}: count(몇 번 녹음하면 완료인지)가 필요해요`);
      }
      if (step.kind === 'exam' && step.mock && !mockIds.includes(step.mock)) {
        errors.push(`${at}: 없는 모의고사 세트예요: ${step.mock}`);
      }
    }
  }
  return errors;
}

/** 미션들이 가리키는 자료 파일의 상대 경로들(겹치는 것은 한 번만). */
export function missionMaterialPaths(missions) {
  const paths = new Set();
  for (const mission of missions) {
    for (const step of mission.steps || []) {
      for (const a of step.audio || []) paths.add(a);
      for (const p of step.pdfs || []) paths.add(p.path);
    }
  }
  return [...paths];
}

/** 템플릿 카드 묶음 하나를 검사한다. */
export function validateDeck(deck) {
  const errors = [];
  if (!deck || typeof deck !== 'object') return ['묶음이 객체가 아니에요'];
  if (!PARTS.includes(deck.part)) errors.push(`part가 올바르지 않아요: ${deck.part}`);
  if (!filled(deck.title)) errors.push('title이 비어 있어요');
  if (!Array.isArray(deck.groups) || !deck.groups.length) errors.push('groups가 비어 있어요');
  if (!Array.isArray(deck.cards)) errors.push('cards가 배열이 아니에요');

  const groupIds = new Set();
  for (const g of deck.groups || []) {
    if (!filled(g.id)) errors.push('id가 없는 group이 있어요');
    if (!filled(g.title)) errors.push(`group ${g.id}: title이 비어 있어요`);
    if (groupIds.has(g.id)) errors.push(`group id 중복: ${g.id}`);
    groupIds.add(g.id);
  }

  const seen = new Set();
  for (const c of deck.cards || []) {
    const name = c?.id || '(id 없음)';
    if (!filled(c?.id)) errors.push('id가 없는 카드가 있어요');
    else if (seen.has(c.id)) errors.push(`카드 id 중복: ${c.id}`);
    seen.add(c?.id);
    if (!groupIds.has(c?.group)) errors.push(`카드 ${name}: 없는 group이에요: ${c?.group}`);
    if (!filled(c?.ko)) errors.push(`카드 ${name}: ko가 비어 있어요`);
    if (!filled(c?.en)) errors.push(`카드 ${name}: en이 비어 있어요`);
    if (c?.note !== undefined && !filled(c.note)) errors.push(`카드 ${name}: note가 비어 있어요`);
  }
  return errors;
}
