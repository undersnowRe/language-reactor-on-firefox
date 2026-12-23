import {plainText, inferSource, noteMetadata} from './source.mjs';

export function audioSlots(field) {
  if(field==='<!--RL_AUDIO-->')return [{token:field,offset:0,filename:'原音を追加'}];
  const slots=[];
  for (const match of String(field).matchAll(/\[sound:([^\]]+)\]|<audio\b[^>]*>[^]*?<\/audio\s*>/gi)) {
    const filename=match[1] ?? /\b(?:src)\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(match[0])?.slice(1).find(Boolean) ?? 'HTML audio';
    slots.push({token:match[0],offset:match.index,filename});
  }
  return slots;
}

export class Apkg {
  constructor(zip, db, dbName, media, models, JSZip) {
    Object.assign(this, {zip, db, dbName, media, models, JSZip});
    this.changed = new Map();
    this.rows = [];
    const q = db.prepare('SELECT CAST(id AS TEXT) id, CAST(mid AS TEXT) mid, flds, mod FROM notes ORDER BY id');
    try {
      while(q.step()) {
        const note = q.getAsObject();
        const model = models[note.mid];
        if (!model?.flds?.length) throw new Error('ノート型のフィールドを読み取れません。互換形式で書き出してください。');
        const fields = note.flds.split('\x1f');
        if (fields.length !== model.flds.length) throw new Error('APKGのノート型とフィールド数が一致しません。');
        const names = model.flds.map(f => f.name);
        const audioFields = fields.map((f,i) => ({i, n:names[i], has:audioSlots(f).length>0})).filter(f => f.has);
        // Ambiguous fields need an explicit choice; never replace word and sentence audio together.
        const fieldIndex = audioFields.length === 1 ? audioFields[0].i :
          audioFields.filter(f => /sentence|phrase|context|例文|文音声/i.test(f.n)).length === 1 ? audioFields.find(f => /sentence|phrase|context|例文|文音声/i.test(f.n)).i : -1;
        const metadata=noteMetadata(fields,names);
        const preview = metadata.sentence || fields.find((f,i) => /sentence|phrase|text|expression|例文|表現/i.test(names[i]) && plainText(f).trim()) || fields.find(f => plainText(f).trim()) || '';
        const audioIndex=fieldIndex>=0 && audioSlots(fields[fieldIndex]).length<=1 ? 0 : -1;
        this.rows.push({...note, fields, names, ...inferSource(fields,names), ...metadata, fieldIndex, audioIndex,
          hasTemplateTts:(model.tmpls??[]).some(t=>/\{\{tts\b/.test(`${t.qfmt}\n${t.afmt}`)),
          preview:plainText(preview).replace(/\[sound:[^\]]+\]/g, '').slice(0,240), selected:false, status:'未取得'});
      }
    } finally {q.free();}
  }

  static async load(bytes, SQL, JSZip) {
    if (bytes.byteLength > 300*1024*1024) throw new Error('APKGは300MB以下に分割してください。');
    let zip;
    try { zip = await JSZip.loadAsync(bytes); } catch {throw new Error('APKGをZIPとして開けません。ファイルを確認してください。');}
    if (zip.file('collection.anki21b')) throw new Error('新形式のAPKGです。Ankiで「古いAnkiバージョンをサポート」を有効にして、メディアを含めて再エクスポートしてください。');
    const dbName = zip.file('collection.anki21') ? 'collection.anki21' : 'collection.anki2';
    if (!zip.file(dbName)) throw new Error('Ankiのコレクションがありません。.apkgを選んでください。');
    // Reject zip bombs before decompression. JSZip stores original lengths here.
    const size = Object.values(zip.files).reduce((sum, f) => sum + (f._data?.uncompressedSize ?? 0), 0);
    if (size > 800*1024*1024) throw new Error('展開後のサイズが800MBを超えます。デッキを分割してください。');
    let db;
    try {
      db = new SQL.Database(await zip.file(dbName).async('uint8array'));
      const col = db.exec('SELECT models, ver FROM col')[0]?.values?.[0];
      if (!col || Number(col[1]) !== 11) throw new Error('対応外のデータベース形式です。古いAnkiとの互換形式で書き出してください。');
      const models = JSON.parse(col[0]);
      const media = zip.file('media') ? JSON.parse(await zip.file('media').async('string')) : {};
      if (!media || typeof media !== 'object' || Array.isArray(media) || Object.entries(media).some(([k,v]) => !/^\d+$/.test(k) || typeof v !== 'string')) throw new Error('mediaの対応表を読み取れません。');
      return new Apkg(zip, db, dbName, media, models, JSZip);
    } catch(e) {db?.close(); throw e;}
  }

  async originalAudio(row, index, audioIndex=0) {
    const f = row.fields[index];
    const name = audioSlots(f)[audioIndex]?.filename;
    const entry = Object.entries(this.media).find(([,v]) => v === name)?.[0];
    return entry && this.zip.file(entry) ? this.zip.file(entry).async('blob') : null;
  }

  async replace(row, fieldIndex, wavBytes, audioIndex=0) {
    if (!this.rows.includes(row)) throw new Error('ノートがありません。');
    if (!Number.isInteger(fieldIndex) || fieldIndex < 0 || fieldIndex >= row.fields.length) throw new Error('音声フィールドを選択してください。');
    const bytes = wavBytes instanceof Uint8Array ? wavBytes : new Uint8Array(wavBytes);
    if (bytes.length < 44 || new TextDecoder().decode(bytes.subarray(0,4)) !== 'RIFF' || new TextDecoder().decode(bytes.subarray(8,12)) !== 'WAVE') throw new Error('録音データがWAV形式ではありません。');
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = [...sha].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,20);
    const filename = `lr_original_${row.id}_${hash}.wav`;
    const original = row.fields[fieldIndex];
    let updated;
    const slots=audioSlots(original), slot=slots[audioIndex];
    if(slots.length && !slot) throw new Error('置き換える音声を選んでください。');
    if(slot) updated=original.slice(0,slot.offset)+`[sound:${filename}]`+original.slice(slot.offset+slot.token.length);
    else if (!plainText(original).trim() && !/<img\b/i.test(original)) updated = `[sound:${filename}]`;
    else throw new Error('選択したフィールドに音声がありません。空の音声フィールドを選んでください。');
    this.changed.set(row.id, {row, fieldIndex, updated, filename, bytes});
    row.status = '取得済み';
  }

  async export(onProgress = () => {}) {
    if (!this.changed.size) throw new Error('取得済みの音声がありません。');
    // Clone the archive and database; an interrupted export must not corrupt the working copy.
    const out = new this.JSZip();
    for (const [name,file] of Object.entries(this.zip.files)) if (!file.dir) out.file(name, file.async('uint8array'));
    const media = {...this.media};
    const occupied = new Set(Object.keys(out.files));
    let next = Object.keys(media).reduce((max,key)=>Math.max(max,Number(key)),-1) + 1;
    const db = new (this.db.constructor)(this.db.export());
    try {
      db.run('BEGIN');
      for (const patch of this.changed.values()) {
        const {row, fieldIndex, updated, filename, bytes} = patch;
        const fields = [...row.fields]; fields[fieldIndex] = updated;
        const sortIndex = Number(this.models[row.mid].sortf ?? 0);
        const checksum = new DataView(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(plainText(fields[0],true)))).getUint32(0, false);
        const mod = Math.max(Math.floor(Date.now()/1000), Number(row.mod)+1);
        db.run('UPDATE notes SET flds=?, mod=?, usn=-1, sfld=?, csum=? WHERE id=?',
          [fields.join('\x1f'), mod, plainText(fields[sortIndex] ?? '',true), checksum, row.id]);
        while (occupied.has(String(next))) next++;
        out.file(String(next), bytes); media[String(next)] = filename; occupied.add(String(next)); next++;
      }
      db.run('COMMIT');
      out.file(this.dbName, db.export());
      out.file('media', JSON.stringify(media));
      return await out.generateAsync({type:'uint8array', compression:'DEFLATE', compressionOptions:{level:6}}, p => onProgress(p.percent));
    } finally {db.close();}
  }

  close() {this.db.close();}
}
