import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto, createHash} from 'node:crypto';
import {browserUUID,browserSHA256} from '../dist/core/browser-ids.js';

test('native UUID is called with the crypto receiver',()=>{
  const provider={randomUUID(){assert.equal(this,provider);return 'native-id';}};
  assert.equal(browserUUID(provider),'native-id');
});
test('older browser path uses secure bytes with UUID v4 and variant bits',()=>{
  const provider={getRandomValues(a){assert.equal(this,provider);a.fill(255);return a;}};
  assert.equal(browserUUID(provider),'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.equal(browserUUID({getRandomValues(a){a.fill(0);return a;}}),'00000000-0000-4000-8000-000000000000');
  const ids=new Set(Array.from({length:200},()=>browserUUID({getRandomValues:webcrypto.getRandomValues.bind(webcrypto)})));
  assert.equal(ids.size,200);
  assert.throws(()=>browserUUID({}),/安全随机数/);
});
test('file digest covers the exact typed-array view and UTF-8 bytes',async()=>{
  const bytes=new Uint8Array([9,1,2,3,8]);
  assert.equal(await browserSHA256(bytes.subarray(1,4)),createHash('sha256').update(Buffer.from([1,2,3])).digest('hex'));
  assert.equal(await browserSHA256('建筑师'),createHash('sha256').update('建筑师').digest('hex'));
  await assert.rejects(()=>browserSHA256('a',{}),/HTTPS/);
});
