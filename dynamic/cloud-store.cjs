'use strict';

const { createHash } = require('node:crypto');
const { backup } = require('node:sqlite');
const { mkdir, readFile, writeFile, readdir, mkdtemp, rm } = require('node:fs/promises');
const { dirname, join } = require('node:path');
const { tmpdir } = require('node:os');

const chunkSize = 256 * 1024;
const pipelineSize = 4;
const maxSize = 128 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function encode(value) {
  if (Buffer.isBuffer(value)) return { type:'blob', base64:value.toString('base64') };
  return typeof value === 'number' ? { type:'integer', value:String(value) } : { type:'text', value };
}
function decode(value) {
  if (value.type === 'blob') return Buffer.from(value.base64, 'base64');
  if (value.type === 'integer') return Number(value.value);
  return value.value ?? null;
}

function cloudStore(uri, token, path, request = fetch) {
  const url = new URL(uri.trim().replace(/^libsql:/, 'https:'));
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Invalid Turso database URL');
  const endpoint = new URL('/v2/pipeline', url);
  const key = { authorization:'Bearer ' + token, 'content-type':'application/json' };
  const directory = join(dirname(path), 'snapshots');
  const valid = /^(\d{13}\.sqlite|archive)$/;
  let head = 0;
  let previous = new Map();

  function connect() {
    let baton = null;
    let target = endpoint;
    async function pipeline(requests) {
      let response;
      try {
        response = await request(target, {
          method:'POST', headers:key, redirect:'manual',
          body:JSON.stringify({ baton, requests }), signal:AbortSignal.timeout(12000),
        });
      } catch (error) {
        const code = error?.cause?.code || error?.code || error?.name;
        const reason = typeof code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(code) ? code : 'UNKNOWN';
        throw new Error('Turso connection failed (' + reason + '). Check TURSO_DATABASE_URL and network access.');
      }
      if (response.status >= 300 && response.status < 400) {
        throw new Error('Turso endpoint redirected (HTTP ' + response.status + '). Check TURSO_DATABASE_URL.');
      }
      if (!response.ok) throw new Error('Turso HTTP ' + response.status +
        ([401,403].includes(response.status) ? ': check TURSO_AUTH_TOKEN for this database.' : ''));
      const body = await response.json();
      baton = body.baton;
      if (body.base_url) {
        const next = new URL('/v2/pipeline', body.base_url);
        if (next.protocol !== 'https:' || next.username || next.password || next.hostname !== endpoint.hostname) {
          throw new Error('Unexpected Turso endpoint');
        }
        target = next;
      }
      return body.results;
    }

    async function batch(statements) {
      const requests = statements.map(([sql, args = []]) => ({ type:'execute', stmt:{ sql, args:args.map(encode) } }));
      const results = await pipeline(requests);
      if (results?.length !== statements.length) throw new Error('Invalid Turso pipeline response');
      return results.map(result => {
        if (result?.type !== 'ok' || result.response?.type !== 'execute') throw new Error('Turso statement failed: ' + (result?.error?.code || 'UNKNOWN'));
        const rows = result.response.result;
        return { rows:rows.rows.map(row => row.map(decode)), changes:rows.affected_row_count };
      });
    }

    const sql = async (statement, args) => statement ? (await batch([[statement, args]]))[0] : pipeline([{ type:'close' }]);
    sql.batch = batch;
    return sql;
  }

  async function transaction(begin, action) {
    const sql = connect();
    try {
      await sql(begin);
      const result = await action(sql);
      await sql('COMMIT');
      return result;
    } catch (error) {
      await sql('ROLLBACK').catch(() => {});
      throw error;
    } finally { await sql().catch(() => {}); }
  }

  async function restore() {
    await mkdir(directory, { recursive:true, mode:0o700 });
    const sql = connect();
    try {
      await sql('CREATE TABLE IF NOT EXISTS archive_head (id INTEGER PRIMARY KEY, generation INTEGER NOT NULL)');
      await sql('INSERT OR IGNORE INTO archive_head VALUES(1,0)');
      await sql('CREATE TABLE IF NOT EXISTS archive_chunks (file TEXT NOT NULL, part INTEGER NOT NULL, digest TEXT NOT NULL, payload BLOB NOT NULL, PRIMARY KEY(file,part))');
    } finally { await sql().catch(() => {}); }
    await transaction('BEGIN', async query => {
      head = (await query('SELECT generation FROM archive_head WHERE id=1')).rows[0][0];
      const manifest = (await query('SELECT file,part,digest,length(payload) FROM archive_chunks ORDER BY file,part')).rows;
      if (manifest.reduce((n,row) => n + row[3],0) > maxSize) throw new Error('Cloud archive exceeds capacity');
      const parts = new Map();
      for (let offset = 0; offset < manifest.length; offset += pipelineSize) {
        const group = manifest.slice(offset, offset + pipelineSize);
        const results = await query.batch(group.map(([file, part]) =>
          ['SELECT payload FROM archive_chunks WHERE file=? AND part=?', [file, part]]));
        for (const [index, [file, part, hash, size]] of group.entries()) {
          if (!valid.test(file) || size <= 0 || size > chunkSize) throw new Error('Malformed archive manifest');
          if (part !== (parts.get(file) || 0)) throw new Error('Non-contiguous archive parts');
          const payload = results[index].rows[0]?.[0];
          if (!Buffer.isBuffer(payload) || payload.length !== size || digest(payload) !== hash) throw new Error('Corrupt archive chunk');
          const destination = file === 'archive' ? path : join(directory, file);
          await writeFile(destination, payload, { flag:part === 0 ? 'w' : 'a', mode:0o600 });
          parts.set(file, part + 1);
          previous.set(file + ':' + part, hash);
        }
      }
      if (head && !parts.has('archive')) throw new Error('Remote archive is missing its main database');
    });
  }

  async function persist(db) {
    const scratch = await mkdtemp(join(tmpdir(), 'gortynia-cloud-'));
    try {
      const live = join(scratch,'archive.sqlite');
      await backup(db,live);
      const files = new Map([['archive', await readFile(live)]]);
      for (const name of await readdir(directory)) {
        if (/^\d{13}\.sqlite$/.test(name)) files.set(name,await readFile(join(directory,name)));
      }
      if ([...files.values()].reduce((sum,bytes) => sum + bytes.length,0) > maxSize) throw new Error('Cloud archive exceeds the configured 128 MiB limit');
      const next = new Map();
      const changed = [];
      for (const [name, bytes] of files) {
        for (let offset=0, part=0; offset<bytes.length; offset+=chunkSize, part++) {
          const payload = bytes.subarray(offset, offset+chunkSize);
          const hash = digest(payload);
          const id = name + ':' + part;
          next.set(id,hash);
          if (previous.get(id) !== hash) changed.push([name,part,hash,payload]);
        }
      }
      const removed = [...previous.keys()].filter(id => !next.has(id));
      if (!changed.length && !removed.length) return;
      await transaction('BEGIN IMMEDIATE', async sql => {
        const lock = await sql('UPDATE archive_head SET generation=generation+1 WHERE id=1 AND generation=?', [head]);
        if (lock.changes !== 1) throw new Error('A newer archive generation already exists');
        for (const id of removed) {
          const [file,part] = id.split(':');
          await sql('DELETE FROM archive_chunks WHERE file=? AND part=?',[file,Number(part)]);
        }
        for (let offset = 0; offset < changed.length; offset += pipelineSize) {
          await sql.batch(changed.slice(offset, offset + pipelineSize).map(row => [
            'INSERT INTO archive_chunks VALUES(?,?,?,?) ON CONFLICT(file,part) DO UPDATE SET digest=excluded.digest,payload=excluded.payload', row,
          ]));
        }
      });
      head++;
      previous = next;
    } finally { await rm(scratch,{ recursive:true, force:true }); }
  }

  return { restore, persist, maxSize };
}

module.exports = { cloudStore };

