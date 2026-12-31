// 미션 화면: 단계별로 음성 강의 듣기, PDF 열기, 카드·녹음·시험 단계 실행, 완료 표시.
import { h, mount, notice, audioPlayer } from '../dom.js';
import { getJson, loadProgress, updateProgress, activeSeason, markStepDone, materialUrl } from '../store.js';
import { isMissionDone, stepNeedsRecording, timeLabel } from '../core/planner.js';
import { createRecorder, releaseMic, MicError } from '../audio.js';
import { startRecorder, isRealTake } from '../core/guard.js';

const audioLabel = (rel) => rel.split('/').at(-1).replace(/\.[a-z0-9]+$/i, '').replace(/^\[음강\]\s*/, '');
const pdfHref = (p) => `#/pdf?file=${encodeURIComponent(p.path)}&page=${p.page || 1}&label=${encodeURIComponent(p.label)}`;

export async function render(el, params) {
  const [missions, progress] = await Promise.all([getJson('/data/missions.json'), loadProgress()]);
  const mission = missions.find((m) => m.id === params.id);
  if (!mission) {
    mount(el, notice('없는 미션이에요.'), h('a', { href: '#/' }, '홈으로 가기'));
    return undefined;
  }

  let recorder = null;
  let recordingStep = null;
  let micError = null;
  let micChecked = false; // "마이크가 안 돼요"를 눌러 봤는데 마이크가 멀쩡했다
  let recordStartedAt = 0;
  let shortTake = null; // 너무 짧아서 세지 않은 녹음이 있는 단계 id
  const takeUrls = {}; // 단계 id → 방금 녹음한 것

  const season = () => activeSeason(progress);
  const stepState = (id) => season()?.missions?.[mission.id]?.steps?.[id] || {};

  // 저장이 안 되면 화면 위쪽 알림이 알려 준다. 여기서는 화면만 다시 그린다.
  const finish = (stepId, extra) => markStepDone(mission.id, stepId, extra).catch(() => {}).then(draw);
  const micMessage = (err) => (err instanceof MicError ? err.message : '마이크를 여는 중에 문제가 생겼어요.');

  /** 카드·시험 단계에서 "마이크가 안 돼요"를 눌렀을 때: 정말 안 되는지 확인한다. */
  async function checkMic() {
    try {
      recorder ||= await createRecorder();
      micError = null;
      micChecked = true;
    } catch (err) {
      recorder = null;
      micError = micMessage(err);
    }
    draw();
  }

  async function setStep(stepId, change) {
    await updateProgress((p) => {
      const s = activeSeason(p);
      if (!s) return;
      s.missions ||= {};
      const m = (s.missions[mission.id] ||= { steps: {} });
      m.steps ||= {};
      const next = change(m.steps[stepId] || {});
      if (next) m.steps[stepId] = next;
      else delete m.steps[stepId];
    }).catch(() => {});
    draw();
  }

  async function toggleRecording(step) {
    if (recordingStep === step.id) {
      const blob = await recorder.stop();
      recordingStep = null;
      // 눌렀다 바로 끈 녹음은 연습으로 세지 않는다.
      shortTake = isRealTake({ ms: Date.now() - recordStartedAt, size: blob.size }) ? null : step.id;
      if (!shortTake) {
        if (takeUrls[step.id]) URL.revokeObjectURL(takeUrls[step.id]);
        takeUrls[step.id] = URL.createObjectURL(blob);
        const takes = (stepState(step.id).takes || 0) + 1;
        if (takes >= step.count && season()) {
          await finish(step.id, { takes });
        } else {
          await setStep(step.id, (prev) => ({ ...prev, takes }));
        }
      } else {
        draw();
      }
      return;
    }
    if (recordingStep) return;
    try {
      recorder = await startRecorder(recorder, createRecorder);
      micError = null;
    } catch (err) {
      recorder = null;
      micError = micMessage(err);
      draw();
      return;
    }
    recordStartedAt = Date.now();
    shortTake = null;
    recordingStep = step.id;
    draw();
  }

  function action(step, done) {
    const cancel = h('button', {
      class: 'quiet',
      onclick: () => setStep(step.id, () => null),
    }, '완료 취소');
    const skip = h('button', {
      class: 'quiet',
      onclick: () => {
        if (window.confirm('마이크가 안 돼서 녹음 없이 완료로 표시할까요?\n녹음은 못 해도 소리 내어 말하는 연습은 꼭 해 주세요.')) finish(step.id, { withoutRecording: true });
      },
    }, '녹음 없이 완료로 표시');
    // 녹음 없이 넘어가는 길은 마이크가 정말 안 될 때만 연다.
    const micHelp = micError
      ? skip
      : micChecked
        ? h('span', { class: 'muted small' }, '마이크가 잘 돼요. 녹음하며 진행해 주세요.')
        : h('button', { class: 'quiet', onclick: checkMic }, '마이크가 안 돼요');

    if (step.kind === 'listen' || step.kind === 'check') {
      return done ? cancel : h('button', { class: 'primary', disabled: !season(), onclick: () => finish(step.id) }, '다 했어요');
    }
    if (step.kind === 'cards') {
      const q = new URLSearchParams({ part: step.deck.part, groups: (step.deck.groups || []).join(','), mission: mission.id, step: step.id, count: String(step.count) });
      const recorded = stepState(step.id).recorded || 0;
      return [
        h('a', { class: `button ${done ? '' : 'primary'}`.trim(), href: `#/cards?${q}` },
          done ? '카드 훈련 다시 하기' : recorded ? `이어서 하기 (녹음 ${recorded} / ${step.count}장)` : `카드 훈련 시작 (녹음하며 ${step.count}장)`),
        done ? cancel : season() ? micHelp : null,
      ];
    }
    if (step.kind === 'exam') {
      const q = new URLSearchParams({ mission: mission.id, step: step.id });
      if (step.mock) q.set('mock', step.mock);
      return [
        h('a', { class: `button ${done ? '' : 'primary'}`.trim(), href: `#/exam?${q}` }, done ? '시험장 모드 다시 보기' : '시험장 모드로 가기'),
        done ? cancel : season() ? micHelp : null,
      ];
    }
    // record
    const takes = stepState(step.id).takes || 0;
    const active = recordingStep === step.id;
    return [
      h('button', { class: active ? '' : 'primary', disabled: Boolean(recordingStep && !active), onclick: () => toggleRecording(step) },
        active ? [h('span', { class: 'rec-dot' }), '녹음 끝내기'] : '녹음 시작'),
      h('span', { class: 'muted small' }, done ? `녹음 ${takes}번 했어요` : `녹음 ${takes} / ${step.count}번`),
      shortTake === step.id ? h('span', { class: 'small', style: 'color: var(--bad);' }, '너무 짧아서 세지 않았어요. 3초 이상 말해 주세요.') : null,
      done ? cancel : season() && micError ? skip : null,
    ];
  }

  function stepPanel(step, index) {
    const done = Boolean(stepState(step.id).doneAt);
    const silent = done && stepState(step.id).withoutRecording;
    return h('div', { class: 'panel stack' },
      h('div', { class: 'row spread' },
        h('h2', { style: 'margin: 0;' }, `${index + 1}. ${step.title}`),
        h('div', { class: 'row' },
          step.minutes ? h('span', { class: 'tag plain' }, `${step.minutes}분`) : null,
          step.optional ? h('span', { class: 'tag warn' }, '선택') : null,
          silent ? h('span', { class: 'tag warn' }, '녹음 없이 완료') : done ? h('span', { class: 'tag done' }, '완료') : null)),
      step.note ? h('p', { class: 'small muted' }, step.note) : null,
      (step.audio || []).map((rel) => h('div', null, h('div', { class: 'small muted' }, audioLabel(rel)), audioPlayer(materialUrl(rel)))),
      step.pdfs?.length ? h('div', { class: 'row' }, step.pdfs.map((p) => h('a', { class: 'button', href: pdfHref(p) }, `${p.label} 열기`))) : null,
      takeUrls[step.id] ? h('div', null, h('div', { class: 'small muted' }, '방금 녹음한 것'), h('audio', { controls: true, src: takeUrls[step.id] })) : null,
      h('div', { class: 'row' }, action(step, done)));
  }

  function draw() {
    const required = mission.steps.filter((s) => !s.optional);
    const doneCount = required.filter((s) => stepState(s.id).doneAt).length;
    const allDone = season() && isMissionDone(mission, season().missions?.[mission.id]);
    mount(el,
      h('p', null, h('a', { href: '#/' }, '← 홈으로')),
      h('h1', null, `미션 ${mission.id.slice(1)}. ${mission.title}`),
      h('p', { class: 'muted' }, `약 ${timeLabel(mission.minutes)} · 단계 ${doneCount}/${required.length}`,
        mission.steps.some(stepNeedsRecording) ? ' · 말하는 단계는 녹음을 해야 완료돼요.' : ''),
      season() ? null : notice('시즌을 시작해야 완료가 기록돼요. 홈에서 시험 날짜를 먼저 넣어 주세요.'),
      micError ? notice(micError, 'bad') : null,
      allDone ? h('div', { class: 'notice good', role: 'status' }, '이 미션을 끝냈어요. ', h('a', { href: '#/' }, '홈으로 돌아가기')) : null,
      mission.steps.map(stepPanel));
  }

  draw();

  return () => {
    if (recordingStep) recorder?.stop();
    releaseMic();
    for (const url of Object.values(takeUrls)) URL.revokeObjectURL(url);
  };
}
