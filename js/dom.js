// 화면 조각을 만드는 작은 도우미.
import { materialOnDevice } from './env.js';

/**
 * h('button', { class: 'primary', onclick: fn }, '시작')
 * attrs의 on* 은 이벤트, 그 밖은 속성. children은 문자열·노드·배열·null.
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2), value);
      } else if (key === 'class') {
        el.className = value;
      } else if (key === 'disabled' || key === 'checked' || key === 'selected' || key === 'controls' || key === 'hidden') {
        el[key] = Boolean(value);
      } else if (key === 'value') {
        el.value = value;
      } else {
        el.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

/** el의 내용을 통째로 바꾼다. */
export function mount(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/** 음성 재생기. 파일을 열 수 없으면 그 자리에 안내를 보여 준다. */
export function audioPlayer(src) {
  if (!materialOnDevice(src)) {
    return h('p', { class: 'small muted' }, '이 녹음은 용량이 커서 휴대폰에는 넣지 않았어요. PC에서 들을 수 있어요.');
  }
  const audio = h('audio', { controls: true, preload: 'none', src });
  const box = h('div', null, audio);
  audio.addEventListener('error', () => {
    mount(box, h('p', { class: 'small', style: 'color: var(--bad);' }, '이 음성 파일을 열 수 없어요. 파일이 옮겨졌거나 이름이 바뀌었을 수 있어요.'));
  });
  return box;
}

export function notice(text, kind = '') {
  return h('div', { class: `notice ${kind}`.trim(), role: kind === 'bad' ? 'alert' : 'status' }, text);
}
