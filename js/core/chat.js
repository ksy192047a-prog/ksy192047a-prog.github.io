// 대화로 연습하기: 모의고사 세트의 5~7번·11번 질문을 "시험관과의 대화"로 엮는다.
// 화면과 무관한 계산만 둔다(브라우저와 테스트가 같이 쓴다).

const subjectOf = (intro) => /interview about (.+?)\.?\s*$/i.exec(intro || '')?.[1] || '';
const coachingOf = (mock, partLabel) => {
  const found = mock.review?.more?.find((m) => m.label?.startsWith(partLabel));
  return found ? { label: found.label, path: found.path } : null;
};
const pick = (q) => ({ text: q.text, ko: q.ko || '', easy: q.easy || '', sample: q.sample || '', tip: q.tip || '' });

/**
 * 세트들에서 대화 주제 목록을 만든다.
 * 주제: { id, part('5-7'|'11'), title, subject, intro, extra, coaching, turns }
 * 질문(turn): { id, no, text, ko, easy, sample, tip, prep, response } — 시간은 시험과 같다.
 */
export function chatTopics(mocks, format) {
  const p3 = format.parts.find((p) => p.id === 'p3');
  const p5 = format.parts.find((p) => p.id === 'p5');
  const responseOf = (no) => (no === 11 ? p5.response[0] : p3.response[p3.questions.indexOf(no)]);
  const prepOf = (no) => (no === 11 ? p5.prep : p3.prep);
  const turn = (id, no, q) => ({ id, no, ...pick(q), prep: prepOf(no), response: responseOf(no) });

  const topics = [];
  for (const mock of mocks) {
    if (mock.p3?.questions?.length) {
      topics.push({
        id: `${mock.id}:p3`,
        part: '5-7',
        title: mock.title,
        subject: subjectOf(mock.p3.intro),
        intro: mock.p3.intro || '',
        extra: false,
        coaching: coachingOf(mock, '파트 3'),
        turns: mock.p3.questions.map((q, i) => turn(`${mock.id}:p3:${p3.questions[i]}`, p3.questions[i], q)),
      });
    }
    if (mock.q11?.text) {
      topics.push({
        id: `${mock.id}:q11`,
        part: '11',
        title: mock.title,
        subject: '',
        intro: '',
        extra: false,
        coaching: coachingOf(mock, '파트 5'),
        turns: [turn(`${mock.id}:q11`, 11, mock.q11)],
      });
    }

    // 추가 복원 문제: "5번 · 치약"처럼 번호와 주제가 적힌 것만, 같은 주제끼리 묶는다.
    const groups = new Map();
    (mock.extras?.items || []).forEach((item, index) => {
      const m = /^(5|6|7|11)번\s*·\s*(.+)$/.exec(item.label || '');
      if (!m || !item.text) return;
      const no = Number(m[1]);
      const key = `${no === 11 ? '11' : '5-7'}|${m[2]}`;
      if (!groups.has(key)) groups.set(key, { part: no === 11 ? '11' : '5-7', subject: m[2], first: index, turns: [] });
      groups.get(key).turns.push(turn(`${mock.id}:x:${index}`, no, item));
    });
    for (const g of groups.values()) {
      topics.push({
        id: `${mock.id}:x:${g.first}`,
        part: g.part,
        title: mock.title,
        subject: g.subject,
        intro: '',
        extra: true,
        coaching: null,
        turns: g.turns.sort((a, b) => a.no - b.no),
      });
    }
  }
  return topics;
}

/** 다시 해야 할 대화가 먼저 오게 줄을 세운다: 더듬음·안 나옴 있음 → 처음 → 다 잘함. */
export function orderTopics(topics, stats) {
  const rank = (topic) => {
    const lasts = topic.turns.map((t) => stats[t.id]?.last);
    if (lasts.some((l) => l === 't' || l === 'x')) return 0;
    if (lasts.some((l) => !l)) return 1;
    return 2;
  };
  return topics
    .map((topic, index) => ({ topic, index, rank: rank(topic) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.topic);
}

/** 템플릿 카드에서 표현을 뽑는다. 빈칸(~), 한글, 자리 표시(V, Ving, 명사…)는 빼고 두 단어 이상인 것만. */
export function templatePhrases(decks) {
  const out = new Set();
  for (const deck of decks) {
    for (const card of deck.cards || []) {
      const parts = String(card.en || '')
        .replace(/\b(?:V|Ved|Ving|S|O|N)\b/g, '|')
        .split(/[^A-Za-z' -]+/);
      for (const part of parts) {
        const phrase = part.replace(/\s+/g, ' ').trim().toLowerCase();
        if (phrase.length >= 10 && phrase.includes(' ')) out.add(phrase);
      }
    }
  }
  return [...out];
}

const isLetter = (ch) => Boolean(ch) && /[A-Za-z]/.test(ch);

/** 글에서 템플릿 표현을 찾아 [{ text, key }] 조각으로 나눈다. 긴 표현이 먼저 자리를 잡는다. */
export function markTemplates(text, phrases) {
  if (!text) return [];
  const lower = text.toLowerCase();
  const ranges = [];
  for (const phrase of [...phrases].sort((a, b) => b.length - a.length)) {
    let from = 0;
    for (;;) {
      const start = lower.indexOf(phrase, from);
      if (start === -1) break;
      const end = start + phrase.length;
      from = start + 1;
      if (isLetter(lower[start - 1]) || isLetter(lower[end])) continue;
      if (ranges.some((r) => start < r.end && end > r.start)) continue;
      ranges.push({ start, end });
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  const out = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start > at) out.push({ text: text.slice(at, r.start), key: false });
    out.push({ text: text.slice(r.start, r.end), key: true });
    at = r.end;
  }
  if (at < text.length) out.push({ text: text.slice(at), key: false });
  return out;
}

/** 11번은 주제 이름이 따로 없어서, 질문 속 주장(따옴표 안)이나 질문 앞부분을 이름으로 쓴다. */
export function shortStatement(text) {
  const body = (/"([^"]+)"/.exec(text || '')?.[1] || text || '').replace(/\s+/g, ' ').trim();
  return body.length > 69 ? `${body.slice(0, 68)}…` : body;
}

/** 힌트: 질문의 뜻과 답의 첫 다섯 단어. 답을 통째로 보여 주지 않고 입을 떼게만 한다. */
export function hintFor(turn) {
  const words = String(turn.easy || turn.sample || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const start = words.length > 5 ? `${words.slice(0, 5).join(' ')} …` : words.join(' ');
  return { ko: turn.ko || '', start };
}

/** 마이크 소리 크기(0~1). samples는 0~255 값(가운데 128이 조용함). 작은 소리도 보이게 조금 키운다. */
export function levelOf(samples) {
  if (!samples.length) return 0;
  let sum = 0;
  for (const v of samples) sum += ((v - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / samples.length) * 2.5);
}
