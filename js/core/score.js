// 예상 점수 어림하기. 화면과 상관없는 계산만 한다.
// 앱이 들은 글자(음성 인식), 말한 시간 기록, 문제 정보를 받아 문항 점수와 이유를 돌려준다.
// 실제 채점관의 점수가 아니라 참고용 어림이다. 기준값은 data/scoring.json 에 있다.
import { templatePhrases } from './chat.js';

const NUMBER_WORDS = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18',
  nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', noon: '12',
};

const clamp = (v) => Math.max(0, Math.min(1, v));
const mean = (list) => {
  const real = list.filter((v) => v !== null && v !== undefined);
  return real.length ? real.reduce((a, b) => a + b, 0) / real.length : null;
};
const round1 = (v) => Math.round(v * 10) / 10;
const note = (tone, text) => ({ tone, text });

/** 말을 낱말로 나눈다. 시각(1:00 → 1), 오전·오후(a.m. → am), 서수(15th → 15)는 한 모양으로 맞춘다. */
export function words(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\b([ap])\.\s?m\.?/g, '$1m')
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/(\d+):00\b/g, '$1')
    .match(/\d+(?::\d+)?|[a-z]+(?:'[a-z]+)*/g) || [];
}

/** 낱말의 여러 모양(복수·과거·진행, 숫자를 글로 쓴 것)을 하나의 열쇠로 만든다. 보여 주는 용도가 아니다. */
function keyOf(word) {
  if (/^\d/.test(word)) return word;
  let s = word.replace(/'.*$/, '');
  if (NUMBER_WORDS[s]) return NUMBER_WORDS[s];
  let cut = false;
  if (s.length > 5 && s.endsWith('ing')) { s = s.slice(0, -3); cut = true; } else if (s.length > 4 && s.endsWith('ed')) { s = s.slice(0, -2); cut = true; } else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (cut && s.length > 3 && s.at(-1) === s.at(-2) && !'ls'.includes(s.at(-1))) s = s.slice(0, -1); // running → run
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1); // close·closed, movie·movies
  if (s.length > 3 && s.endsWith('y')) s = `${s.slice(0, -1)}i`; // study·studies
  return NUMBER_WORDS[s] || s;
}

/** 흔한 말을 뺀 핵심 낱말의 열쇠 → 처음 나온 모양. */
function keyForms(text, stopwords = []) {
  const stop = new Set(stopwords);
  const forms = new Map();
  for (const w of words(text)) {
    const bare = w.replace(/'.*$/, '');
    if (stop.has(w) || stop.has(bare)) continue;
    const key = keyOf(w);
    if (key.length < 2 && !/^\d/.test(key)) continue;
    if (!forms.has(key)) forms.set(key, w);
  }
  return forms;
}

/** 핵심 낱말(열쇠)만 뽑는다. */
export function keywords(text, stopwords = []) {
  return [...keyForms(text, stopwords).keys()];
}

/** 지문 읽기: 지문의 낱말이 내 말에 순서대로 몇 개나 들어 있는지(가장 긴 공통 순서). */
export function readAloud(target, said) {
  const original = words(target);
  const a = original.map(keyOf);
  const b = words(said).map(keyOf);
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const missed = [];
  let i = 0;
  let j = 0;
  while (i < n) {
    if (j < m && a[i] === b[j]) { i += 1; j += 1; } else if (j < m && table[i][j + 1] >= table[i + 1][j]) j += 1;
    else { missed.push(original[i]); i += 1; }
  }
  const matched = n ? table[0][0] : 0;
  return { total: n, matched, rate: n ? matched / n : 0, missed };
}

/**
 * 0.1초마다 적은 소리 크기(0~1)에서 말한 시간을 잰다.
 * 주변 소리보다 뚜렷이 큰 소리만 말로 세고, 낱말 사이의 짧은 틈(0.3초 이하)은 말한 시간에 넣는다.
 */
export function voiceStats(levels, stepMs = 100) {
  if (!levels.length) return { seconds: 0, speech: 0, ratio: 0, longestPause: 0, startDelay: 0 };
  const sorted = [...levels].sort((x, y) => x - y);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const threshold = Math.min(Math.max(0.05, floor * 2.5), 0.12);
  const loud = levels.map((v) => v >= threshold);
  const maxGap = Math.round(300 / stepMs);

  // 말 사이의 짧은 틈을 메운다.
  let last = -1;
  for (let k = 0; k < loud.length; k += 1) {
    if (!loud[k]) continue;
    if (last >= 0 && k - last - 1 > 0 && k - last - 1 <= maxGap) for (let g = last + 1; g < k; g += 1) loud[g] = true;
    last = k;
  }
  // 0.1초짜리 딸깍 소리는 말이 아니다.
  for (let k = 0; k < loud.length; k += 1) {
    if (loud[k] && !loud[k - 1] && !loud[k + 1]) loud[k] = false;
  }

  const first = loud.indexOf(true);
  const end = loud.lastIndexOf(true);
  let frames = 0;
  let pause = 0;
  let longest = 0;
  for (let k = 0; k < loud.length; k += 1) {
    if (loud[k]) { frames += 1; pause = 0; } else if (k > first && k < end && first >= 0) { pause += 1; longest = Math.max(longest, pause); }
  }
  const sec = (count) => (count * stepMs) / 1000;
  return {
    seconds: sec(levels.length),
    speech: sec(frames),
    ratio: frames / levels.length,
    longestPause: sec(longest),
    startDelay: sec(first < 0 ? levels.length : first),
  };
}

const PART_OF = { 1: 'p1', 2: 'p1', 3: 'p2', 4: 'p2', 5: 'p3', 6: 'p3', 7: 'p3', 8: 'p4', 9: 'p4', 10: 'p4', 11: 'p5' };
const DECK_OF = { p2: '3-4', p3: '5-7', p4: '8-10', p5: '11' };

/** 세트에서 그 문항의 채점에 쓸 자료를 모은다. */
export function questionMaterial(mock, q, format, decks = []) {
  const part = PART_OF[q];
  const rule = format.parts.find((p) => p.questions.includes(q));
  const seconds = rule.response[rule.questions.indexOf(q)];
  let item = {};
  if (q <= 4) item = mock[`q${q}`] || {};
  else if (q <= 7) item = mock.p3?.questions?.[q - 5] || {};
  else if (q <= 10) item = mock.p4?.questions?.[q - 8] || {};
  else item = mock.q11 || {};
  return {
    q,
    part,
    max: q === 11 ? 5 : 3,
    seconds,
    target: q <= 2 ? item.text || '' : '',
    question: q >= 5 ? item.text || '' : '',
    references: (q <= 4 ? [item.answerEn] : [item.sample, item.easy]).filter(Boolean),
    phrases: DECK_OF[part] ? templatePhrases(decks.filter((d) => d.part === DECK_OF[part])) : [],
  };
}

function ratioTarget(seconds, targets) {
  return (targets.speechRatio.find(([limit]) => seconds <= limit) || targets.speechRatio.at(-1))[1];
}

function paceScore(wpm, range) {
  if (wpm >= range.min && wpm <= range.max) return 1;
  if (wpm < range.min) return wpm <= range.slow ? 0.3 : 0.3 + 0.7 * ((wpm - range.slow) / (range.min - range.slow));
  return wpm >= range.fast ? 0.6 : 1 - 0.4 * ((wpm - range.max) / (range.fast - range.max));
}

/** 전달(말한 비율·멈춤·시작·속도·또렷함)을 0~1로 잰다. */
function delivery({ said, seconds, voice, confidence, part }, targets, notes) {
  const scores = [];
  if (voice) {
    if (part !== 'p1') {
      const ratio = clamp(voice.ratio / ratioTarget(seconds, targets));
      scores.push(ratio);
      notes.push(note(ratio >= 1 ? 'good' : ratio < 0.7 ? 'fix' : 'info', `답변 시간 ${seconds}초 중 약 ${Math.round(voice.speech)}초를 말했어요.`));
    }
    const { fine, bad } = targets.pause;
    scores.push(clamp((bad - voice.longestPause) / (bad - fine)));
    if (voice.longestPause >= 3) notes.push(note('fix', `중간에 ${Math.round(voice.longestPause)}초쯤 멈췄어요. 멈추기보다 아는 표현으로 이어 가 보세요.`));
    scores.push(clamp((targets.startDelay.bad - voice.startDelay) / (targets.startDelay.bad - targets.startDelay.fine)));
    if (voice.startDelay >= 3) notes.push(note('fix', `시작이 ${Math.round(voice.startDelay)}초쯤 늦었어요.`));
  }
  let wpm = null;
  if (voice && voice.speech >= 3) {
    wpm = Math.round((said.length / voice.speech) * 60);
    scores.push(paceScore(wpm, targets.pace));
    if (wpm < targets.pace.min) notes.push(note('fix', `말이 느린 편이에요 (말하는 동안 1분에 ${wpm}단어쯤).`));
  } else if (!voice) {
    wpm = Math.round((said.length / seconds) * 60);
    scores.push(paceScore(wpm, targets.paceWithoutMeter));
  }
  if (confidence) {
    const clear = clamp((confidence - targets.confidence.low) / (targets.confidence.high - targets.confidence.low));
    scores.push(clear);
    if (clear < 0.5) notes.push(note('fix', '음성 인식이 확신하지 못한 부분이 많아요. 또박또박, 강세를 살려 말해 보세요.'));
  }
  return { score: mean(scores), wpm };
}

const found = (text, list) => list.filter((m) => text.includes(` ${m} `));

function ratingFrom(value, cuts, max) {
  const at = cuts.findIndex((cut) => value >= cut);
  return at < 0 ? 1 : max - at;
}

/**
 * 한 문항의 답을 살펴본다.
 * input = { q, part, max, seconds, target, question, references, phrases, transcript, heard, confidence, voice }
 * 돌려주는 값 = { q, max, rating(판단 못 하면 null), judged, parts: { delivery, language, content }, facts, notes: [{ tone: 'good'|'fix'|'info', text }] }
 */
export function analyzeAnswer(input, data) {
  const { q, part, max, seconds, target = '', question = '', references = [], phrases = [], transcript = '', heard = true, confidence = null, voice = null } = input;
  const targets = data.targets;
  const said = words(transcript);
  const notes = [];
  const facts = { words: said.length, seconds, speech: voice ? round1(voice.speech) : null };
  const result = { q, max, rating: null, judged: false, parts: { delivery: null, language: null, content: null }, facts, notes, transcript: said.length ? String(transcript).trim() : '' };

  if (!said.length) {
    if (voice ? voice.speech < 1 : heard) {
      notes.push(note('fix', '말소리가 거의 들리지 않았어요.'));
      return { ...result, facts: { ...facts, silent: true }, rating: 0, judged: true };
    }
    notes.push(note('info', heard
      ? '말은 했지만 글자로 바꾸지 못했어요. 발음이 또렷하지 않았거나 인터넷이 끊겼을 수 있어요.'
      : '음성 인식을 쓰지 못해서 무슨 말을 했는지 보지 못했어요.'));
    if (voice) notes.push(note('info', `답변 시간 ${seconds}초 중 약 ${Math.round(voice.speech)}초를 말했어요.`));
    return result;
  }

  const text = ` ${said.join(' ')} `;
  const d = delivery({ said, seconds, voice, confidence, part }, targets, notes);
  result.parts.delivery = d.score;
  facts.wpm = d.wpm;

  // 1~2번: 지문을 얼마나 알아듣게 읽었는지가 가장 크다.
  if (part === 'p1') {
    if (!words(target).length) {
      notes.unshift(note('info', '이 세트에는 지문 글이 없어서, 지문대로 읽었는지는 보지 못했어요.'));
      return result;
    }
    const read = readAloud(target, transcript);
    facts.matched = read.matched;
    facts.total = read.total;
    result.parts.content = read.rate;
    notes.unshift(note(read.rate >= 0.9 ? 'good' : 'fix', `지문 ${read.total}단어 중 ${read.matched}단어를 알아들었어요.`));
    if (read.missed.length && read.rate < 0.98) notes.splice(1, 0, note('info', `못 알아들은 단어: ${read.missed.slice(0, 8).join(', ')}${read.missed.length > 8 ? ' …' : ''}`));
    const rule = targets.readAloud;
    const value = rule.accuracy * read.rate + rule.delivery * (d.score ?? read.rate);
    return { ...result, judged: true, rating: value >= rule.cut3 ? 3 : value >= rule.cut2 ? 2 : 1 };
  }

  // 내용: 말한 양과 질문·모범 답의 핵심 낱말
  const enough = Math.round(seconds * targets.wordsPerSecond);
  const volume = clamp(said.length / enough);
  facts.enough = enough;
  notes.unshift(note(volume >= 1 ? 'good' : volume < 0.6 ? 'fix' : 'info', volume >= 1
    ? `${said.length}단어를 말했어요. 양은 넉넉해요.`
    : `${said.length}단어를 말했어요. 이 문제는 ${enough}단어쯤이면 넉넉해요.`));

  const saidKeys = new Set(keywords(transcript, data.stopwords));
  const share = (source) => {
    const keys = keywords(source, data.stopwords);
    return keys.length ? keys.filter((k) => saidKeys.has(k)).length / keys.length : null;
  };
  const refShare = references.map(share).filter((v) => v !== null);
  const bestRef = refShare.length ? Math.max(...refShare) : null;
  const qShare = question ? share(question) : null;
  let relevance = null;
  if (part === 'p2') {
    const markers = clamp(found(text, data.markers.picture).length / 4);
    relevance = Math.max(markers, bestRef === null ? 0 : clamp(bestRef / targets.relevance.picture));
    if (markers < 0.5) notes.push(note('fix', '사진 묘사 틀(장소 → 가운데 → 왼쪽·오른쪽 → 배경)을 잇는 말이 적었어요.'));
  } else if (part === 'p4') {
    relevance = bestRef !== null ? clamp(bestRef / targets.relevance.table) : qShare === null ? null : clamp(qShare / targets.relevance.question);
    if (bestRef === null) notes.push(note('info', '이 세트는 글로 된 모범 답이 없어서, 표의 정보를 맞게 말했는지는 보지 못했어요.'));
    else if (relevance < 0.7) notes.push(note('fix', '모범 답에 있는 표의 정보(날짜·시간·이름)가 일부 들리지 않았어요.'));
  } else {
    const byQuestion = qShare === null ? null : clamp(qShare / targets.relevance.question);
    const byReference = bestRef === null ? null : clamp(bestRef / targets.relevance.reference);
    relevance = byQuestion === null && byReference === null ? null : Math.max(byQuestion ?? 0, byReference ?? 0);
    if (relevance !== null && relevance < 0.5) {
      const missing = [...keyForms(question, data.stopwords)].filter(([key]) => !saidKeys.has(key)).map(([, form]) => form).slice(0, 4);
      notes.push(note('fix', `질문의 핵심 단어가 답에 거의 없어요${missing.length ? ` (예: ${missing.join(', ')})` : ''}. 질문의 말을 그대로 받아서 시작해 보세요.`));
    }
  }

  let structure = null;
  let hasOpinion = true;
  if (part === 'p5') {
    hasOpinion = found(text, data.markers.opinion).length > 0;
    const reasons = found(text, data.markers.reason).length;
    const wrap = found(text, data.markers.example).length + found(text, data.markers.closing).length > 0;
    structure = (hasOpinion ? 0.4 : 0) + (reasons >= 2 ? 0.4 : reasons === 1 ? 0.2 : 0) + (wrap ? 0.2 : 0);
    if (!hasOpinion) notes.push(note('fix', '주장 문장(I agree / I think …)이 들리지 않았어요.'));
    if (reasons < 2) notes.push(note('fix', '이유를 잇는 말(First of all, Also, because)이 부족해요.'));
    if (!wrap) notes.push(note('info', '예시나 마무리 문장(For example, Therefore)을 넣으면 더 좋아요.'));
  }
  const content = part === 'p5'
    ? 0.4 * volume + 0.3 * (relevance ?? volume) + 0.3 * structure
    : 0.5 * volume + 0.5 * (relevance ?? volume);
  result.parts.content = content;

  // 언어: 이어 주는 말, 낱말의 다양함, 템플릿 표현
  const unique = new Set(said);
  const connectorTarget = (targets.connectors.find(([limit]) => seconds <= limit) || targets.connectors.at(-1))[1];
  const connectors = clamp(data.markers.connectors.filter((c) => unique.has(c)).length / connectorTarget);
  const variety = said.length >= 10 ? clamp((unique.size / said.length - (said.length > 60 ? 0.3 : 0.4)) / 0.2) : null;
  const hits = found(text, phrases);
  const bonus = phrases.length ? 0.15 * clamp(hits.length / (seconds >= 60 ? 3 : 1)) : 0;
  result.parts.language = clamp(mean([connectors, variety]) + bonus);
  facts.templates = hits.length;
  if (hits.length) notes.push(note('good', `템플릿 표현을 썼어요: ${hits.slice(0, 3).join(' / ')}`));
  else if (phrases.length) notes.push(note('info', '템플릿 표현은 들리지 않았어요.'));

  const w = targets.weights;
  const deliveryScore = d.score ?? content;
  const value = w.content * content + w.delivery * deliveryScore + w.language * result.parts.language;
  let rating = ratingFrom(value, max === 5 ? targets.cuts5 : targets.cuts3, max);

  // 넘을 수 없는 선. 문법과 실제 발음은 앱이 못 보므로 높은 점수는 까다롭게 준다:
  // 너무 짧거나 질문과 상관없으면 낮게, 내용이 얇으면 만점 불가, 11번은 말한 양과 주장이 있어야 높은 점수.
  const caps = targets.caps;
  const offTopic = (part === 'p3' || part === 'p5') && relevance !== null && relevance < 0.15 && said.length >= 6;
  if (max === 5) {
    const byLength = caps.q11Words.find(([limit]) => said.length < limit);
    if (byLength) rating = Math.min(rating, byLength[1]);
    if (!hasOpinion) rating = Math.min(rating, 3);
    if (offTopic) rating = Math.min(rating, 2);
  } else if (volume < caps.tooShort || offTopic) rating = Math.min(rating, 1);
  else if (content < caps.topContent) rating = Math.min(rating, max - 1);

  return { ...result, judged: true, rating };
}

/** 점수(0~200)에 맞는 등급. */
export function gradeFor(score, data) {
  return data.levels.table.find((l) => score >= l.min && score <= l.max) || null;
}

/** 내가 직접 점수를 고를 수 있는 문항: 답할 차례까지 갔는데 앱이 채점하지 못했거나, 말소리가 안 들려 0점이 된 문항. */
export function needsSelfRating(item) {
  return !item.skipped && (item.rating === null || Boolean(item.facts?.silent));
}

/** 앱이 채점하지 못한 문항을 내가 고른 점수(self: 문항 번호 → 점수)로 채운다. 앱이 채점한 문항은 그대로 둔다. */
export function applySelfRatings(items, self = {}) {
  return items.map((a) => {
    const rating = self[a.q];
    if (!needsSelfRating(a) || !Number.isInteger(rating) || rating < 0 || rating > a.max) return a;
    return { ...a, rating, judged: true, bySelf: true, facts: { ...a.facts, silent: false } };
  });
}

/** 문항 점수들을 200점 기준의 범위와 등급으로 바꾼다. 판단한 문항이 너무 적으면 점수를 내지 않는다. */
export function estimateScore(results, data) {
  const judged = results.filter((r) => r.judged && r.rating !== null);
  const raw = judged.reduce((sum, r) => sum + r.rating, 0);
  const rawMax = judged.reduce((sum, r) => sum + r.max, 0);
  const base = { judged: judged.length, total: results.length, raw, rawMax };
  const empty = { score: null, low: null, high: null, grade: null, gradeLow: null, gradeHigh: null, band: null };
  // 절반 넘게 말소리가 없으면 마이크 문제(음소거·다른 마이크)일 가능성이 크다. 0점으로 보여 주지 않는다.
  if (judged.length && judged.filter((r) => r.facts?.silent).length * 2 > judged.length) return { ...base, ...empty, reason: 'silent' };
  if (judged.length < data.conversion.minJudged) return { ...base, score: null, low: null, high: null, grade: null, gradeLow: null, gradeHigh: null, band: null };
  const score = Math.round(((raw / rawMax) * 200) / 10) * 10;
  const spread = judged.length === results.length && !judged.some((r) => r.bySelf) ? data.conversion.spread : data.conversion.spreadWhenMissing;
  const low = Math.max(0, score - spread);
  const high = Math.min(200, score + spread);
  return {
    ...base,
    score,
    low,
    high,
    grade: gradeFor(score, data),
    gradeLow: gradeFor(low, data),
    gradeHigh: gradeFor(high, data),
    band: data.bands.find((b) => score >= b.min && score <= b.max) || null,
  };
}

/**
 * 직접 고른 점수까지 넣은 문항들과 예상 점수. { items, total }
 * 절반 넘게 무음이면 마이크 문제로 보고, 고르지 않은 무음 문항은 0점이 아니라 "판단 못 함"으로 둔다.
 */
export function gradeWithSelf(items, self, data) {
  const muted = estimateScore(items, data).reason === 'silent';
  const base = muted ? items.map((a) => (a.facts?.silent ? { ...a, rating: null, judged: false } : a)) : items;
  const graded = applySelfRatings(base, self);
  const total = estimateScore(graded, data);
  return { items: graded, total: muted && total.score === null ? { ...total, reason: 'silent' } : total };
}
