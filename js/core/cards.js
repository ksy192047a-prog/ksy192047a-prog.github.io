// 템플릿 카드: 다음 카드 고르기와 O/△/X 기록.
// 화면과 무관한 계산만 둔다(브라우저와 테스트가 같이 쓴다).

const WEIGHTS = { new: 4, x: 6, t: 3, o: 1 };
const RATINGS = ['o', 't', 'x'];

/** 카드가 다시 나올 무게. 처음 4, X 6, △ 3, O 1. */
export function weightOf(stat) {
  if (!stat || !stat.last) return WEIGHTS.new;
  return WEIGHTS[stat.last] ?? WEIGHTS.new;
}

/** 표시(o/t/x)를 반영한 새 기록을 돌려준다. 원래 기록은 바꾸지 않는다. */
export function rateCard(stat, rating) {
  if (!RATINGS.includes(rating)) throw new RangeError(`알 수 없는 표시: ${rating}`);
  const next = { last: rating, seen: 0, o: 0, t: 0, x: 0, ...(stat || {}) };
  next.last = rating;
  next.seen += 1;
  next[rating] += 1;
  return next;
}

/**
 * 다음에 보여 줄 카드를 무게에 따라 뽑는다.
 * 방금 본 카드(lastId)는 다른 카드가 있으면 뽑지 않는다.
 * rand는 0 이상 1 미만의 수를 돌려주는 함수.
 */
export function pickNext(cards, stats, lastId, rand) {
  if (!cards.length) return null;
  const pool = cards.length > 1 ? cards.filter((c) => c.id !== lastId) : cards;
  const weights = pool.map((c) => weightOf(stats[c.id]));
  const total = weights.reduce((a, b) => a + b, 0);
  let point = rand() * total;
  for (let i = 0; i < pool.length; i += 1) {
    point -= weights[i];
    if (point < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/** 카드들의 마지막 표시별 개수. */
export function summarize(cards, stats) {
  const out = { total: cards.length, o: 0, t: 0, x: 0, unseen: 0 };
  for (const c of cards) {
    const last = stats[c.id]?.last;
    if (RATINGS.includes(last)) out[last] += 1;
    else out.unseen += 1;
  }
  return out;
}

/** 마지막 표시가 X나 △인 카드만. */
export function needsWork(cards, stats) {
  return cards.filter((c) => ['x', 't'].includes(stats[c.id]?.last));
}

const answerKey = (card) => String(card.en).toLowerCase().replace(/[^a-z0-9가-힣]+/g, ' ').trim();

/**
 * 겹치는 카드를 한 장만 남긴다: 영어 답이 같은 것, 자료에 같은 카드(sameAs)로 표시된 것.
 * 짝이 이 묶음에 없으면 그대로 둔다.
 */
export function uniqueCards(cards) {
  const ids = new Set();
  const answers = new Set();
  return cards.filter((c) => {
    const key = answerKey(c);
    if (ids.has(c.sameAs) || (key && answers.has(key))) return false;
    ids.add(c.id);
    answers.add(key);
    return true;
  });
}

/**
 * 한 바퀴: 묶음의 카드를 한 번씩만 보여 준다. 다 보기 전에는 같은 카드가 다시 나오지 않는다.
 * 이미 O인 카드는 처음 보는 카드와 틀렸던 카드(X·△)가 다 나온 뒤에 나온다.
 */
export function createRound() {
  const seen = new Set();
  return {
    rated(id) { seen.add(id); },
    done: (cards) => cards.filter((c) => seen.has(c.id)).length,
    restart(cards) { for (const c of cards) seen.delete(c.id); },
    /** 다음 카드. 한 바퀴를 다 돌았으면 null. */
    next(cards, stats, rand) {
      const left = cards.filter((c) => !seen.has(c.id));
      const first = left.filter((c) => stats[c.id]?.last !== 'o');
      return pickNext(first.length ? first : left, stats, null, rand);
    },
  };
}
