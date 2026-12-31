// 템플릿 가리고 말하기: 한글만 보고 말하기(녹음) → 정답 보기 → O/△/X.
import { h, mount, notice } from '../dom.js';
import { getJson, loadProgress, updateProgress, markStepDone, noteStepProgress, activeSeason } from '../store.js';
import { rateCard, summarize, createRound, uniqueCards, needsWork } from '../core/cards.js';
import { createRecorder, releaseMic, MicError, speak, stopSpeaking, listEnglishVoices } from '../audio.js';
import { startRecorder, singleFlight } from '../core/guard.js';

const PART_LABEL = { '3-4': '3~4번 사진 묘사', '5-7': '5~7번 질문 답하기', '8-10': '8~10번 표 보고 답하기', '11': '11번 의견 말하기' };

export async function render(el, params, query) {
  const [decks, progress, englishVoices] = await Promise.all([getJson('/api/decks'), loadProgress(), listEnglishVoices()]);
  const hasVoice = englishVoices.length > 0;
  if (!decks.length) {
    mount(el, h('h1', null, '템플릿 가리고 말하기'), notice('카드 자료가 아직 없어요.'));
    return undefined;
  }

  // 미션에서 넘어온 경우: 정해진 파트·묶음을 count장 녹음하며 풀면 단계 완료.
  const quest = query.get('mission')
    ? { mission: query.get('mission'), step: query.get('step'), count: Number(query.get('count')) || 10 }
    : null;
  // 미션 단계는 중간에 나갔다 와도 이어서 할 수 있게, 녹음한 카드 수를 기록에서 읽어 온다.
  const savedStep = quest ? activeSeason(progress)?.missions?.[quest.mission]?.steps?.[quest.step] : null;

  const state = {
    part: query.get('part') && decks.some((d) => d.part === query.get('part')) ? query.get('part') : decks[0].part,
    groups: new Set((query.get('groups') || '').split(',').filter(Boolean)),
    onlyWork: false, // X·△인 카드만 보기
    cards: [], // 이번 바퀴에 나올 카드
    card: null,
    phase: 'ready', // ready → recording → revealed
    recorder: null,
    micError: null,
    noMic: false,
    blobUrl: null,
    recordedThisCard: false,
    questRecorded: savedStep?.recorded || 0,
    questDone: Boolean(savedStep?.doneAt),
  };

  const deckOf = () => decks.find((d) => d.part === state.part);
  const round = createRound(); // 한 바퀴 동안 같은 카드가 두 번 나오지 않게 한다
  const group = () => {
    const deck = deckOf();
    return uniqueCards(state.groups.size ? deck.cards.filter((c) => state.groups.has(c.group)) : deck.cards);
  };
  const groupTitle = (id) => deckOf().groups.find((g) => g.id === id)?.title || '';

  function clearBlob() {
    if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
    state.blobUrl = null;
  }

  /** 파트·묶음·체크를 바꾸거나 다시 시작할 때 새 바퀴를 연다. */
  function newRound() {
    state.cards = state.onlyWork ? needsWork(group(), progress.cards) : group();
    round.restart(state.cards);
    nextCard();
  }

  function nextCard() {
    if (state.recorder?.recording) state.recorder.stop().catch(() => {});
    clearBlob();
    stopSpeaking();
    state.card = round.next(state.cards, progress.cards, Math.random);
    state.phase = 'ready';
    state.recordedThisCard = false;
    draw();
  }

  const startRecording = singleFlight(async () => {
    if (state.phase !== 'ready') return;
    try {
      state.recorder = await startRecorder(state.recorder, createRecorder);
      state.micError = null;
    } catch (err) {
      state.recorder = null;
      state.micError = err instanceof MicError ? err.message : '마이크를 여는 중에 문제가 생겼어요.';
      draw();
      return;
    }
    state.phase = 'recording';
    draw();
  });

  const reveal = singleFlight(async () => {
    if (state.phase === 'revealed') return;
    if (state.phase === 'recording') {
      const blob = await state.recorder.stop();
      clearBlob();
      state.blobUrl = URL.createObjectURL(blob);
      state.recordedThisCard = blob.size > 0;
    }
    state.phase = 'revealed';
    draw();
  });

  async function rate(rating) {
    if (state.phase !== 'revealed') return;
    const card = state.card;
    round.rated(card.id);
    // 저장은 기다리지 않고 다음 카드로 넘어간다. 저장하지 못하면 화면 위쪽에 알림이 뜨고, 다음 저장 때 함께 적힌다.
    updateProgress((p) => { p.cards[card.id] = rateCard(p.cards[card.id], rating); }).catch(() => {});
    if (quest && state.recordedThisCard && !state.questDone) {
      state.questRecorded += 1;
      if (state.questRecorded >= quest.count) {
        state.questDone = true;
        markStepDone(quest.mission, quest.step, { recorded: state.questRecorded }).catch(() => {});
      } else {
        noteStepProgress(quest.mission, quest.step, { recorded: state.questRecorded }).catch(() => {});
      }
    }
    nextCard();
  }

  function counts() {
    const s = summarize(group(), progress.cards);
    return h('div', { class: 'counts', 'aria-label': '지금 묶음의 표시별 개수' },
      h('span', { class: 'tag done' }, `O 바로 나옴 ${s.o}`),
      h('span', { class: 'tag warn' }, `△ 더듬음 ${s.t}`),
      h('span', { class: 'tag', style: 'background: var(--bad-soft); color: var(--bad);' }, `X 안 나옴 ${s.x}`),
      h('span', { class: 'tag plain' }, `처음 ${s.unseen}`),
      h('span', { class: 'muted small' }, `전체 ${s.total}장`),
    );
  }

  function chooser() {
    const deck = deckOf();
    return h('div', { class: 'panel stack' },
      h('div', { class: 'row' },
        decks.map((d) =>
          h('button', {
            class: d.part === state.part ? 'primary' : '',
            'aria-pressed': d.part === state.part ? 'true' : 'false',
            onclick: () => {
              state.part = d.part;
              state.groups = new Set();
              newRound();
            },
          }, PART_LABEL[d.part] || d.title),
        ),
      ),
      h('div', { class: 'row' },
        h('label', { for: 'group-select' }, '묶음'),
        h('select', {
          id: 'group-select',
          onchange: (e) => {
            state.groups = e.target.value ? new Set([e.target.value]) : new Set();
            newRound();
          },
        },
          h('option', { value: '', selected: state.groups.size !== 1 }, state.groups.size > 1 ? '미션에서 정한 묶음' : '전체'),
          deck.groups.map((g) =>
            h('option', { value: g.id, selected: state.groups.size === 1 && state.groups.has(g.id) },
              g.title + (g.page ? ` (자료 ${g.page}쪽)` : '')),
          ),
        ),
      ),
      counts(),
      h('label', { class: 'choice' },
        h('input', {
          type: 'checkbox',
          checked: state.onlyWork,
          onchange: (e) => {
            state.onlyWork = e.target.checked;
            newRound();
          },
        }),
        h('span', null, `틀렸던 카드(X·△)만 보기 · ${needsWork(group(), progress.cards).length}장`)),
    );
  }

  function questBar() {
    if (!quest) return null;
    if (state.questDone) {
      return h('div', { class: 'notice good' },
        `미션 단계를 끝냈어요. 녹음하며 푼 카드 ${state.questRecorded}장. `,
        h('a', { href: `#/mission/${quest.mission}` }, '미션으로 돌아가기'),
      );
    }
    return h('div', { class: 'notice' },
      `미션 단계 진행 중: 녹음하며 푼 카드 ${state.questRecorded} / ${quest.count}장. 녹음한 카드만 세고, 중간에 나가도 이어서 할 수 있어요. `,
      h('a', { href: `#/mission/${quest.mission}` }, '미션으로 돌아가기'));
  }

  function roundDone() {
    const wrong = needsWork(group(), progress.cards).length;
    const again = (label, onlyWork, primary) => h('button', {
      class: primary ? 'primary big' : 'big',
      onclick: () => {
        state.onlyWork = onlyWork;
        newRound();
      },
    }, label);
    return h('div', { class: 'panel stack' },
      h('h2', null, `한 바퀴 끝 · ${state.cards.length}장을 모두 봤어요`),
      h('p', { class: 'muted' }, wrong ? '아직 X·△인 카드만 다시 하면 짧게 끝낼 수 있어요.' : '모두 O예요. 다른 묶음이나 파트로 넘어가 보세요.'),
      h('div', { class: 'row' },
        wrong ? again(`틀린 카드 ${wrong}장만 다시 하기`, true, true) : null,
        again('전체 다시 하기', false, false)));
  }

  function cardPanel() {
    const card = state.card;
    if (!card && state.cards.length) return roundDone();
    if (!card && state.onlyWork) return notice('이 묶음에는 X·△로 남은 카드가 없어요. 위의 체크를 풀면 모든 카드가 다시 나와요.', 'good');
    if (!card) return notice('이 묶음에는 카드가 없어요.');
    const face = h('div', { class: 'card-face', 'aria-live': 'polite' },
      h('div', { class: 'row spread' },
        h('span', { class: 'tag plain' }, groupTitle(card.group)),
        h('span', { class: 'muted small' }, `${round.done(state.cards) + 1} / ${state.cards.length}장`)),
      h('div', { class: 'card-ko' }, card.ko),
      state.phase === 'revealed' ? h('div', { class: 'card-en', lang: 'en' }, card.en) : null,
      state.phase === 'revealed' && card.note ? h('div', { class: 'card-note' }, card.note) : null,
    );

    let actions;
    if (state.phase === 'ready') {
      actions = h('div', { class: 'row' },
        state.noMic
          ? h('button', { class: 'primary big', onclick: reveal }, '정답 보기')
          : h('button', { class: 'primary big', onclick: startRecording }, '녹음하고 말하기'),
        h('span', { class: 'muted small' }, state.noMic ? '소리 내어 말한 뒤 눌러 주세요.' : '누르면 녹음이 시작돼요. 영어로 말해 보세요.'),
      );
    } else if (state.phase === 'recording') {
      actions = h('div', { class: 'row' },
        h('button', { class: 'primary big', onclick: reveal }, '다 말했어요, 정답 보기'),
        h('span', null, h('span', { class: 'rec-dot' }), '녹음 중'),
      );
    } else {
      actions = h('div', { class: 'stack' },
        state.blobUrl
          ? h('div', null, h('div', { class: 'small muted' }, '내 녹음 다시 듣기'), h('audio', { controls: true, src: state.blobUrl }))
          : null,
        h('div', { class: 'row' },
          h('button', { class: 'rate-o big', onclick: () => rate('o') }, 'O 바로 나옴'),
          h('button', { class: 'rate-t big', onclick: () => rate('t') }, '△ 더듬음'),
          h('button', { class: 'rate-x big', onclick: () => rate('x') }, 'X 안 나옴'),
        ),
        h('div', { class: 'muted small' }, '표시하면 다음 카드로 넘어가요. 한 바퀴를 다 돌 때까지 같은 카드는 다시 나오지 않아요.'),
        hasVoice
          ? h('div', null, h('button', {
            class: 'quiet',
            onclick: () => {
              stopSpeaking();
              // 빈칸 표시(~)와 괄호는 읽지 않는다.
              speak(card.en.replace(/[~()]/g, ' ').replace(/\s+/g, ' ').trim(), { voice: progress.settings?.voice, rate: progress.settings?.rate });
            },
          }, '영어로 들어 보기'))
          : null,
      );
    }

    return h('div', { class: 'stack' }, face, actions,
      h('div', { class: 'muted small' }, '키보드로도 돼요: 스페이스 = 녹음 시작 · 정답 보기, 숫자 1 · 2 · 3 = O · △ · X'));
  }

  function micNotice() {
    if (!state.micError || state.noMic) return null;
    return h('div', { class: 'notice bad', role: 'alert' },
      h('div', null, state.micError),
      h('div', { class: 'row', style: 'margin-top: 0.5rem;' },
        h('button', { onclick: startRecording }, '다시 시도'),
        h('button', {
          onclick: () => {
            state.noMic = true;
            draw();
          },
        }, '녹음 없이 연습하기'),
      ),
      quest ? h('div', { class: 'small', style: 'margin-top: 0.5rem;' }, '녹음 없이 푼 카드는 미션 진행에 세지 않아요.') : null,
    );
  }

  function draw() {
    mount(el,
      h('h1', null, '템플릿 가리고 말하기'),
      h('p', { class: 'muted' }, '한글만 보고 영어로 말해 본 뒤 정답을 확인하세요. 읽는 공부가 아니라 소리 내어 말하는 훈련이에요.'),
      questBar(),
      chooser(),
      micNotice(),
      cardPanel(),
    );
  }

  // 카드 수십 장을 마우스로만 넘기지 않게 키보드로도 넘긴다.
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (tag === 'BUTTON' || tag === 'A' || tag === 'AUDIO' || tag === 'SUMMARY') return; // 그 버튼이 알아서 눌린다
      if (state.phase === 'revealed' || !state.card) return;
      e.preventDefault();
      if (state.phase === 'ready' && !state.noMic) startRecording();
      else reveal();
    } else if (state.phase === 'revealed' && ['1', '2', '3'].includes(e.key)) {
      e.preventDefault();
      rate({ 1: 'o', 2: 't', 3: 'x' }[e.key]);
    }
  }
  document.addEventListener('keydown', onKey);

  newRound();

  return () => {
    document.removeEventListener('keydown', onKey);
    stopSpeaking();
    clearBlob();
    if (state.recorder?.recording) state.recorder.stop();
    releaseMic();
  };
}
