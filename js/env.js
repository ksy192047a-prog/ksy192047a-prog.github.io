// PC(로컬 서버)에서 도는지, 휴대폰(phone-boot.js 로 연 앱)에서 도는지.
import { keyOf } from './core/phone-backend.js';

export const onPhone = Boolean(globalThis.PHONE);

/** 이 자료 주소의 파일이 지금 기기에 있는지. PC에서는 늘 true. */
export function materialOnDevice(url) {
  if (!onPhone || !String(url).startsWith('/materials/')) return true;
  return globalThis.PHONE.files.has(keyOf(new URL(url, location.origin).pathname));
}
