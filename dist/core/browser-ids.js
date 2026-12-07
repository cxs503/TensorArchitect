/** Browser identifiers use Web Crypto even on engines without randomUUID.
 * These IDs identify records/requests; they are not authentication credentials.
 * https://www.w3.org/TR/webcrypto-2/#Crypto-method-randomUUID
 */
export function browserUUID(cryptoProvider = globalThis.crypto) {
  if (typeof cryptoProvider?.randomUUID === 'function') return cryptoProvider.randomUUID();
  if (typeof cryptoProvider?.getRandomValues !== 'function') {
    throw new Error('当前浏览器未提供安全随机数。请使用 HTTPS 地址或更新浏览器后重试；已填写的内容仍保留。');
  }
  const bytes = new Uint8Array(16);
  cryptoProvider.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export async function browserSHA256(input, cryptoProvider = globalThis.crypto) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  if (!(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) throw new TypeError('摘要输入须为文字或文件字节。');
  if (typeof cryptoProvider?.subtle?.digest !== 'function') throw new Error('当前环境无法校验文件完整性。请使用 HTTPS 地址和支持 Web Crypto 的浏览器。');
  const data = bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from(new Uint8Array(await cryptoProvider.subtle.digest('SHA-256', data)), x => x.toString(16).padStart(2,'0')).join('');
}
