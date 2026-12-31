// 대화로 연습하기: 시험관이 묻고(말풍선) → 내가 녹음으로 답하고 → 모범 답을 보고 → O/△/X.
// 5~7번(전화 인터뷰)과 11번(의견 말하기) 질문을 채팅방처럼 이어서 푼다.
// 화면 모양은 사용자가 준 디자인(보라색 채팅 화면: 위쪽 진행 줄, 말풍선, 아래쪽 큰 둥근 녹음 버튼)을 따른다.
import { h, mount, notice, audioPlayer } from '../dom.js';
import { getJson, loadProgress, updateProgress, materialUrl } from '../store.js';
import { chatTopics, orderTopics, templatePhrases, markTemplates, shortStatement, hintFor } from '../core/chat.js';
import { createTranscriber } from '../core/transcribe.js';
import { analyzeAnswer, voiceStats } from '../core/score.js';
import { createMeter } from '../meter.js';
import { rateCard, summarize } from '../core/cards.js';
import { createRecorder, releaseMic, MicError, speak, stopSpeaking, listEnglishVoices } from '../audio.js';
import { startRecorder, singleFlight } from '../core/guard.js';

const PART_LABEL = { '5-7': '5~7번 질문 답하기', '11': '11번 의견 말하기' };
const PART_SHORT = { '5-7': '5~7번', '11': '11번' };
const RATING_NAME = { o: '바로 나옴', t: '더듬음', x: '안 나옴' };
const RATING_MARK = { o: 'O', t: '△', x: 'X' };
const BARS = 31;

// 작은 그림(아이콘). 글꼴이나 바깥 파일 없이 화면 안에 직접 그린다.
const ICONS = {
  back: '<path d="M14.5 6l-6 6 6 6"/>',
  sliders: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
  replay: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  headset: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
  mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2.5" fill="currentColor" stroke="none"/>',
  play: '<path d="M8.5 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7" y="6" width="3.5" height="12" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="6" width="3.5" height="12" rx="1" fill="currentColor" stroke="none"/>',
};
function icon(name) {
  const span = document.createElement('span');
  span.className = 'cx-icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
  return span;
}
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
// 소리로 읽을 때는 보기 목록의 줄바꿈과 "(휴식템)" 같은 한글 메모를 뺀다.
const forVoice = (text) => text.replace(/\([^)]*[^\x00-\x7F][^)]*\)/g, ' ').replace(/\n-\s*/g, ', ').replace(/\s+/g, ' ').trim();

export async function render(el) {
  const [mocks, decks, format, progress, englishVoices, scoring] = await Promise.all([
    getJson('/api/mocks'), getJson('/api/decks'), getJson('/data/exam-format.json'), loadProgress(), listEnglishVoices(), getJson('/data/scoring.json'),
  ]);
  // 예상 점수: 답하는 동안 내 말을 글자로 바꾼다(브라우저 음성 인식). 설정에서 끌 수 있다.
  const listening = progress.settings?.transcribe !== false;
  const transcriber = createTranscriber(listening ? (window.SpeechRecognition || window.webkitSpeechRecognition) : undefined);
  const meter = createMeter();
  const partPhrases = (part) => templatePhrases(decks.filter((d) => d.part === part));
  const hasVoice = englishVoices.length > 0;
  const topics = chatTopics(mocks, format);
  const phrases = templatePhrases(decks);
  const stats = () => progress.chat || {};
  const voiceOpts = () => ({ voice: progress.settings?.voice, rate: progress.settings?.rate });

  const state = {
    topic: null,
    index: 0,
    phase: 'list', // list → ready → recording → rate → (다음 질문 ready …) → done
    seconds: 0,
    recorder: null,
    micError: null,
    hintShown: false,
    note: '', // 아래쪽 알약 칸에 잠깐 보여 줄 말
    score: { o: 0, t: 0, x: 0 },
  };
  let session = 0; // 주제를 바꾸거나 나가면 올라간다. 늦게 끝난 녹음이 다른 대화에 끼어들지 않게 한다.
  let timerId = null;
  let disposed = false;
  const blobUrls = [];
  const players = [];
  let thread = null;
  let dock = null;
  let headSub = null;
  let progressFill = null;
  let sayQuestion = () => {};

  // 소리 막대: 녹음하는 동안 마이크에 들어오는 소리 크기를 보여 준다(마이크가 살아 있는지 눈으로 확인).
  const levels = new Array(BARS).fill(0);
  let waveEl = null;

  function paintWave() {
    if (!waveEl) return;
    [...waveEl.children].forEach((bar, i) => { bar.style.height = `${4 + Math.round(levels[i] * 38)}px`; });
  }

  function startWave() {
    meter.start((level) => {
      levels.push(level);
      levels.shift();
      paintWave();
    });
  }

  /** 소리 막대를 멈추고, 그동안 적은 소리 크기(말한 시간 계산용)를 돌려준다. */
  function stopWave() {
    const taken = meter.stop();
    levels.fill(0);
    paintWave();
    return taken;
  }

  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
  }

  function leaveTalk() {
    session += 1;
    stopTimer();
    stopWave();
    transcriber.cancel();
    stopSpeaking();
    for (const audio of players) audio.pause();
    if (state.recorder?.recording) state.recorder.stop();
  }

  // ---------- 주제 고르기 ----------
  function topicItem(topic) {
    const s = summarize(topic.turns, stats());
    const subject = topic.subject ? topic.subject[0].toUpperCase() + topic.subject.slice(1) : '';
    const name = subject ? (topic.extra ? `추가 문제 · ${subject}` : subject) : shortStatement(topic.turns[0].text);
    const tags = s.unseen === s.total
      ? h('span', { class: 'tag plain' }, '처음')
      : [
        s.x ? h('span', { class: 'tag', style: 'background: var(--bad-soft); color: var(--bad);' }, `X ${s.x}`) : null,
        s.t ? h('span', { class: 'tag warn' }, `△ ${s.t}`) : null,
        s.o ? h('span', { class: 'tag done' }, `O ${s.o}`) : null,
      ];
    return h('li', { class: 'topic-row' },
      h('div', { class: 'topic-icon' }, icon(topic.part === '11' ? 'bulb' : 'headset')),
      h('div', { class: 'topic-text' },
        h('div', null, h('strong', null, name), ' ', tags),
        h('div', { class: 'muted small' }, `${topic.title} · 질문 ${topic.turns.length}개${topic.turns.some((t) => t.sample || t.easy) ? '' : ' · 모범 답은 코칭 녹음으로'}`)),
      h('button', { class: 'primary', onclick: () => startTopic(topic) }, '시작'));
  }

  function listView() {
    if (state.recorder?.recording) state.recorder.stop().catch(() => {});
    state.recorder = null;
    releaseMic();
    state.phase = 'list';
    state.topic = null;
    thread = null;
    dock = null;
    waveEl = null;
    if (!topics.length) {
      mount(el, h('h1', null, '대화로 연습하기'), notice('대화로 연습할 질문이 아직 없어요.'));
      return;
    }
    mount(el,
      h('h1', null, '대화로 연습하기'),
      h('p', { class: 'muted' }, '시험관이 묻고 내가 녹음으로 답하는 채팅방이에요. 답한 뒤에 모범 답을 보고 O · △ · X를 고르면 다음 질문이 이어져요. 더듬거나 안 나온 질문이 있는 주제가 맨 위에 나와요.'),
      ['5-7', '11'].map((part) => {
        const list = orderTopics(topics.filter((t) => t.part === part), stats());
        return list.length
          ? h('section', { class: 'panel' }, h('h2', null, PART_LABEL[part]), h('ul', { class: 'list' }, list.map(topicItem)))
          : null;
      }));
  }

  // ---------- 대화 ----------
  function push(node) {
    thread.append(node);
    node.scrollIntoView({ block: 'nearest' });
    return node;
  }
  const theirs = (kind, ...children) => push(h('div', { class: 'cx-row' },
    h('div', { class: `cx-avatar ${kind === 'bulb' ? 'soft' : ''}`.trim() }, icon(kind)),
    h('div', { class: 'cx-bubble' }, children)));
  const mine = (...children) => push(h('div', { class: 'cx-row me' }, h('div', { class: 'cx-bubble' }, children)));
  const marked = (text) => markTemplates(text, phrases).map((s) => (s.key ? h('span', { class: 'cx-key' }, s.text) : s.text));
  const turn = () => state.topic.turns[state.index];

  function setHead() {
    const n = state.topic.turns.length;
    const done = state.phase === 'done';
    headSub.textContent = `${PART_SHORT[state.topic.part]} · ${done ? '끝' : `질문 ${state.index + 1} / ${n}`}`;
    progressFill.style.width = `${Math.round(((done ? n : state.index + 1) / n) * 100)}%`;
  }

  function startTopic(topic) {
    leaveTalk();
    state.topic = topic;
    state.index = 0;
    state.phase = 'ready';
    state.score = { o: 0, t: 0, x: 0 };
    state.micError = null;
    thread = h('div', { class: 'cx-thread', 'aria-live': 'polite' });
    dock = h('div', { class: 'cx-dock' });
    headSub = h('div', { class: 'cx-sub' });
    progressFill = h('span');
    const title = topic.subject ? (topic.extra ? topic.subject : capital(topic.subject)) : shortStatement(topic.turns[0].text);
    mount(el,
      h('div', { class: 'cx' },
        h('div', { class: 'cx-head' },
          h('button', { class: 'cx-square', 'aria-label': '주제 고르기로 돌아가기', title: '주제 고르기로 돌아가기', onclick: () => { leaveTalk(); listView(); } }, icon('back')),
          h('div', { class: 'cx-heading' }, h('div', { class: 'cx-title' }, title), headSub),
          h('a', { class: 'cx-square', href: '#/settings', 'aria-label': '음성 설정', title: '음성 설정' }, icon('sliders'))),
        h('div', { class: 'cx-progress' }, progressFill),
        thread,
        dock));
    push(h('div', { class: 'cx-caption' }, topic.title));
    if (topic.intro) theirs('headset', h('div', { class: 'cx-text', lang: 'en' }, topic.intro));
    ask(Boolean(topic.intro));
  }

  function ask(withIntro = false) {
    const t = turn();
    sayQuestion = () => {
      stopSpeaking();
      speak(forVoice(withIntro ? `${state.topic.intro} ${t.text}` : t.text), voiceOpts());
    };
    theirs('headset',
      h('div', { class: 'cx-text', lang: 'en' }, t.text),
      h('div', { class: 'cx-meta' }, `${t.no}번 · 준비 ${t.prep}초 · 답변 ${t.response}초`));
    if (hasVoice) sayQuestion();
    state.hintShown = false;
    state.note = '';
    state.phase = 'ready';
    setHead();
    drawDock();
  }

  const startRecording = singleFlight(async () => {
    if (state.phase !== 'ready') return;
    const mine_ = session;
    try {
      state.recorder = await startRecorder(state.recorder, createRecorder);
      state.micError = null;
    } catch (err) {
      state.recorder = null;
      state.micError = err instanceof MicError ? err.message : '마이크를 여는 중에 문제가 생겼어요.';
      if (mine_ === session) drawDock();
      return;
    }
    if (mine_ !== session || state.phase !== 'ready') {
      if (state.recorder?.recording) state.recorder.stop();
      return;
    }
    stopSpeaking();
    state.seconds = 0;
    state.note = '';
    state.phase = 'recording';
    drawDock();
    startWave();
    transcriber.start().catch(() => {});
    // 답변 시간이 끝나면 시험처럼 저절로 멈춘다.
    timerId = setInterval(() => {
      state.seconds += 1;
      const label = document.getElementById('cx-time');
      if (label) label.textContent = `${clock(state.seconds)} / ${clock(turn().response)}`;
      if (state.seconds >= turn().response) finish(true);
    }, 1000);
  });

  /** 내 녹음 말풍선 안의 재생 버튼. */
  function player(url) {
    const audio = new Audio(url);
    players.push(audio);
    const button = h('button', {
      class: 'cx-play',
      'aria-label': '내 녹음 듣기',
      onclick: () => {
        if (audio.paused) {
          audio.currentTime = 0;
          audio.play().catch(() => {});
        } else {
          audio.pause();
        }
      },
    }, icon('play'));
    const show = (name) => button.replaceChildren(icon(name));
    audio.addEventListener('play', () => show('pause'));
    audio.addEventListener('pause', () => show('play'));
    audio.addEventListener('ended', () => show('play'));
    return button;
  }

  const finish = singleFlight(async (withRecording) => {
    if (state.phase !== 'ready' && state.phase !== 'recording') return;
    const mine_ = session;
    const wasRecording = state.phase === 'recording';
    stopTimer();
    const taken = stopWave();
    const hearing = wasRecording ? transcriber.stop() : null;
    stopSpeaking();
    state.phase = 'answer';
    drawDock();
    let blob = null;
    if (withRecording && wasRecording) blob = await state.recorder.stop();
    const said = hearing ? await hearing : null; // 마지막 말이 글자로 바뀔 때까지 잠깐(길어야 1.5초) 기다린다
    if (mine_ !== session) return;

    if (blob && blob.size > 0) {
      const url = URL.createObjectURL(blob);
      blobUrls.push(url);
      mine(player(url), h('div', { class: 'cx-said' },
        h('div', null, `내 답 · ${clock(state.seconds)}`),
        said?.text ? h('div', { class: 'cx-text', lang: 'en' }, said.text) : null));
      estimateCard(said, taken);
    } else {
      mine(h('span', null, '녹음 없이 넘어갔어요'));
    }
    answer();
    state.phase = 'rate';
    drawDock();
  });

  /** 내 답 바로 아래에 붙는 예상 점수 카드. 앱이 들은 글자와 말한 시간으로 어림한 참고용 값이다. */
  function estimateCard(said, taken) {
    if (!transcriber.available || !said) return;
    const t = turn();
    const max = state.topic.part === '11' ? 5 : 3;
    const result = analyzeAnswer({
      q: t.no,
      part: state.topic.part === '11' ? 'p5' : 'p3',
      max,
      seconds: t.response,
      question: t.text,
      references: [t.sample, t.easy].filter(Boolean),
      phrases: partPhrases(state.topic.part),
      transcript: said.text,
      confidence: said.confidence,
      heard: !said.error,
      voice: taken.length ? voiceStats(taken, meter.stepMs) : null,
    }, scoring);
    // 고칠 점을 먼저, 두 줄까지만 보여 준다.
    const tips = [...result.notes.filter((n) => n.tone === 'fix'), ...result.notes.filter((n) => n.tone !== 'fix')].slice(0, 2);
    const kind = result.rating === null ? 'n' : result.rating === max ? 'o' : result.rating / max >= 0.6 ? 'v' : 't';
    push(h('div', { class: 'cx-row me' },
      h('div', { class: 'cx-score' },
        h('div', { class: `cx-badge ${kind}` }, result.rating === null ? '?' : String(result.rating)),
        h('div', null,
          h('div', { class: 'cx-score-title' }, result.rating === null ? '예상 점수를 내지 못했어요' : `예상 ${result.rating} / ${max}점 · 참고용`),
          tips.map((n) => h('div', { class: 'cx-meta' }, n.text))))));
  }

  function answer() {
    const t = turn();
    const best = t.sample || t.easy;
    if (!best) {
      const coaching = state.topic.coaching;
      theirs('bulb',
        h('div', { class: 'cx-label' }, '모범 답'),
        h('div', null, '이 세트에는 글로 된 모범 답이 없어요.', coaching ? ' 선생님 교정 코칭 녹음에서 내 답을 고쳐 준 부분을 들어 보세요.' : ' 내 녹음을 다시 듣고 스스로 표시해 주세요.'),
        coaching ? h('div', { class: 'cx-meta' }, coaching.label) : null,
        coaching ? audioPlayer(materialUrl(coaching.path)) : null);
      return;
    }
    const hasKey = [best, t.easy].some((text) => markTemplates(text, phrases).some((seg) => seg.key));
    theirs('bulb',
      h('div', { class: 'cx-label' }, '모범 답'),
      h('div', { class: 'cx-text', lang: 'en' }, marked(best)),
      t.ko ? h('div', { class: 'cx-meta' }, `질문 뜻: ${t.ko}`) : null,
      t.easy && t.sample
        ? h('details', { class: 'cx-meta' }, h('summary', null, '쉬운 답도 보기'), h('div', { class: 'cx-text', lang: 'en' }, marked(t.easy)))
        : null,
      t.tip ? h('details', { class: 'cx-meta' }, h('summary', null, '선생님 팁 보기'), h('div', { class: 'cx-text' }, t.tip)) : null,
      hasKey ? h('div', { class: 'cx-meta' }, '색이 칠해진 부분이 템플릿 카드에 있는 표현이에요.') : null,
      hasVoice
        ? h('div', null, h('button', { class: 'cx-link', onclick: () => { stopSpeaking(); speak(forVoice(best), voiceOpts()); } }, '영어로 들어 보기'))
        : null);
  }

  function rate(rating) {
    if (state.phase !== 'rate') return;
    const id = turn().id;
    stopSpeaking();
    // 저장은 기다리지 않는다. 저장하지 못하면 화면 위쪽에 알림이 뜨고, 다음 저장 때 함께 적힌다.
    updateProgress((p) => {
      p.chat ||= {};
      p.chat[id] = rateCard(p.chat[id], rating);
    }).catch(() => {});
    state.score[rating] += 1;
    // 내 답 아래에 붙는 작은 카드. 앱이 매긴 점수가 아니라 내가 고른 표시다.
    push(h('div', { class: 'cx-row me' },
      h('div', { class: 'cx-score' },
        h('div', { class: `cx-badge ${rating}` }, RATING_MARK[rating]),
        h('div', null,
          h('div', { class: 'cx-score-title' }, RATING_NAME[rating]),
          h('div', { class: 'cx-meta' }, '내가 고른 표시')))));
    state.index += 1;
    if (state.index < state.topic.turns.length) {
      ask();
      return;
    }
    const s = state.score;
    state.phase = 'done';
    push(h('div', { class: 'cx-caption' },
      `질문을 모두 답했어요 · 바로 나옴 ${s.o} · 더듬음 ${s.t} · 안 나옴 ${s.x}`,
      s.t + s.x ? h('div', null, '이 주제는 목록 맨 위에 다시 나와요.') : null));
    setHead();
    drawDock();
  }

  function pill() {
    const t = turn();
    if (state.micError) return h('div', { class: 'cx-pill bad', role: 'alert' }, state.micError);
    if (state.note) return h('div', { class: 'cx-pill' }, state.note);
    if (state.hintShown) {
      const hint = hintFor(t);
      if (!hint.start && !hint.ko) return h('div', { class: 'cx-pill' }, '이 질문은 힌트가 없어요.');
      return h('div', { class: 'cx-pill' },
        hint.start ? h('div', null, '이렇게 시작해 보세요: ', h('strong', { lang: 'en' }, `“${hint.start}”`)) : null,
        hint.ko ? h('div', null, `질문 뜻: ${hint.ko}`) : null);
    }
    return h('div', { class: 'cx-pill' }, `준비 ${t.prep}초 · 답변 ${t.response}초`);
  }

  const sideButton = (name, label, onclick) => h('div', { class: 'cx-side' },
    h('button', { class: 'cx-round', 'aria-label': label, onclick }, icon(name)),
    h('div', { class: 'cx-side-label' }, label));

  function drawDock() {
    if (!dock) return;
    const { phase } = state;
    waveEl = null;
    if (phase === 'ready' || phase === 'recording') {
      const recording = phase === 'recording';
      waveEl = h('div', { class: `cx-wave ${recording ? 'on' : ''}`.trim(), 'aria-hidden': 'true' }, levels.map(() => h('span')));
      mount(dock,
        pill(),
        waveEl,
        h('div', { class: 'cx-controls' },
          sideButton('replay', '다시 듣기', () => {
            if (state.phase !== 'ready') return; // 녹음 중에 틀면 질문 소리가 내 답에 섞인다
            if (hasVoice) {
              sayQuestion();
            } else {
              state.note = '이 브라우저에는 영어 읽기 음성이 없어요. Chrome이나 Edge에서 열어 주세요.';
              drawDock();
            }
          }),
          h('button', {
            class: `cx-big ${recording ? 'on' : ''}`.trim(),
            'aria-label': recording ? '녹음 멈추기' : '녹음하고 말하기',
            onclick: () => (recording ? finish(true) : startRecording()),
          }, icon(recording ? 'stop' : 'mic')),
          sideButton('bulb', '힌트', () => {
            state.hintShown = !state.hintShown;
            state.note = '';
            drawDock();
          })),
        h('div', { class: 'cx-status' },
          recording
            ? ['녹음 중 ', h('span', { id: 'cx-time' }, `${clock(state.seconds)} / ${clock(turn().response)}`), ' · 누르면 멈춰요']
            : state.micError ? '마이크를 확인하고 다시 눌러 주세요' : '누르면 녹음을 시작해요 (스페이스 키)'),
        recording ? null : h('div', { class: 'cx-status' }, h('button', { class: 'cx-link', onclick: () => finish(false) }, '녹음 없이 답 보기')));
      paintWave();
    } else if (phase === 'rate') {
      mount(dock,
        h('div', { class: 'cx-pill' }, '어땠나요? 스스로 골라 주세요'),
        h('div', { class: 'cx-controls' },
          ['o', 't', 'x'].map((r) => h('div', { class: 'cx-side' },
            h('button', { class: `cx-round rate ${r}`, 'aria-label': RATING_NAME[r], onclick: () => rate(r) }, RATING_MARK[r]),
            h('div', { class: 'cx-side-label' }, RATING_NAME[r])))),
        h('div', { class: 'cx-status' }, '숫자 1 · 2 · 3 키로도 골라요'));
    } else if (phase === 'done') {
      const topic = state.topic;
      mount(dock,
        h('div', { class: 'cx-controls' },
          h('button', { class: 'cx-wide', onclick: () => startTopic(topic) }, '이 주제 다시'),
          h('button', { class: 'cx-wide primary', onclick: () => { leaveTalk(); listView(); } }, '다른 주제 고르기')));
    } else if (phase === 'answer') {
      mount(dock, h('div', { class: 'cx-status' }, '답을 정리하는 중이에요…'));
    } else {
      mount(dock);
    }
  }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || state.phase === 'list') return;
    const tag = e.target?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (tag === 'BUTTON' || tag === 'A' || tag === 'AUDIO' || tag === 'SUMMARY') return; // 그 버튼이 알아서 눌린다
      if (state.phase === 'ready') {
        e.preventDefault();
        startRecording();
      } else if (state.phase === 'recording') {
        e.preventDefault();
        finish(true);
      }
    } else if (state.phase === 'rate' && ['1', '2', '3'].includes(e.key)) {
      e.preventDefault();
      rate({ 1: 'o', 2: 't', 3: 'x' }[e.key]);
    }
  }
  document.addEventListener('keydown', onKey);

  listView();

  return () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('keydown', onKey);
    leaveTalk();
    for (const url of blobUrls) URL.revokeObjectURL(url);
    meter.close();
    releaseMic();
  };
}
