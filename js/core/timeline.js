// 모의고사 세트 → 시험 진행 단계 목록.
// 실제 시험 흐름: 안내문 → (질문) → "Begin preparing now." 삐 → 준비 → "Begin speaking now." 삐 → 답변.

const TOTAL = 11;

function readBody(item, mock) {
  if (item.page) return { type: 'pdf', file: mock.pdf, page: item.page, crop: item.crop || 'text', ...(item.text ? { text: item.text } : {}) };
  return { type: 'text', text: item.text || '' };
}

function pictureBody(item, mock) {
  if (item.page) return { type: 'pdf', file: mock.pdf, page: item.page, crop: item.crop || 'picture' };
  if (item.image) return { type: 'image', src: item.image };
  return { type: 'scene', sceneKo: item.sceneKo || '' };
}

function tableBody(p4, mock) {
  if (p4.page) return { type: 'pdf', file: mock.pdf, page: p4.page, crop: p4.crop || 'table' };
  return { type: 'table', table: p4.table, reconstructed: Boolean(p4.reconstructed) };
}

/** 질문 한 개를 들려주는 단계. 음성 파일이 있으면 파일, 없으면 읽기 음성. */
function questionStep(q, qa, screen) {
  if (qa.audio) return { kind: 'audio', q, purpose: 'question', src: qa.audio, text: qa.text, screen };
  return { kind: 'say', q, purpose: 'question', text: qa.text, screen };
}

/** only: 파트 id(p1~p5)를 주면 그 파트만(파트별 연습), 없으면 시험 전체. */
export function buildTimeline(mock, format, only = null) {
  const steps = [];
  const cues = format.cues;
  const part = (id) => format.parts.find((p) => p.id === id);
  const title = (q) => `Question ${q} of ${TOTAL}`;

  const directions = (heading, text) => {
    steps.push({ kind: 'directions', text, screen: { title: heading, body: { type: 'directions', heading, text }, timer: null } });
  };

  // 준비 → 답변 한 묶음. base는 화면의 공통 부분.
  const prepAndRecord = (q, base, prep, response) => {
    const prepScreen = { ...base, timer: 'prep', timerSeconds: prep };
    const responseScreen = { ...base, timer: 'response', timerSeconds: response };
    steps.push({ kind: 'say', q, text: cues.prepare, screen: prepScreen });
    steps.push({ kind: 'beep', q, screen: prepScreen });
    steps.push({ kind: 'wait', q, purpose: 'prep', seconds: prep, screen: prepScreen });
    steps.push({ kind: 'say', q, text: cues.speak, screen: responseScreen });
    steps.push({ kind: 'beep', q, screen: responseScreen });
    steps.push({ kind: 'record', q, seconds: response, screen: responseScreen });
  };

  const build = {
    // 1~2번 지문 읽기
    p1() {
      const p1 = part('p1');
      directions(p1.title, p1.directions);
      [mock.q1, mock.q2].forEach((item, i) => {
        const q = p1.questions[i];
        const base = { title: title(q), body: readBody(item, mock) };
        if (item.practiceOnly) base.badge = '연습용 지문';
        prepAndRecord(q, base, p1.prep, p1.response[i]);
      });
    },

    // 3~4번 사진 묘사
    p2() {
      const p2 = part('p2');
      directions(p2.title, p2.directions);
      [mock.q3, mock.q4].forEach((item, i) => {
        const q = p2.questions[i];
        prepAndRecord(q, { title: title(q), body: pictureBody(item, mock) }, p2.prep, p2.response[i]);
      });
    },

    // 5~7번 질문 답하기: 질문이 화면에도 보인다
    p3() {
      const p3 = part('p3');
      directions(p3.title, p3.directions);
      const introBody = { type: 'text', text: mock.p3.intro || '' };
      if (mock.p3.intro) {
        steps.push({ kind: 'say', purpose: 'intro', text: mock.p3.intro, screen: { title: 'Questions 5-7', body: introBody, timer: null } });
      }
      mock.p3.questions.forEach((qa, i) => {
        const q = p3.questions[i];
        const base = { title: title(q), body: introBody, questionText: qa.text };
        steps.push(questionStep(q, qa, { ...base, timer: null }));
        prepAndRecord(q, base, p3.prep, p3.response[i]);
      });
    },

    // 8~10번 표 보고 답하기: 표를 45초 읽고, 질문은 소리로만
    p4() {
      const p4 = part('p4');
      directions(p4.title, p4.directions);
      const table = tableBody(mock.p4, mock);
      const tableBase = { title: 'Questions 8-10', body: table };
      if (mock.p4.reconstructed) tableBase.badge = '답안에 맞춰 다시 만든 표';
      const readScreen = { ...tableBase, timer: 'prep', timerSeconds: p4.read };
      steps.push({ kind: 'say', text: cues.prepare, screen: readScreen });
      steps.push({ kind: 'beep', screen: readScreen });
      steps.push({ kind: 'wait', purpose: 'read', seconds: p4.read, screen: readScreen });
      if (mock.p4.intro) {
        steps.push({ kind: 'say', purpose: 'intro', text: mock.p4.intro, screen: { ...tableBase, timer: null } });
      }
      mock.p4.questions.forEach((qa, i) => {
        const q = p4.questions[i];
        const base = { ...tableBase, title: title(q) };
        const listen = { ...base, timer: null };
        steps.push(questionStep(q, qa, listen));
        if (q === 10) {
          steps.push({ kind: 'say', text: cues.again, screen: listen });
          steps.push(questionStep(q, qa, listen));
        }
        prepAndRecord(q, base, p4.prep, p4.response[i]);
      });
    },

    // 11번 의견 말하기: 질문을 보여 주고 읽어 준 뒤 준비
    p5() {
      const p5 = part('p5');
      directions(p5.title, p5.directions);
      const q11 = p5.questions[0];
      const base11 = { title: title(q11), body: { type: 'text', text: mock.q11.text } };
      steps.push({ kind: 'say', q: q11, purpose: 'question', text: mock.q11.text, screen: { ...base11, timer: null } });
      prepAndRecord(q11, base11, p5.prep, p5.response[0]);
    },
  };

  // 파트를 고르지 않으면 시험 전체 안내부터 다섯 파트를 차례로.
  if (only) {
    if (!Object.hasOwn(build, only)) throw new RangeError(`없는 파트예요: ${only}`);
    build[only]();
  } else {
    directions(format.intro.title, format.intro.directions);
    for (const p of format.parts) build[p.id]();
  }
  return steps;
}

/** 준비 시간과 답변 시간의 합(초). 읽어 주는 시간은 뺀다. */
export function fixedSeconds(steps) {
  return steps
    .filter((s) => s.kind === 'wait' || s.kind === 'record')
    .reduce((sum, s) => sum + s.seconds, 0);
}
