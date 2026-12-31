// 시험장 모드: 세트 고르기 → 실제 시험과 같은 순서·시간으로 진행 → 내 녹음 다시 듣기.
// 파트별 연습(#/practice)도 같은 화면을 쓴다. 고른 파트만 진행하고, 전체 점수를 내지 않고, 기록을 따로 둔다.
import { h, mount, notice, audioPlayer } from '../dom.js';
import {
  getJson, loadProgress, updateProgress, activeSeason, markStepDone,
  materialUrl, recordingUrl, saveRecording,
} from '../store.js';
import { buildTimeline } from '../core/timeline.js';
import { runSteps } from '../core/runner.js';
import { examRunCompletesStep } from '../core/planner.js';
import { examRuns, resultFile, openRun, localDateTime, RESULT_NAME } from '../core/exam-history.js';
import { partTimes, partRuns, extrasFor, coachingFor } from '../core/practice.js';
import { singleFlight, startRecorder } from '../core/guard.js';
import { validateMock } from '../core/validate.js';
import {
  createRecorder, releaseMic, MicError, beep, speak, stopSpeaking, playAudio, stopAudio, listEnglishVoices,
} from '../audio.js';
import { renderPdfPage } from './pdfview.js';
import { setLeaveGuard } from '../nav.js';
import { createTranscriber } from '../core/transcribe.js';
import { analyzeAnswer, estimateScore, questionMaterial, voiceStats, needsSelfRating, gradeWithSelf } from '../core/score.js';
import { createMeter } from '../meter.js';
import { onPhone } from '../env.js';
import { waitingForRecording, HEAR_MB } from '../core/heard.js';
import { createHearer, hearReady } from '../hear.js';

const SOURCE_LABEL = { class: '수업 모의고사', restore: '복원자료' };
const ALL_QUESTIONS = Array.from({ length: 11 }, (_, i) => i + 1);
const PART_OF = { 1: '지문 읽기', 2: '지문 읽기', 3: '사진 묘사', 4: '사진 묘사', 5: '질문 답하기', 6: '질문 답하기', 7: '질문 답하기', 8: '표 보고 답하기', 9: '표 보고 답하기', 10: '표 보고 답하기', 11: '의견 말하기' };
const NARROW = '(max-width: 640px)';
const PDF_WIDTH = { text: 760, picture: 540, table: 620 };

const pad = (n) => String(n).padStart(2, '0');
const clock = (seconds) => `00:${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;

function stamp(now = new Date()) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function recordingExt(blob) {
  if (blob.type.includes('ogg')) return '.ogg';
  if (blob.type.includes('mp4')) return '.mp4';
  return '.webm';
}

/** 화면의 내용 부분을 만든다. PDF는 다 그려진 뒤에 돌아온다. */
async function renderBody(body) {
  if (!body || body.type === 'blank') return h('div');
  if (body.type === 'directions') {
    return h('div', { class: 'exam-directions' }, h('h2', null, body.heading), h('p', null, body.text));
  }
  // 휴대폰처럼 좁은 화면에서 PDF 지문은 글씨가 너무 작아지므로 글로 보여 준다.
  if (body.type === 'text' || (body.type === 'pdf' && body.text && window.matchMedia(NARROW).matches)) return h('div', { class: 'exam-text' }, body.text);
  if (body.type === 'image') return h('img', { class: 'exam-image', src: materialUrl(body.src), alt: '묘사할 사진' });
  if (body.type === 'scene') {
    return h('div', { class: 'exam-scene' },
      h('p', { class: 'small muted' }, '사진 대신 상황 설명이에요. 이 장면을 떠올리며 묘사해 보세요.'),
      h('p', { class: 'exam-scene-text' }, body.sceneKo));
  }
  if (body.type === 'table') {
    const t = body.table;
    return h('table', { class: 'exam-table' },
      h('caption', null, t.title, (t.lines || []).map((line) => h('span', null, line))),
      h('tbody', null, t.rows.map((row) => h('tr', null, [].concat(row).map((cell) => h('td', null, cell))))));
  }
  if (body.type === 'pdf') {
    const canvas = h('canvas', { class: 'exam-canvas' });
    try {
      await renderPdfPage(canvas, materialUrl(body.file), body.page, { maxWidth: PDF_WIDTH[body.crop] || 760, crop: body.crop });
      return canvas;
    } catch (err) {
      console.error(err);
      return notice(`문제 화면을 열지 못했어요. 자료 폴더의 파일이 그대로 있는지 확인해 주세요. (${body.file} ${body.page}쪽)`, 'bad');
    }
  }
  return h('div');
}

/** 다시 보기에 쓸 문제별 정보. */
function questionInfo(mock, q) {
  if (q <= 2) return { text: mock[`q${q}`].text };
  if (q <= 4) {
    const item = mock[`q${q}`];
    return { text: item.sceneKo ? `상황: ${item.sceneKo}` : '', sample: item.answerEn, ko: item.answerKo };
  }
  if (q <= 7) return mock.p3.questions[q - 5];
  if (q <= 10) return { ...mock.p4.questions[q - 8], tip: q === 8 ? mock.p4.tip : undefined };
  return mock.q11;
}

/** 파트별 연습 화면. */
export const renderPractice = (el, params, query) => render(el, params, query, { practice: true });

export async function render(el, params, query, { practice = false } = {}) {
  const [allMocks, format, progress, decks, scoring] = await Promise.all([
    getJson('/api/mocks'), getJson('/data/exam-format.json'), loadProgress(), getJson('/api/decks'), getJson('/data/scoring.json'),
  ]);
  const mocks = allMocks.filter((m) => validateMock(m).length === 0);
  const broken = allMocks.length - mocks.length;
  const fast = query.get('fast') === '1';
  const quest = !practice && query.get('mission') ? { mission: query.get('mission'), step: query.get('step') } : null;
  const wanted = query.get('mock');
  const word = practice ? '연습' : '시험';
  // 파트별 연습에서 고른 파트. 전체 시험이면 null.
  let part = practice ? (format.parts.find((p) => p.id === query.get('part')) || format.parts[0]).id : null;
  const ruleOf = (id) => format.parts.find((p) => p.id === id);
  const questionsOf = (id) => (id ? ruleOf(id).questions : ALL_QUESTIONS);
  const partLabel = (id) => scoring.parts[id].label;

  let disposed = false;
  let controller = null;
  let recorder = null;
  let timerId = null;
  const blobUrls = [];
  // 예상 점수: 답하는 동안 내 말을 글자로 바꾸고(브라우저 음성 인식) 말한 시간을 잰다.
  const listening = progress.settings?.transcribe !== false;
  // 휴대폰에서는 녹음과 브라우저 음성 인식이 마이크를 함께 쓰지 못한다. 녹음만 하고, 끝난 뒤 녹음을 듣고 채점한다.
  const transcriber = createTranscriber(listening && !onPhone ? (window.SpeechRecognition || window.webkitSpeechRecognition) : undefined);
  const meter = createMeter();
  // 시험 도중에 창을 닫거나 새로 고치려 하면 브라우저가 한 번 물어보게 한다.
  const warnLeave = (e) => {
    e.preventDefault();
    e.returnValue = '';
  };

  // 녹음으로 채점하기: 결과 화면에서 돌고 있으면 { stop() }
  let hearJob = null;
  function stopHearing() {
    hearJob?.stop();
    hearJob = null;
  }

  const voiceOptions = () => ({ voice: progress.settings?.voice, rate: progress.settings?.rate });
  // 영어 읽기 음성이 없는 브라우저에서는 읽어 줄 문장을 글로 보여 주고 읽는 데 걸릴 만큼 기다린다.
  const hasVoice = (await listEnglishVoices()).length > 0;
  let captionTimer = null;

  function stopEverything() {
    controller?.abort();
    stopSpeaking();
    stopAudio();
    meter.stop();
    transcriber.cancel();
    if (timerId) clearInterval(timerId);
    timerId = null;
    if (captionTimer) clearTimeout(captionTimer);
    captionTimer = null;
  }

  // ---------- 세트 고르기 ----------
  const pastRuns = () => (practice ? partRuns(progress, part) : examRuns(progress));
  const lastRun = (mockId) => pastRuns().find((r) => r.mockId === mockId) || null;

  const estimateLabel = (run) => (practice ? partResultLabel(run) : run.estimate ? ` · 예상 ${run.estimate.low}~${run.estimate.high}점 (${run.estimate.grade})` : '');

  const maxOf = (q) => (q === 11 ? 5 : 3);
  const partResultLabel = (run) => Object.entries(run.ratings || {}).map(([q, rating]) => ` · ${q}번 ${rating}/${maxOf(Number(q))}`).join('');

  // ---------- 지난 시험 다시 듣기 ----------
  const openPast = singleFlight(async (run, mock) => {
    let saved = null;
    try {
      saved = await openRun(run, (path, opts) => fetch(recordingUrl(path), opts));
    } catch (err) {
      console.error(err);
      if (!disposed) chooser(notice(`지난 ${word}을 열지 못했어요. 앱이 켜져 있는지 확인하고 다시 눌러 주세요.`, 'bad'));
      return;
    }
    if (disposed) return;
    if (!saved) {
      chooser(notice(`이 ${word}의 녹음이 이 기기에 없어요. 녹음은 ${word}${practice ? '한' : '을 본'} 기기에만 남아요.`));
      window.scrollTo(0, 0);
      return;
    }
    releaseMic();
    recorder = null;
    review(mock, buildTimeline(mock, format, run.part), saved, saved.useMic, saved.assessment, { past: run, part: run.part || null, run });
  });

  function pastPanel() {
    const runs = pastRuns().map((run) => ({ run, mock: mocks.find((m) => m.id === run.mockId) })).filter((r) => r.mock);
    if (!runs.length) return null;
    const row = ({ run, mock }) => h('li', { class: 'row spread' },
      h('div', null,
        h('div', null, h('strong', null, mock.title), run.completed ? null : [' ', h('span', { class: 'tag plain' }, '중간에 그만둠')]),
        h('div', { class: 'small muted' }, `${localDateTime(run.at)}${estimateLabel(run)}`)),
      h('button', { 'aria-label': `${localDateTime(run.at)} ${mock.title} 다시 듣기`, onclick: () => openPast(run, mock) }, '다시 듣기'));
    return h('div', { class: 'panel' },
      h('h2', null, practice ? `지난 연습 다시 듣기 · ${partLabel(part)}` : '지난 시험 다시 듣기'),
      h('ul', { class: 'list' }, runs.slice(0, 3).map(row)),
      runs.length > 3 ? h('details', null, h('summary', null, `이전 ${word} ${runs.length - 3}개 더 보기`), h('ul', { class: 'list' }, runs.slice(3).map(row))) : null);
  }

  function partPicker() {
    return h('div', { class: 'panel stack' },
      h('h2', null, '파트 고르기'),
      h('div', { class: 'row' }, format.parts.map((p) => h('button', {
        class: p.id === part ? 'primary' : '',
        'aria-pressed': p.id === part ? 'true' : 'false',
        onclick: () => {
          part = p.id;
          chooser();
        },
      }, partLabel(p.id)))),
      h('p', { class: 'small muted' }, partTimes(ruleOf(part))));
  }

  function chooser(message) {
    stopHearing();
    document.body.classList.remove('exam-running');
    const micStatus = h('span', { class: 'muted small' }, '시작 전에 한 번 확인해 보세요.');
    const micPlayer = h('div');
    const micButton = h('button', {
      onclick: async () => {
        micButton.disabled = true;
        try {
          recorder = await startRecorder(recorder, createRecorder);
          micStatus.textContent = '3초 동안 아무 말이나 해 보세요…';
          await new Promise((r) => setTimeout(r, 3000));
          const blob = await recorder.stop();
          const url = URL.createObjectURL(blob);
          blobUrls.push(url);
          mount(micPlayer, h('audio', { controls: true, src: url }));
          micStatus.textContent = blob.size ? '녹음됐어요. 아래에서 들어 보세요.' : '소리가 녹음되지 않았어요. 마이크를 확인해 주세요.';
          releaseMic();
          recorder = null;
        } catch (err) {
          recorder = null;
          micStatus.textContent = err instanceof MicError ? err.message : '마이크를 여는 중에 문제가 생겼어요.';
        }
        micButton.disabled = false;
      },
    }, '마이크 확인 (3초 녹음)');
    const voiceButton = h('button', {
      onclick: async () => {
        voiceButton.disabled = true;
        await speak(format.cues.prepare, voiceOptions());
        await beep();
        voiceButton.disabled = false;
      },
    }, '안내 음성 들어 보기');

    // 미션이 정한 세트가 있으면 맨 위에 둔다.
    const ordered = [...mocks].sort((a, b) => Number(b.id === wanted) - Number(a.id === wanted));
    const list = h('ul', { class: 'list' }, ordered.map((m) => {
      const last = lastRun(m.id);
      return h('li', { class: 'row spread' },
        h('div', null,
          h('div', null, h('strong', null, m.title), ' ', h('span', { class: `tag ${m.source === 'restore' ? 'warn' : ''}`.trim() }, SOURCE_LABEL[m.source]),
            wanted === m.id ? [' ', h('span', { class: 'tag done' }, '오늘 미션')] : null),
          h('div', { class: 'small muted' }, last
            ? `${practice ? '마지막 연습' : '마지막으로 본 날'}: ${localDateTime(last.at).slice(0, 10)}${estimateLabel(last)}`
            : practice ? '아직 안 했어요' : '아직 안 봤어요')),
        h('button', { class: 'primary', 'aria-label': `${m.title} ${word} 시작`, onclick: () => start(m) }, `${word} 시작`));
    }));

    const checkPanel = h('div', { class: 'panel stack' },
      h('h2', null, '시작 전 확인'),
      h('div', { class: 'row' }, micButton, voiceButton, micStatus),
      micPlayer,
      h('p', { class: 'small muted' }, '안내 음성이 어색하면 설정에서 다른 음성으로 바꿀 수 있어요.'),
      onPhone
        ? h('p', { class: 'small muted' }, `끝나면 저장된 녹음을 휴대폰 안에서 글자로 바꿔 채점해요(참고용). 목소리는 밖으로 나가지 않아요. 처음 한 번만 음성 인식 파일(약 ${HEAR_MB}MB)을 받아요.`)
        : transcriber.available
        ? h('p', { class: 'small muted' }, practice ? '연습이 끝나면 문항별 참고 점수를 알려 드려요. ' : '시험이 끝나면 예상 점수(참고용)를 알려 드려요. ', ' 이를 위해 답하는 동안 브라우저의 음성 인식이 내 말을 글자로 바꾸고, 그때 목소리가 브라우저 회사(구글·마이크로소프트)의 서버로 전송돼요. 인터넷이 필요하고, 설정에서 끌 수 있어요.')
        : h('p', { class: 'small muted' }, listening
          ? '이 브라우저에는 음성 인식이 없어요. 대신 끝난 뒤 앱이 녹음을 글자로 바꿔 채점해요(참고용).'
          : '설정에서 브라우저 음성 인식을 꺼 두었어요. 끝난 뒤 「녹음으로 채점하기」를 누르거나 직접 채점하면 점수가 나와요.'));
    const setPanel = h('div', { class: 'panel' },
      h('h2', null, '세트 고르기'),
      mocks.length ? list : h('p', { class: 'muted' }, '아직 세트가 없어요.'));
    mount(el,
      h('h1', null, practice ? '파트별 연습' : '시험장 모드'),
      h('p', { class: 'muted' }, practice
        ? '한 파트만 골라 실제 시험과 같은 순서와 시간으로 연습해요. 답변은 녹음돼서 끝난 뒤에 다시 들을 수 있어요.'
        : '실제 시험과 같은 순서와 시간으로 11문제를 봅니다. 한 번 시작하면 멈출 수 없고, 약 20분 걸려요. 답변은 모두 녹음돼서 끝난 뒤에 다시 들을 수 있어요.'),
      practice ? partPicker() : null,
      message || null,
      hasVoice ? null : notice('이 브라우저에는 영어 읽기 음성이 없어요. 안내와 질문이 소리 대신 글로 나옵니다. 소리로 들으려면 Chrome이나 Edge에서 열어 주세요.'),
      fast ? notice('빠른 확인 모드예요. 안내 음성을 건너뛰고 시간도 1초씩만 흐릅니다.') : null,
      broken ? notice(`형식이 맞지 않아 뺀 세트가 ${broken}개 있어요.`) : null,
      // 파트별 연습은 자주 짧게 하므로 세트 목록을 먼저 보여 준다.
      practice ? [setPanel, checkPanel] : [checkPanel, setPanel],
      pastPanel());
  }

  // ---------- 시험 진행 ----------
  // 시작 버튼을 두 번 눌러도 시험은 하나만 돈다.
  const start = singleFlight(async (mock, { withoutMic = false } = {}) => {
    if (!withoutMic) {
      try {
        recorder ||= await createRecorder();
      } catch (err) {
        const text = err instanceof MicError ? err.message : '마이크를 여는 중에 문제가 생겼어요.';
        chooser(h('div', { class: 'notice bad', role: 'alert' },
          h('p', null, text),
          h('div', { class: 'row' },
            h('button', { onclick: () => start(mock) }, '다시 시도'),
            h('button', { onclick: () => start(mock, { withoutMic: true }) }, `녹음 없이 ${practice ? '연습하기' : '시험 보기'}`))));
        return;
      }
    }
    const useMic = !withoutMic && Boolean(recorder);
    const season = activeSeason(progress);
    const runPart = part;
    const folder = `${fast ? 'check' : practice ? 'part' : season?.id || 'free'}/${mock.id}${practice ? `-${runPart}` : ''}-${stamp()}`;
    const steps = buildTimeline(mock, format, runPart);
    const heard = {}; // 문제 번호 → 음성 인식 결과(기다리는 값)
    const voices = {}; // 문제 번호 → 말한 시간 기록
    controller = new AbortController();

    const titleEl = h('div', { class: 'exam-title' });
    const badgeEl = h('div', { class: 'exam-badge' });
    const contentEl = h('div', { class: 'exam-content' });
    const questionEl = h('div', { class: 'exam-question' });
    const timerLabel = h('div', { class: 'label' });
    const timerTime = h('div', { class: 'time' });
    const timerEl = h('div', { class: 'exam-timer', hidden: true }, timerLabel, timerTime);
    const captionEl = h('div', { class: 'exam-caption', hidden: true });
    const statusEl = h('span', { class: 'exam-status' });
    const stepEl = h('span');
    let bodyKey = null;
    let currentKind = null;

    document.body.classList.add('exam-running');
    window.scrollTo(0, 0);
    if (!fast) window.addEventListener('beforeunload', warnLeave);
    setLeaveGuard(() => window.confirm(`${word}을 그만두고 나갈까요? 지금까지 녹음한 것은 남아요.`));
    let hiddenStop = false;
    // 휴대폰 화면이 꺼지거나 다른 앱으로 가면 시간이 어긋나므로 시험을 멈춘다.
    const onHidden = () => {
      if (document.hidden && !fast && !controller.signal.aborted) {
        hiddenStop = true;
        stopEverything();
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    let wakeLock = null;
    navigator.wakeLock?.request('screen').then((lock) => { wakeLock = lock; }, () => {});
    const endRun = () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('beforeunload', warnLeave);
      setLeaveGuard(null);
      wakeLock?.release().catch(() => {});
      releaseMic();
      recorder = null;
    };
    mount(el, h('div', { class: 'exam-screen' },
      titleEl,
      h('div', { class: 'exam-body' }, badgeEl, contentEl, questionEl, timerEl, captionEl),
      h('div', { class: 'exam-foot' },
        h('button', {
          class: 'quiet',
          onclick: () => {
            if (window.confirm(`${word}을 그만둘까요? 지금까지 녹음한 것은 남아요.`)) stopEverything();
          },
        }, '그만두기'),
        statusEl,
        h('span', null, mock.title, practice ? ' · 파트별 연습' : '', fast ? ' · 빠른 확인' : '', useMic ? '' : ' · 녹음 없음', fast ? [' · ', stepEl] : null))));

    const io = {
      async show(screen, step) {
        currentKind = step.kind;
        // 내용을 먼저 다 그린 뒤 제목·시간과 함께 한 번에 바꾼다.
        const key = JSON.stringify(screen.body);
        const fresh = key !== bodyKey ? await renderBody(screen.body) : null;
        if (fresh) {
          bodyKey = key;
          mount(contentEl, fresh);
        }
        titleEl.textContent = step.kind === 'directions' ? 'TOEIC Speaking' : screen.title;
        badgeEl.textContent = screen.badge || '';
        questionEl.textContent = screen.questionText || '';
        questionEl.hidden = !screen.questionText;
        timerEl.hidden = !screen.timer;
        if (screen.timer) {
          timerLabel.textContent = screen.timer === 'prep' ? 'PREPARATION TIME' : 'RESPONSE TIME';
          timerTime.textContent = clock(screen.timerSeconds);
        }
        mount(statusEl, step.kind === 'record' ? [h('span', { class: 'rec-dot' }), useMic ? '녹음 중' : '답변 시간'] : '');
      },
      async say(text) {
        if (hasVoice) {
          const spoken = await speak(text, voiceOptions());
          if (spoken.ok || spoken.stopped) return undefined;
        }
        // 소리로 읽지 못했으면(음성이 없거나 인터넷이 끊겨 온라인 음성이 안 될 때) 글로 보여 준다.
        if (controller.signal.aborted) return undefined;
        captionEl.textContent = text;
        captionEl.hidden = currentKind === 'directions'; // 안내문은 이미 화면에 있다
        return new Promise((resolve) => {
          captionTimer = setTimeout(() => {
            captionEl.hidden = true;
            resolve();
          }, 600 + text.length * 70);
        });
      },
      playAudio: (src) => playAudio(materialUrl(src)),
      beep: () => beep(),
      stopSound() {
        captionEl.hidden = true;
        stopSpeaking();
        stopAudio();
      },
      wait(seconds) {
        return new Promise((resolve) => {
          const end = performance.now() + seconds * 1000;
          const tick = () => {
            const left = Math.max(0, end - performance.now());
            timerTime.textContent = clock(Math.ceil(left / 1000));
            if (left <= 0) {
              clearInterval(timerId);
              timerId = null;
              resolve();
            }
          };
          timerId = setInterval(tick, 200);
          tick();
        });
      },
      async startRecording() {
        if (!useMic) return;
        try {
          recorder = await startRecorder(recorder, createRecorder);
        } catch (err) {
          mount(statusEl, '마이크가 끊겨서 이 문제는 녹음되지 않아요');
          throw err;
        }
        meter.start();
        transcriber.start().catch(() => {});
      },
      async stopRecording(q) {
        if (useMic) {
          // 글자로 바꾸는 일은 기다리지 않는다(시험은 제시간에 다음으로 넘어간다). 끝난 뒤에 모아서 본다.
          const levels = meter.stop();
          voices[q] = levels.length ? voiceStats(levels, meter.stepMs) : null;
          heard[q] = transcriber.stop();
        }
        if (!useMic || !recorder.recording) return null;
        const blob = await recorder.stop();
        if (!blob.size) return null;
        const url = URL.createObjectURL(blob);
        blobUrls.push(url);
        try {
          return { url, path: await saveRecording(`${folder}/q${pad(q)}${recordingExt(blob)}`, blob) };
        } catch (err) {
          console.error(err);
          return { url, path: null };
        }
      },
    };

    let result;
    try {
      result = await runSteps(steps, io, {
        signal: controller.signal,
        fast,
        sayTimeoutMs: (text) => 8000 + text.length * 110,
        onStep: (i, total) => { stepEl.textContent = `${i + 1}/${total}`; },
      });
    } catch (err) {
      console.error(err);
      stopEverything();
      endRun();
      if (!disposed) chooser(notice(`${word}을 진행하는 중에 문제가 생겨서 멈췄어요. 다시 시작해 주세요. (` + err.message + ')', 'bad'));
      return;
    }
    stopEverything();
    endRun();
    const assessment = useMic ? await assess(mock, runPart, result, heard, voices) : null;

    // 시험 도중에 다른 화면으로 나갔더라도(disposed) 녹음된 데까지는 기록에 남긴다.
    const recorded = Object.values(result.recordings).filter(Boolean).length;
    let savedRun = null;
    if (!fast && (recorded || (result.completed && !practice))) {
      const run = { mockId: mock.id, at: new Date().toISOString(), folder, completed: result.completed };
      if (practice) {
        run.part = runPart;
        run.ratings = Object.fromEntries((assessment?.items || []).filter((a) => a.rating !== null).map((a) => [a.q, a.rating]));
      }
      const estimate = estimateOf(assessment);
      if (estimate) run.estimate = estimate;
      savedRun = run;
      if (recorded) {
        // 화면을 떠나도 다시 볼 수 있게 결과를 녹음 옆에 담아 둔다. 담지 못해도 녹음은 남는다.
        const text = resultFile({ mockId: mock.id, completed: result.completed, useMic, assessment, recordings: result.recordings });
        await saveRecording(`${folder}/${RESULT_NAME}`, new Blob([text], { type: 'application/json' })).catch((err) => console.error(err));
      }
      try {
        await updateProgress((p) => {
          if (practice) {
            (p.partRuns ||= []).push(run);
            return;
          }
          const s = activeSeason(p);
          if (s) (s.examRuns ||= []).push(run);
          else (p.freeRuns ||= []).push(run);
        });
        if (quest && examRunCompletesStep({ completed: result.completed, useMic, recorded, wanted, mockId: mock.id })) {
          await markStepDone(quest.mission, quest.step, { mockId: mock.id });
        }
      } catch {
        // 저장이 안 되면 화면 위쪽 알림이 알려 준다. 방금 본 시험은 그대로 다시 들을 수 있게 넘어간다.
      }
    }
    if (disposed) return;
    const hiddenNote = hiddenStop ? notice(`화면이 꺼지거나 다른 앱으로 넘어가서 ${word}을 멈췄어요. 시간이 어긋나기 때문이에요. ${word} 중에는 화면을 켜 둔 채로 해 주세요.`, 'bad') : null;
    if (!result.completed && !recorded) {
      chooser(hiddenNote || notice(`${word}을 그만뒀어요.`));
      return;
    }
    review(mock, steps, result, useMic, assessment, { hiddenNote, part: runPart, run: savedRun });
  });

  // ---------- 예상 점수 ----------
  /** 문항마다 앱이 들은 글자와 말한 시간으로 점수를 어림한다. 문제까지 가지 못한 문항은 "판단 못 함"으로 둔다. */
  async function assess(mock, runPart, result, heard, voices) {
    const items = [];
    let error = null;
    for (const q of questionsOf(runPart)) {
      if (!(q in result.recordings)) {
        items.push({ q, max: q === 11 ? 5 : 3, rating: null, judged: false, skipped: true, notes: [], parts: {}, facts: {}, transcript: '' });
        continue;
      }
      const said = heard[q] ? await heard[q] : { text: '', confidence: null, error: 'no-recording' };
      if (said.error && said.error !== 'unsupported' && said.error !== 'no-recording') error ||= said.error;
      items.push(analyzeAnswer({
        ...questionMaterial(mock, q, format, decks),
        transcript: said.text,
        confidence: said.confidence,
        heard: transcriber.available && !said.error,
        voice: voices[q] ?? null,
      }, scoring));
    }
    const why = onPhone ? null : !transcriber.available
      ? (listening ? '이 브라우저에는 음성 인식이 없어서' : '설정에서 음성 인식을 꺼 두어서')
      : error === 'network' ? '인터넷 연결 문제로 음성 인식이 되지 않아서'
        : error ? '브라우저가 음성 인식을 허용하지 않아서' : null;
    // 한 파트만으로는 전체 점수나 등급을 어림하지 않는다.
    return { items, total: runPart ? null : estimateScore(items, scoring), why };
  }

  /** 앱이 채점한 것이 없을 때(녹음 없이 봤거나 예전 시험) 직접 채점할 수 있게 빈 결과를 만든다. */
  function blankAssessment(seenPart, result) {
    const items = questionsOf(seenPart).map((q) => ({
      q, max: maxOf(q), rating: null, judged: false, skipped: !(q in result.recordings), notes: [], parts: {}, facts: {}, transcript: '',
    }));
    return { items, total: null, why: null };
  }

  /** 앱의 채점 위에 내가 고른 점수를 얹은 결과. */
  function withSelf(base, seenPart) {
    const { items, total } = gradeWithSelf(base.items, base.self, scoring);
    return { ...base, items, total: seenPart ? null : total };
  }

  const ratingsOf = (items) => Object.fromEntries(items.filter((a) => a.rating !== null).map((a) => [a.q, a.rating]));

  /** 기록에 남길 예상 점수. 점수를 내지 못했으면 null. */
  function estimateOf(assessment) {
    const total = assessment?.total;
    if (!total || total.score === null) return null;
    return { score: total.score, low: total.low, high: total.high, grade: total.grade.code, ratings: ratingsOf(assessment.items) };
  }

  // 점수를 연달아 눌러도 누른 순서대로 저장한다.
  let saving = Promise.resolve();
  /** 직접 고르거나 녹음으로 채점한 점수를 시험 기록과 녹음 옆의 결과 파일에 함께 남긴다. */
  function saveRatings(run, mock, result, useMic, base, seenPart) {
    const shown = withSelf(base, seenPart);
    const text = resultFile({ mockId: mock.id, completed: result.completed, useMic, assessment: { ...base, self: { ...base.self } }, recordings: result.recordings });
    const hasFiles = Object.values(result.recordings).some((rec) => rec?.path);
    saving = saving.then(async () => {
      if (hasFiles) await saveRecording(`${run.folder}/${RESULT_NAME}`, new Blob([text], { type: 'application/json' }));
      await updateProgress((p) => {
        const all = [...(p.partRuns || []), ...(p.freeRuns || []), ...(p.seasons || []).flatMap((x) => x.examRuns || [])];
        const target = all.find((x) => x.folder === run.folder);
        if (!target) return;
        if (seenPart) target.ratings = ratingsOf(shown.items);
        else {
          const estimate = estimateOf(shown);
          if (estimate) target.estimate = estimate;
          else delete target.estimate;
        }
      });
    }).catch((err) => console.error(err)); // 저장하지 못하면 화면 위쪽 알림이 알려 준다
  }

  function gradeText(total) {
    const middle = `${total.grade.code} (${total.grade.name})`;
    return total.gradeLow.code === total.gradeHigh.code
      ? `등급으로는 ${middle} 근처예요.`
      : `등급으로는 ${total.gradeLow.code} ~ ${total.gradeHigh.code} 사이, 가운데 ${total.score}점이면 ${middle}예요.`;
  }

  function estimatePanel(assessment) {
    if (!assessment) return null;
    const { total, items, why } = assessment;
    const todo = items.filter(needsSelfRating).length;
    const bySelf = items.filter((a) => a.bySelf).length;
    const canFinish = items.filter((a) => !a.skipped).length >= scoring.conversion.minJudged;
    const head = total.score === null
      ? h('div', { class: 'hero' },
        h('div', { class: 'hero-label' }, '예상 점수 (참고용)'),
        h('h1', null, canFinish ? `직접 채점하면 점수가 나와요 (${total.judged} / ${scoring.conversion.minJudged})` : '점수를 내지 못했어요'),
        canFinish ? h('p', null, `아래 문항에서 내 녹음을 듣고 기준에 맞는 점수를 골라 주세요. ${scoring.conversion.minJudged}문항부터 예상 점수와 등급이 나와요.`) : null,
        h('p', canFinish ? { class: 'hero-note' } : null, bySelf ? '고르는 대로 점수에 반영돼요.' : total.reason === 'silent'
          ? '대부분의 문항에서 말소리가 거의 들리지 않았어요. 마이크가 음소거되어 있거나 다른 마이크가 골라져 있지 않은지 확인하고, 「마이크 확인」으로 들어 본 뒤 다시 해 보세요.'
          : why
          ? `${why} 내 말을 글자로 바꾸지 못했어요. Chrome이나 Edge에서, 인터넷이 연결된 상태로 다시 해 보세요.`
          : `판단할 수 있는 답이 ${total.judged}개뿐이에요. ${scoring.conversion.minJudged}개 이상이어야 점수를 어림해요.`))
      : h('div', { class: 'hero' },
        h('div', { class: 'hero-label' }, '예상 점수 (참고용)'),
        h('h1', null, `${total.low} ~ ${total.high}점`),
        h('p', null, gradeText(total)),
        bySelf ? h('p', { class: 'hero-note' }, `앱이 채점하지 못한 ${bySelf}문항은 직접 고른 점수로 계산했어요.`) : null,
        todo ? h('p', { class: 'hero-note' }, `아직 채점하지 않은 문항이 ${todo}개 있어요. 아래에서 고르면 더 정확해져요.`) : null,
        total.band ? h('p', { class: 'hero-note' }, `이 점수대의 모습: ${total.band.ko}`) : null);
    const partRows = Object.values(scoring.parts).map((p) => {
      const list = items.filter((a) => p.questions.includes(a.q) && a.rating !== null);
      const got = list.reduce((sum, a) => sum + a.rating, 0);
      const of = list.reduce((sum, a) => sum + a.max, 0);
      return h('div', { class: 'part-row' },
        h('span', null, p.label),
        h('div', { class: 'bar' }, h('span', { style: `width: ${of ? Math.round((got / of) * 100) : 0}%` })),
        h('span', { class: 'part-value' }, of ? `${got} / ${of}` : '판단 못 함'));
    });
    return [
      head,
      h('div', { class: 'panel stack' },
        h('h2', null, '파트별로 보면'),
        partRows,
        total.score !== null && total.judged < total.total
          ? h('p', { class: 'small muted' }, `${total.total}문제 중 ${total.judged}문제만 판단할 수 있어서 범위를 넓게 잡았어요.`)
          : null,
        h('p', { class: 'small muted' }, '앱이 음성 인식으로 들은 글자와 말한 시간(직접 채점한 문항은 내가 고른 점수)으로 어림한 값이에요. 문법이 맞는지, 실제 발음이 어떤지, 사진·표의 내용을 맞게 말했는지는 보지 못해요. 실제 점수와 다를 수 있으니, 지난번 예상 점수와 견주어 늘었는지 보는 데 써 주세요.'),
        scoring.levels.confirmed ? null : h('p', { class: 'small muted' }, '등급 구간(AL 160~170, IH 140~150 등)은 널리 알려진 표를 넣었고, 공식 문서로 확인하지는 못했어요. 내 성적표와 다르면 알려 주세요.')),
    ];
  }

  /** 파트별 연습의 결과: 문항마다 참고 점수만. 합계·환산 점수·등급은 내지 않는다. */
  function partResultPanel(assessment) {
    if (!assessment) return null;
    const { items, why } = assessment;
    const seen = items.filter((a) => !a.skipped);
    return h('div', { class: 'panel stack' },
      h('h2', null, '문항별 결과 (참고용)'),
      seen.map((a) => h('div', { class: 'part-row' },
        h('span', null, `${a.q}번 ${PART_OF[a.q]}`),
        h('div', { class: 'bar' }, h('span', { style: `width: ${a.rating === null ? 0 : Math.round((a.rating / a.max) * 100)}%` })),
        h('span', { class: 'part-value' }, a.rating === null ? '판단 못 함' : `${a.rating} / ${a.max}`))),
      why && seen.some((a) => a.rating === null) ? h('p', { class: 'small' }, `${why} 내 말을 글자로 바꾸지 못한 문항이 있어요.`) : null,
      h('p', { class: 'small muted' }, '앱이 음성 인식으로 들은 글자와 말한 시간으로 어림한 값이에요. 문법, 실제 발음, 사진·표의 내용을 맞게 말했는지는 보지 못해요. 전체 예상 점수는 시험장 모드에서 11문제를 모두 봐야 나와요.'));
  }

  function ratingTag(a) {
    if (a.rating === null) return h('span', { class: 'tag plain' }, '판단 못 함');
    const kind = a.rating === a.max ? 'done' : a.rating / a.max >= 0.6 ? '' : 'warn';
    return h('span', { class: `tag ${kind}`.trim() }, `${a.bySelf ? '직접 채점' : '예상'} ${a.rating} / ${a.max}`);
  }

  /** 앱이 채점하지 못한 문항의 점수를 녹음을 듣고 직접 고른다. */
  function selfRatingBox(a, chosen, onPick) {
    return h('div', { class: 'heard stack', role: 'group', 'aria-label': `${a.q}번 직접 채점` },
      h('div', { class: 'small muted' }, '직접 채점: 내 답변에 가장 가까운 것을 골라 주세요.'),
      scoring.selfScale[String(a.max)].map((text, score) => h('button', {
        class: `self-rate${chosen === score ? ' primary' : ''}`,
        'aria-pressed': chosen === score ? 'true' : 'false',
        onclick: () => onPick(score),
      }, h('strong', null, `${score}점`), ' ', text)));
  }

  function heardBox(a) {
    return h('div', { class: 'heard' },
      h('div', { class: 'small muted' }, '앱이 들은 내 말'),
      a.transcript ? h('p', { class: 'heard-text', lang: 'en' }, a.transcript) : h('p', { class: 'small muted' }, '글자로 바뀐 말이 없어요.'),
      a.notes.length ? h('ul', { class: 'notes' }, a.notes.map((n) => h('li', { class: `note ${n.tone}` }, n.text))) : null);
  }

  // ---------- 다시 듣기 ----------
  /**
   * 채점하지 못한 문항의 녹음을 기기 안에서 글자로 바꿔 채점한다. onItem(새 문항 결과)은 하나 끝날 때마다 불린다.
   * PC이거나 이미 인식 파일을 받아 두었으면 바로 시작하고, 휴대폰에서 처음이면 버튼을 눌러야 받는다.
   */
  function hearPanel(mock, base, result, onItem) {
    const box = h('div');
    const waiting = () => waitingForRecording(base.items, base.self, result.recordings);
    if (!waiting().length) return box;
    const mb = (bytes) => Math.round(bytes / 1e6);

    async function run(ready) {
      stopHearing();
      const status = h('p', { role: 'status' }, ready ? '녹음을 글자로 바꿀 준비를 하고 있어요…' : '음성 인식 파일을 받는 중이에요…');
      mount(box, h('div', { class: 'panel stack' },
        h('h2', null, '녹음으로 채점하는 중'),
        status,
        h('p', { class: 'small muted' }, `이 기기 안에서만 처리하고 목소리는 밖으로 나가지 않아요. 몇 분 걸릴 수 있어요. ${onPhone ? '화면을 켜 두고 ' : ''}이 화면에 머물러 주세요.`)));
      const hearer = createHearer({ onProgress: (bytes) => { if (!ready) status.textContent = `음성 인식 파일을 받는 중이에요… ${Math.min(mb(bytes), HEAR_MB)} / 약 ${HEAR_MB}MB`; } });
      let stopped = false;
      let lock = null;
      const mine = { stop() { stopped = true; hearer.close(); lock?.release().catch(() => {}); } };
      hearJob = mine;
      navigator.wakeLock?.request('screen').then((l) => { if (stopped) l.release().catch(() => {}); else lock = l; }, () => {});
      let failed = 0;
      try {
        await hearer.load();
        const list = waiting();
        for (const [i, item] of list.entries()) {
          if (stopped) return;
          if (base.self[item.q] !== undefined) continue; // 그사이 직접 골랐다
          status.textContent = `녹음을 듣고 채점하는 중이에요… ${i + 1} / ${list.length} (${item.q}번)`;
          const rec = result.recordings[item.q];
          let said;
          try {
            said = await hearer.hear(rec.path ? recordingUrl(rec.path) : rec.url);
          } catch (err) {
            if (stopped) return;
            console.error(err);
            failed += 1;
            continue;
          }
          if (stopped) return;
          if (base.self[item.q] !== undefined) continue;
          onItem({
            ...analyzeAnswer({ ...questionMaterial(mock, item.q, format, decks), transcript: said.text, confidence: null, heard: true, voice: said.voice }, scoring),
            listened: true,
          });
        }
      } catch (err) {
        if (stopped) return;
        console.error(err);
        failed = -1;
      }
      mine.stop();
      if (hearJob === mine) hearJob = null;
      if (!failed) mount(box);
      else {
        mount(box, h('div', { class: 'notice bad', role: 'alert' },
          h('p', null, failed < 0
            ? '음성 인식을 켜지 못했어요. 인터넷 연결과 저장 공간을 확인하고 다시 눌러 주세요. 아래에서 직접 채점할 수도 있어요.'
            : `녹음 ${failed}개를 글자로 바꾸지 못했어요. 다시 해 보거나 아래에서 직접 채점해 주세요.`),
          h('button', { onclick: () => run(false) }, '다시 시도')));
      }
    }

    hearReady().then((ready) => {
      if (disposed || !waiting().length) return;
      if (ready && listening) {
        if (box.isConnected) run(true);
        return;
      }
      mount(box, h('div', { class: 'panel stack' },
        h('h2', null, '녹음으로 채점하기'),
        h('p', null, `녹음 ${waiting().length}개를 앱이 듣고 채점해요. 목소리는 이 기기 밖으로 나가지 않아요.`),
        ready ? null : h('p', { class: 'small muted' }, `처음 한 번만 음성 인식 파일(약 ${HEAR_MB}MB)을 받아요. 와이파이에서 눌러 주세요. 다음부터는 시험이 끝나면 저절로 채점돼요.`),
        h('button', { class: 'primary big', onclick: () => run(ready) }, '녹음으로 채점하기')));
    });
    return box;
  }

  function review(mock, steps, result, useMic, firstAssessment, { hiddenNote = null, past = null, part: seenPart = null, run = null } = {}) {
    stopHearing();
    const base = firstAssessment || blankAssessment(seenPart, result);
    base.self ||= {};
    const resultBox = h('div', { class: 'stack' });
    const drawResult = () => {
      const now = withSelf(base, seenPart);
      mount(resultBox, seenPart ? partResultPanel(now) : estimatePanel(now));
      return now;
    };
    let assessment = drawResult();
    document.body.classList.remove('exam-running');
    const redraw = {}; // 문제 번호 → 그 문항의 점수 표시를 다시 그리기
    const screenOf = (q) => steps.find((s) => s.kind === 'record' && s.q === q).screen;

    const items = questionsOf(seenPart).map((q) => {
      const info = questionInfo(mock, q) || {};
      const rec = result.recordings[q];
      const markOf = () => base.items.find((a) => a.q === q && !a.skipped) || null;
      const heardEl = h('div');
      const tagBox = h('span');
      const rateBox = h('div');
      const drawMark = () => {
        const mark = markOf();
        if (!mark) return;
        mount(heardEl, mark.transcript || mark.notes.length ? heardBox(mark) : null);
        mount(tagBox, ' ', ratingTag(assessment.items.find((a) => a.q === q)));
        if (!needsSelfRating(mark)) {
          mount(rateBox);
          return;
        }
        mount(rateBox, selfRatingBox(mark, base.self[q], (score) => {
          base.self[q] = score;
          assessment = drawResult();
          drawMark();
          rateBox.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
          if (run) saveRatings(run, mock, result, useMic, base, seenPart);
        }));
      };
      redraw[q] = drawMark;
      drawMark();
      const screenBox = h('div', { class: 'review-screen' });
      const answer = [info.easy && ['쉬운 답변', info.easy], info.sample && ['모범 답변', info.sample], info.ko && ['뜻', info.ko], info.tip && ['팁', info.tip]].filter(Boolean);
      return h('div', { class: 'panel stack' },
        h('h2', null, `${q}번 `, h('span', { class: 'tag plain' }, PART_OF[q]), tagBox),
        info.text ? h('p', { class: 'review-text' }, info.text) : null,
        h('details', {
          ontoggle: async (e) => {
            if (e.target.open && !screenBox.firstChild) mount(screenBox, await renderBody(screenOf(q).body));
          },
        }, h('summary', null, '문제 화면 다시 보기'), screenBox),
        rec
          ? h('div', null, h('div', { class: 'small muted' }, '내 답변'), h('audio', { controls: true, preload: 'none', src: rec.path ? recordingUrl(rec.path) : rec.url }),
            rec.path ? null : h('div', { class: 'small muted' }, '파일로 저장하지 못해서, 이 화면을 떠나면 사라져요.'))
          : h('p', { class: 'small muted' }, useMic ? '녹음이 없어요.' : `녹음 없이 ${practice ? '한 연습' : '본 시험'}이에요.`),
        heardEl,
        rateBox,
        answer.length
          ? h('details', null, h('summary', null, '답변 예시 보기'), answer.map(([label, text]) => h('p', null, h('span', { class: 'tag plain' }, label), ' ', text)))
          : null);
    });

    const coaching = seenPart ? coachingFor(mock, format, seenPart) : null;
    const teacher = mock.review
      ? h('div', { class: 'panel stack' },
        h('h2', null, '선생님 자료와 비교하기'),
        mock.review.audio ? h('div', null, h('div', { class: 'small muted' }, '전 파트 맞춤 답변'), audioPlayer(materialUrl(mock.review.audio))) : null,
        mock.review.notes ? h('p', null, h('a', { href: materialUrl(mock.review.notes), target: '_blank', rel: 'noopener' }, '코칭 때 지적받은 내용 메모 열기')) : null,
        coaching ? h('div', null, h('div', { class: 'small muted' }, coaching.label), audioPlayer(materialUrl(coaching.path))) : null,
        !seenPart && mock.review.more?.length
          ? h('details', null, h('summary', null, '그때 받은 교정 코칭 다시 듣기'),
            mock.review.more.map((m) => h('div', null, h('div', { class: 'small muted' }, m.label), audioPlayer(materialUrl(m.path)))))
          : null)
      : null;

    const answerLines = (info) => [info.easy && ['쉬운 답변', info.easy], info.sample && ['모범 답변', info.sample], info.ko && ['뜻', info.ko], info.tip && ['팁', info.tip]]
      .filter(Boolean)
      .map(([label, text]) => h('p', { class: 'review-text' }, h('span', { class: 'tag plain' }, label), ' ', text));
    const extraItems = seenPart ? extrasFor(mock, ruleOf(seenPart)) : mock.extras?.items || [];
    const extras = extraItems.length
      ? h('div', { class: 'panel stack' },
        h('h2', null, '같은 주 추가 복원 문제'),
        seenPart ? null : h('p', { class: 'small muted' }, mock.extras.note || ''),
        extraItems.map((item) => h('details', null,
          h('summary', null, item.label),
          item.text ? h('p', { class: 'review-text' }, item.text) : null,
          answerLines(item))))
      : null;

    const hearing = hearPanel(mock, base, result, (item) => {
      base.items = base.items.map((a) => (a.q === item.q ? item : a));
      assessment = drawResult();
      redraw[item.q]();
      if (run) saveRatings(run, mock, result, useMic, base, seenPart);
    });
    const nextMock = mocks[(mocks.findIndex((m) => m.id === mock.id) + 1) % mocks.length];
    mount(el,
      h('h1', null, past ? `지난 ${word} 다시 듣기` : result.completed ? '수고했어요. 내 답변을 들어 보세요' : `중간에 그만둔 ${word}이에요`),
      h('p', { class: 'muted' }, seenPart ? `${partLabel(seenPart)} · ` : '', `${mock.title} · `, past ? `${localDateTime(past.at)}에 ${practice ? '한 연습' : '본 시험'} · ` : '',
        result.completed ? `${questionsOf(seenPart).length}문제를 끝까지 ${practice ? '했어요' : '봤어요'}.` : '녹음된 데까지만 보여 드려요.',
        fast && !past ? ' (빠른 확인 모드라 기록에는 남기지 않았어요.)' : ''),
      hiddenNote,
      quest && !past && result.completed && !useMic
        ? notice('녹음 없이 본 시험은 미션 완료로 세지 않아요. 마이크가 고장이라면 미션 화면에서 「마이크가 안 돼요」를 눌러 주세요.')
        : null,
      quest && !past && result.completed && wanted && wanted !== mock.id
        ? notice(`이 미션 단계는 「${mocks.find((m) => m.id === wanted)?.title || wanted}」 세트로 봐야 완료돼요. 방금 본 시험은 기록에는 남았어요.`)
        : null,
      past && !firstAssessment ? notice(`이 ${word}은 아직 채점한 결과가 없어요.`) : null,
      hearing,
      resultBox,
      teacher,
      items,
      extras,
      mock.from ? h('p', { class: 'small muted' }, '원문: ', h('a', { href: materialUrl(mock.from), target: '_blank', rel: 'noopener' }, mock.from)) : null,
      h('div', { class: 'row' },
        seenPart ? [
          h('button', { class: 'primary', onclick: () => start(mock, { withoutMic: !useMic }) }, '이 세트 다시 하기'),
          nextMock.id !== mock.id ? h('button', { onclick: () => start(nextMock, { withoutMic: !useMic }) }, `다음 세트 하기 (${nextMock.title})`) : null,
        ] : null,
        h('button', { onclick: () => { chooser(); window.scrollTo(0, 0); } }, past ? `${word} 목록으로` : seenPart ? '다른 파트·세트 고르기' : '다른 세트 고르기'),
        quest ? h('a', { class: 'button primary', href: `#/mission/${encodeURIComponent(quest.mission)}` }, '미션으로 돌아가기') : null));
    window.scrollTo(0, 0);
  }

  chooser();

  return () => {
    disposed = true;
    stopHearing();
    window.removeEventListener('beforeunload', warnLeave);
    setLeaveGuard(null);
    stopEverything();
    meter.close();
    releaseMic();
    for (const url of blobUrls) URL.revokeObjectURL(url);
    document.body.classList.remove('exam-running');
  };
}
