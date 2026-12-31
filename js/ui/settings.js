// 설정: 읽기 음성 고르기, 시즌 끝내기, 기록이 저장되는 곳 안내.
import { h, mount, notice } from '../dom.js';
import { loadProgress, updateProgress, activeSeason } from '../store.js';
import { dateLabel } from './home.js';
import { listEnglishVoices, speak, stopSpeaking, beep } from '../audio.js';
import { pickDefaultVoice } from '../core/voice.js';
import { isValidProgress } from '../core/progress-shape.js';
import { onPhone } from '../env.js';

const SAMPLE = 'In this part, you will answer three questions. Begin preparing now.';
const RATES = [[0.9, '조금 느리게'], [1, '보통'], [1.1, '조금 빠르게']];

export async function render(el) {
  const [progress, voices] = await Promise.all([loadProgress(), listEnglishVoices()]);
  progress.settings ||= {};
  const auto = pickDefaultVoice(voices);

  const save = (change) => updateProgress((p) => {
    p.settings ||= {};
    change(p.settings);
  });

  function draw() {
    const season = activeSeason(progress);
    const settings = progress.settings;
    const testButton = h('button', {
      onclick: async () => {
        testButton.disabled = true;
        stopSpeaking();
        await speak(SAMPLE, { voice: settings.voice, rate: settings.rate });
        await beep();
        testButton.disabled = false;
      },
    }, '들어 보기');

    mount(el,
      h('h1', null, '설정'),
      h('div', { class: 'panel stack' },
        h('h2', null, '시험 안내 음성'),
        h('p', { class: 'muted small' }, '시험장 모드에서 안내와 질문을 읽어 주는 목소리예요. 여러 개를 들어 보고 실제 시험과 가장 비슷한 것을 고르세요. 수업 모의고사의 8~10번 질문은 선생님 자료의 실제 음성 파일로 나옵니다.'),
        voices.length
          ? [
            h('div', { class: 'row' },
              h('label', { for: 'voice' }, '목소리'),
              h('select', {
                id: 'voice',
                onchange: (e) => save((s) => { s.voice = e.target.value || undefined; }),
              },
              h('option', { value: '', selected: !settings.voice }, `자동${auto ? ` (${auto.name})` : ''}`),
              voices.map((v) => h('option', { value: v.name, selected: settings.voice === v.name }, `${v.name} · ${v.lang}`)))),
            h('div', { class: 'row' },
              h('label', { for: 'rate' }, '빠르기'),
              h('select', {
                id: 'rate',
                onchange: (e) => save((s) => { s.rate = Number(e.target.value); }),
              }, RATES.map(([value, label]) => h('option', { value: String(value), selected: (settings.rate || 1) === value }, label))),
              testButton),
          ]
          : notice('이 브라우저에는 영어 읽기 음성이 없어요. Chrome이나 Edge에서 열면 고를 수 있어요.')),
      h('div', { class: 'panel stack' },
        h('h2', null, '예상 점수 (음성 인식)'),
        h('label', { class: 'choice' },
          h('input', {
            type: 'checkbox',
            checked: settings.transcribe !== false,
            onchange: (e) => save((s) => { s.transcribe = e.target.checked; }),
          }),
          h('span', null, '답하는 동안 내 말을 글자로 바꿔서 예상 점수 알려 주기')),
        h('p', { class: 'muted small' }, '시험장 모드와 대화 연습에서 쓰여요. 브라우저(Chrome·Edge)의 음성 인식을 쓰기 때문에, 켜 두면 답하는 동안 내 목소리가 브라우저 회사(구글·마이크로소프트)의 서버로 전송되고 인터넷이 필요해요. 끄면 결과 화면에서 「녹음으로 채점하기」를 눌러 이 기기 안에서 채점할 수 있어요. 휴대폰용 앱은 늘 휴대폰 안에서 녹음으로 채점해요.'),
        (window.SpeechRecognition || window.webkitSpeechRecognition) ? null : notice('이 브라우저에는 음성 인식이 없어요. Chrome이나 Edge에서 열면 쓸 수 있어요.')),
      h('div', { class: 'panel stack' },
        h('h2', null, '시즌'),
        season
          ? [
            h('p', null, `지금 시즌: 시험일 ${dateLabel(season.examDate)}`),
            h('p', { class: 'small muted' }, '시험 날짜만 바꾸려면 홈 화면 아래의 「시험 날짜 바꾸기」를 쓰세요. 한 것이 그대로 남아요.'),
            h('div', null, h('button', {
              onclick: async () => {
                if (!window.confirm('이 시즌을 끝낼까요? 기록은 "지난 시즌"으로 남고, 홈에서 새 시즌을 시작할 수 있어요.')) return;
                await updateProgress((p) => { p.activeSeasonId = null; }).catch(() => {});
                draw();
              },
            }, '이 시즌 끝내기')),
          ]
          : h('p', { class: 'muted' }, '진행 중인 시즌이 없어요. ', h('a', { href: '#/' }, '홈에서 시작하기'))),
      onPhone ? phonePanel() : h('div', { class: 'panel' },
        h('h2', null, '기록이 저장되는 곳'),
        h('p', { class: 'small muted' }, '학습 기록은 이 폴더의 "기록/progress.json" 파일에, 시험장 모드 녹음은 "녹음" 폴더에 저장돼요. 녹음은 이 PC에만 남고 GitHub에는 올라가지 않아요.')));
  }

  // 휴대폰: 기록은 휴대폰 안에만 있으므로 백업 파일로 내려받고 되살릴 수 있게 한다.
  function phonePanel() {
    const status = h('p', { class: 'small', role: 'status' });
    const usage = h('p', { class: 'small muted' });
    navigator.storage?.estimate?.().then(({ usage: used }) => {
      if (used) usage.textContent = `이 앱이 휴대폰에서 쓰는 공간: 약 ${Math.round(used / 1024 / 1024)}MB (자료와 녹음 포함)`;
    }).catch(() => {});
    const download = h('button', {
      onclick: () => {
        const blob = new Blob([JSON.stringify(progress, null, 2)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: `스피킹기록-${new Date().toISOString().slice(0, 10)}.json` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
        status.textContent = '백업 파일을 내려받았어요. 휴대폰의 「다운로드」 폴더에 있어요.';
      },
    }, '기록 백업 파일 내려받기');
    const picker = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    picker.addEventListener('change', async () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        data = null;
      }
      if (!isValidProgress(data)) {
        status.textContent = '이 파일은 앱의 기록 백업이 아니에요.';
        return;
      }
      if (!window.confirm('지금 휴대폰의 기록을 이 백업으로 바꿀까요? 지금 기록은 없어져요.')) return;
      await updateProgress((p) => {
        for (const key of Object.keys(p)) delete p[key];
        Object.assign(p, data);
      }).catch(() => {});
      draw();
    });
    return h('div', { class: 'panel stack' },
      h('h2', null, '휴대폰 기록'),
      h('p', { class: 'small muted' }, '휴대폰에서 한 기록과 녹음은 이 휴대폰 안에만 저장돼요(PC 기록과 자동으로 합쳐지지 않아요). 휴대폰을 바꾸거나 브라우저 데이터를 지우면 사라지니, 가끔 백업 파일을 내려받아 두세요.'),
      usage,
      h('div', { class: 'row' }, download, h('button', { onclick: () => picker.click() }, '백업에서 되살리기'), picker),
      status);
  }

  draw();
  return () => stopSpeaking();
}
