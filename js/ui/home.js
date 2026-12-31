// 홈: 시즌이 없으면 시험일을 넣어 시작하고, 있으면 D-day와 오늘의 미션을 보여 준다.
import { h, mount, notice } from '../dom.js';
import { getJson, loadProgress, updateProgress, activeSeason, todayString } from '../store.js';
import { singleFlight } from '../core/guard.js';
import { PRESETS, planSeason, todayView, isMissionDone, addDays, timeLabel, presetSummary, rescheduleSeason } from '../core/planner.js';

const PRESET_INFO = {
  basic: { label: '기본', text: '시험 6일 전부터 하루 1~2시간씩 하고, 전날에 미션 6개를 몰아서 합니다.' },
  busy: { label: '바쁠 때', text: '시험 5일 전부터 꼭 필요한 미션 9개만 합니다.' },
  plenty: { label: '고르게 나눠서', text: '시험 5일 전부터 미션 12개를 닷새에 고르게 나눠 합니다. 전날이 가벼워요.' },
};
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

export function dateLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${m}월 ${d}일 (${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}

export async function render(el) {
  const [missions, progress] = await Promise.all([getJson('/data/missions.json'), loadProgress()]);
  const byId = new Map(missions.map((m) => [m.id, m]));
  const today = todayString();

  const minutesOf = (ids) => ids.reduce((sum, id) => sum + (byId.get(id)?.minutes || 0), 0);
  // 일정 이름 옆의 시간은 실제 미션 시간으로 계산해서 보여 준다.
  const presetLabel = (key) => (PRESET_INFO[key] ? `${PRESET_INFO[key].label} (약 ${Math.round(presetSummary(key, missions).minutes / 60)}시간)` : '');

  // ---------- 시즌이 없을 때 ----------
  function startView() {
    const state = { examDate: '', preset: 'basic' };
    const preview = h('div');
    const startButton = h('button', { class: 'primary big', disabled: true, onclick: start }, '시즌 시작');

    function drawPreview() {
      startButton.disabled = true;
      if (!state.examDate) {
        mount(preview, h('p', { class: 'muted' }, '시험 날짜를 고르면 날짜별 계획이 여기에 보여요.'));
        return;
      }
      let plan;
      try {
        plan = planSeason(state.examDate, today, state.preset);
      } catch {
        mount(preview, notice('시험 날짜가 오늘보다 앞이에요. 다시 골라 주세요.', 'bad'));
        return;
      }
      startButton.disabled = false;
      const dates = Object.keys(plan).sort();
      const squeezed = PRESETS[state.preset].some((slot) => addDays(state.examDate, -slot.daysBefore) < today);
      mount(preview,
        squeezed ? notice('시험까지 남은 날이 적어서, 지난 날짜의 미션을 오늘로 모았어요. 다 못 해도 괜찮으니 위에서부터 해 보세요.') : null,
        dates[0] > today ? h('p', { class: 'muted' }, `미션은 ${dateLabel(dates[0])}부터 시작돼요. 그 전에는 템플릿 훈련과 시험장 모드를 자유롭게 써 보세요.`) : null,
        h('ul', { class: 'list' }, dates.map((date) => h('li', null,
          h('div', { class: 'row spread' }, h('strong', null, date === today ? `오늘 · ${dateLabel(date)}` : dateLabel(date)), h('span', { class: 'tag plain' }, timeLabel(minutesOf(plan[date])))),
          h('div', { class: 'small muted' }, plan[date].map((id) => byId.get(id)?.title || id).join(' · '))))));
    }

    // 시작 버튼을 두 번 눌러도 시즌은 하나만 생긴다. (함수 선언으로 두어 위의 버튼이 먼저 써도 된다)
    function start() {
      return startOnce();
    }
    const startOnce = singleFlight(async () => {
      const plan = planSeason(state.examDate, today, state.preset);
      if (progress.activeSeasonId) return seasonView();
      await updateProgress((p) => {
        const season = {
          id: `s${state.examDate}-${Date.now().toString(36)}`,
          examDate: state.examDate,
          preset: state.preset,
          startedAt: new Date().toISOString(),
          plan,
          missions: {},
          examRuns: [],
        };
        p.seasons.push(season);
        p.activeSeasonId = season.id;
      }).catch(() => {}); // 저장이 안 되면 화면 위쪽 알림이 알려 준다(바뀐 내용은 들고 있다가 다시 저장한다)
      seasonView();
    });

    const past = progress.seasons.filter((s) => s.id !== progress.activeSeasonId);
    mount(el,
      h('h1', null, '새 시즌 시작하기'),
      h('p', { class: 'muted' }, '시험 날짜를 넣으면 "시험 전 1주일 집중 셀프훈련 코스"의 미션 12개가 날짜별로 나뉘어요. 성적 유효기간이 끝나 다시 볼 때마다 새 시즌으로 시작하면 됩니다.'),
      h('div', { class: 'panel stack' },
        h('div', { class: 'row' },
          h('label', { for: 'exam-date' }, '시험 날짜'),
          h('input', {
            type: 'date', id: 'exam-date', min: today,
            onchange: (e) => { state.examDate = e.target.value; drawPreview(); },
          })),
        h('div', { class: 'stack' }, h('label', null, '일정 고르기'),
          Object.entries(PRESET_INFO).map(([key, info]) => h('label', { class: 'choice' },
            h('input', { type: 'radio', name: 'preset', value: key, checked: key === state.preset, onchange: () => { state.preset = key; drawPreview(); } }),
            h('span', null, h('strong', null, presetLabel(key)), h('span', { class: 'muted small' }, ` ${info.text} 가장 긴 날은 ${timeLabel(presetSummary(key, missions).heaviest)}쯤이에요.`)))))),
      h('div', { class: 'panel' }, h('h2', null, '날짜별 계획'), preview),
      startButton,
      past.length
        ? h('div', { class: 'panel', style: 'margin-top: 1rem;' }, h('h2', null, '지난 시즌'),
          h('ul', { class: 'list' }, past.map((s) => {
            const view = todayView(s, today, missions);
            return h('li', null, `시험일 ${s.examDate} · 미션 ${view.done}/${view.total}개 완료 · 시험장 모드 ${(s.examRuns || []).length}회`);
          })))
        : null);
    drawPreview();
  }

  // ---------- 시즌 진행 중 ----------
  function missionItem(id, season) {
    const mission = byId.get(id);
    if (!mission) return null;
    const steps = season.missions?.[id]?.steps || {};
    const required = mission.steps.filter((s) => !s.optional);
    const doneSteps = required.filter((s) => steps[s.id]?.doneAt).length;
    const done = isMissionDone(mission, season.missions?.[id]);
    return h('li', { class: 'row spread' },
      h('div', null,
        h('div', null, h('strong', null, `미션 ${id.slice(1)}. ${mission.title}`), ' ', done ? h('span', { class: 'tag done' }, '완료') : null),
        h('div', { class: 'small muted' }, `${timeLabel(mission.minutes)} · 단계 ${doneSteps}/${required.length}`)),
      h('a', { class: `button ${done ? '' : 'primary'}`.trim(), href: `#/mission/${id}` }, done ? '다시 보기' : doneSteps ? '이어서 하기' : '시작'));
  }

  /** 시험 날짜를 바꾸는 접이식 상자. 한 것은 그대로 두고 남은 미션만 새 날짜에 맞춰 다시 나눈다. */
  function rescheduleBox(season) {
    const input = h('input', { type: 'date', id: 'new-exam-date', min: today, value: season.examDate });
    const message = h('span', { class: 'small', style: 'color: var(--bad);' });
    return h('details', { class: 'panel' },
      h('summary', null, '시험 날짜 바꾸기'),
      h('p', { class: 'small muted' }, '시험을 미루거나 당겼을 때 써요. 이미 끝낸 미션과 시험 기록은 그대로 두고, 남은 미션만 새 날짜에 맞춰 다시 나눠요.'),
      h('div', { class: 'row' },
        h('label', { for: 'new-exam-date' }, '새 시험 날짜'),
        input,
        h('button', {
          onclick: async () => {
            const date = input.value;
            if (!date || date < today) {
              message.textContent = '오늘이나 그 뒤의 날짜를 골라 주세요.';
              return;
            }
            await updateProgress((p) => {
              const s = activeSeason(p);
              if (s) rescheduleSeason(s, date, today);
            }).catch(() => {});
            seasonView();
          },
        }, '이 날짜로 바꾸기'),
        message),
      h('p', { class: 'small muted' }, '일정 종류(기본·바쁠 때·고르게)까지 바꾸려면 설정에서 이 시즌을 끝내고 새로 시작해 주세요.'));
  }

  function seasonView() {
    const season = activeSeason(progress);
    const view = todayView(season, today, missions);
    const ddayText = view.dday > 0 ? `D-${view.dday}` : view.dday === 0 ? 'D-DAY' : '시험 끝';
    const allIds = Object.keys(season.plan).sort().flatMap((date) => season.plan[date]);
    const doneIds = allIds.filter((id) => byId.has(id) && isMissionDone(byId.get(id), season.missions?.[id]));

    // 오늘 할 것이 없는 날에는 다음 미션을 미리 할 수 있게 보여 준다.
    const nextId = view.upcoming[0]?.ids[0] || null;

    const todayPanel = view.dday < 0
      ? h('div', { class: 'panel stack' },
        h('h2', null, '시험이 끝났어요. 수고했어요!'),
        h('p', { class: 'muted' }, '이 시즌을 마치면 기록은 "지난 시즌"으로 남고, 다음 시험 때 새 시즌을 시작할 수 있어요.'),
        h('div', null, h('button', {
          class: 'primary',
          onclick: async () => {
            await updateProgress((p) => { p.activeSeasonId = null; }).catch(() => {});
            startView();
          },
        }, '이 시즌 마치기')))
      : h('div', { class: 'panel' },
        h('div', { class: 'row spread' },
          h('h2', { style: 'margin: 0;' }, view.dday === 0 ? '오늘이 시험날이에요' : '오늘의 미션'),
          view.today.length ? h('span', { class: 'tag plain' }, `오늘 약 ${timeLabel(minutesOf(view.today))}`) : null),
        view.dday === 0 ? h('p', { class: 'muted' }, '아침에는 치트키를 한 번 읽고, 모의고사 맞춤 답변을 들으며 "이런 느낌으로 말하자"를 되새겨 보세요.') : null,
        view.today.length
          ? h('ul', { class: 'list' }, view.today.map((id) => missionItem(id, season)))
          : h('p', { class: 'muted' }, view.overdue.length ? '오늘 정해진 미션은 없어요. 아래 밀린 미션부터 해 보세요.'
            : view.upcoming.length ? [`오늘 정해진 미션은 없어요. 다음 미션은 ${dateLabel(view.upcoming[0].date)}에 있어요. 그동안 `, h('a', { href: '#/cards' }, '템플릿 훈련'), '을 10분만 해 보거나, 아래 미션을 미리 해 두어도 좋아요.']
              : ['계획한 미션을 모두 끝냈어요. ', h('a', { href: '#/exam' }, '시험장 모드'), '로 실전 감각을 유지해 보세요.']),
        !view.today.length && !view.overdue.length && nextId ? h('ul', { class: 'list' }, missionItem(nextId, season)) : null);

    mount(el,
      h('div', { class: 'hero' },
        h('div', { class: 'row spread' },
          h('div', null, h('h1', null, ddayText), h('p', null, `시험일 ${dateLabel(season.examDate)} · ${presetLabel(season.preset)}`)),
          h('div', { class: 'row' }, h('a', { class: 'button', href: '#/cards' }, '템플릿 훈련'), h('a', { class: 'button', href: '#/chat' }, '대화 연습'), h('a', { class: 'button', href: '#/practice' }, '파트별 연습'), h('a', { class: 'button', href: '#/exam' }, '시험장 모드'))),
        h('div', { class: 'row spread hero-progress' }, h('strong', null, '전체 진행'), h('span', null, `미션 ${view.done} / ${view.total}개`)),
        h('div', { class: 'bar' }, h('span', { style: `width: ${view.total ? Math.round((view.done / view.total) * 100) : 0}%` }))),
      todayPanel,
      view.overdue.length
        ? h('div', { class: 'panel' }, h('h2', null, '밀린 미션'), h('p', { class: 'small muted' }, '다 못 해도 괜찮아요. 중요한 것부터 골라서 해 보세요.'),
          h('ul', { class: 'list' }, view.overdue.map((id) => missionItem(id, season))))
        : null,
      view.upcoming.length
        ? h('div', { class: 'panel' }, h('h2', null, '앞으로의 일정'),
          h('ul', { class: 'list' }, view.upcoming.map(({ date, ids }) => h('li', null,
            h('div', { class: 'row spread' }, h('strong', null, dateLabel(date)), h('span', { class: 'tag plain' }, timeLabel(minutesOf(ids)))),
            h('div', { class: 'small' }, ids.map((id, i) => [i ? ' · ' : '', h('a', { href: `#/mission/${id}` }, `미션 ${id.slice(1)}. ${byId.get(id)?.title || ''}`)]))))))
        : null,
      doneIds.length
        ? h('details', { class: 'panel' }, h('summary', null, `끝낸 미션 ${doneIds.length}개 보기`), h('ul', { class: 'list' }, doneIds.map((id) => missionItem(id, season))))
        : null,
      view.dday < 0 ? null : rescheduleBox(season));
  }

  if (activeSeason(progress)) seasonView();
  else startView();
}
