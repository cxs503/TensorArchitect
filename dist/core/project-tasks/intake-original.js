import {browserSHA256} from '../browser-ids.js';

export async function readIntakeOriginal(intake, documentId, extension) {
 const doc = intake?.dossier?.documents.find(row=>row.id===documentId);
 const file = intake?.files.find(row=>row.documentId===documentId);
 if (!doc || !file || !doc.originalName.toLowerCase().endsWith(extension)) throw new Error('请选择本项目资料中已保存的 '+extension+' 原件。');
 const bytes = file.bytes;
 if (!(bytes instanceof Uint8Array) || bytes.byteLength!==doc.bytes || await browserSHA256(bytes)!==doc.sha256)
  throw new Error('原件字节与本项目登记资料不一致。');
 return {doc,bytes};
}
