// 영어 읽기 음성 고르기.

const norm = (lang) => String(lang || '').replace('_', '-').toLowerCase();

/**
 * 쓸 수 있는 음성 중 시험 성우에 가장 가까운 것을 고른다.
 * 미국 영어 중 이름에 Natural → Google → 그 밖의 미국 영어 → 다른 영어 순. 영어가 없으면 null.
 */
export function pickDefaultVoice(voices) {
  const english = voices.filter((v) => norm(v.lang).startsWith('en'));
  if (!english.length) return null;
  const us = english.filter((v) => norm(v.lang) === 'en-us');
  return (
    us.find((v) => /natural/i.test(v.name)) ||
    us.find((v) => /google/i.test(v.name)) ||
    us[0] ||
    english.find((v) => /natural/i.test(v.name)) ||
    english[0]
  );
}

/** 긴 글을 한 번에 읽히면 중간에 끊기는 브라우저가 있어서 문장 단위로 나눈다. */
export function splitSentences(text) {
  return String(text).match(/[^.!?]+[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) || [];
}

/** PC 안에 들어 있어 인터넷 없이도 되는 영어 음성. 없으면 null. */
export function pickLocalVoice(voices) {
  return pickDefaultVoice(voices.filter((v) => v.localService));
}

/**
 * 영어 문장을 읽어 주는 것을 만든다. 읽기 엔진(synth)은 주입받는다.
 * speak(text, { voice, rate }) → { ok: true } 끝까지 읽음
 *                               → { ok: false, stopped: true } stop()으로 멈춤
 *                               → { ok: false } 읽을 음성이 없음(부른 쪽이 글로 대신 보여 준다)
 */
export function createSpeaker({ synth, makeUtterance, getVoices }) {
  let generation = 0; // stop()을 부를 때마다 올라간다. 읽던 쪽은 이 값이 바뀌면 그만둔다.
  const broken = new Set(); // 읽지 못한 음성(인터넷이 없을 때의 온라인 음성 등)

  const sayOne = (sentence, voice, rate) =>
    new Promise((resolve) => {
      const u = makeUtterance(sentence);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = rate;
      u.onend = () => resolve('end');
      u.onerror = (e) => resolve(e?.error === 'canceled' || e?.error === 'interrupted' ? 'canceled' : 'error');
      synth.speak(u);
    });

  async function speak(text, opts = {}) {
    if (!synth || !text) return { ok: false };
    const mine = generation;
    const english = (await getVoices()).filter((v) => norm(v.lang).startsWith('en'));
    const usable = () => english.filter((v) => !broken.has(v.name));
    let voice = usable().find((v) => v.name === opts.voice) || pickDefaultVoice(usable());
    if (!voice) return { ok: false };
    for (const sentence of splitSentences(text)) {
      for (;;) {
        if (mine !== generation) return { ok: false, stopped: true };
        const outcome = await sayOne(sentence, voice, opts.rate || 1);
        if (mine !== generation) return { ok: false, stopped: true };
        if (outcome !== 'error') break;
        broken.add(voice.name);
        voice = pickLocalVoice(usable());
        if (!voice) return { ok: false };
      }
    }
    return { ok: true };
  }

  function stop() {
    generation += 1;
    synth?.cancel();
  }

  return { speak, stop };
}
