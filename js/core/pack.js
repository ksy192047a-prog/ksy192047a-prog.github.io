// 휴대폰용 자료 잠그기·풀기. PC(만들 때)와 휴대폰(풀 때)이 같은 코드를 쓴다.
// 암호 → PBKDF2(SHA-256) → AES-256-GCM 열쇠. 잠근 덩어리 = 12바이트 iv + 암호문.

const subtle = () => globalThis.crypto.subtle;

export function randomSalt() {
  return globalThis.crypto.getRandomValues(new Uint8Array(16));
}

export async function deriveKey(passphrase, salt, iterations) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(String(passphrase).trim()), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function seal(key, bytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(iv.length + body.length);
  out.set(iv, 0);
  out.set(body, iv.length);
  return out;
}

/** 틀린 암호거나 덩어리가 망가졌으면 reject. */
export async function unseal(key, sealed) {
  const bytes = sealed instanceof Uint8Array ? sealed : new Uint8Array(sealed);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return new Uint8Array(plain);
}

const WORDS = [
  'apple', 'river', 'violet', 'cloud', 'tiger', 'lemon', 'piano', 'ocean', 'maple', 'pearl',
  'storm', 'candle', 'forest', 'orange', 'rocket', 'silver', 'garden', 'planet', 'summer', 'winter',
  'honey', 'mango', 'panda', 'rabbit', 'castle', 'island', 'meadow', 'sunset', 'breeze', 'coffee',
  'dragon', 'falcon', 'galaxy', 'harbor', 'jungle', 'koala', 'lotus', 'marble', 'nectar', 'olive',
  'anchor', 'basket', 'button', 'cactus', 'canyon', 'cherry', 'circle', 'comet', 'copper', 'cotton',
  'crystal', 'daisy', 'desert', 'dolphin', 'eagle', 'ember', 'feather', 'finger', 'flame', 'flute',
  'glacier', 'grape', 'guitar', 'hammer', 'helmet', 'jacket', 'jelly', 'kettle', 'kitten', 'ladder',
  'lantern', 'lizard', 'magnet', 'mirror', 'monkey', 'mountain', 'needle', 'noodle', 'orbit', 'otter',
  'paddle', 'parrot', 'pebble', 'pencil', 'pepper', 'pillow', 'pirate', 'pocket', 'potato', 'puzzle',
  'quartz', 'radar', 'ribbon', 'robin', 'saddle', 'salmon', 'shadow', 'shell', 'spider', 'spoon',
  'squirrel', 'statue', 'sugar', 'tablet', 'teapot', 'thunder', 'ticket', 'tomato', 'tractor', 'tunnel',
  'turtle', 'velvet', 'walnut', 'window', 'wizard', 'yogurt', 'zebra', 'bamboo', 'beacon', 'blossom',
];

/** 휴대폰에서 한 번만 치는 암호: 단어 다섯 개 + 숫자 네 자리 (약 2.5×10^14 가지라 밖에 올려도 맞혀 보기 어렵다) */
export function makePassphrase() {
  const r = globalThis.crypto.getRandomValues(new Uint32Array(6));
  const word = (n) => WORDS[n % WORDS.length];
  return `${word(r[0])}-${word(r[1])}-${word(r[2])}-${word(r[3])}-${word(r[4])}-${String(r[5] % 10000).padStart(4, '0')}`;
}
