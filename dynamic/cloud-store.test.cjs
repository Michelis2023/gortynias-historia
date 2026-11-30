'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { cloudStore } = require('./cloud-store.cjs');

test('archive survives empty local disk and rejects stale saves', async t => {
  const folder = await mkdtemp(join(tmpdir(),'gortynia-cloud-test-'));
  const databases = [];
  t.after(async () => {
    for (const db of databases.reverse()) db.close();
    await rm(folder,{ recursive:true, force:true });
  });
  const remote = new DatabaseSync(':memory:');
  databases.push(remote);
  let puts = 0;
  let largestPipeline = 0;
  let rejectWrite = false;
  const request = async (url, options) => {
    assert.equal(url.href,'https://example.turso.io/v2/pipeline');
    assert.equal(options.headers.authorization,'Bearer test-token');
    const { requests } = JSON.parse(options.body);
    largestPipeline = Math.max(largestPipeline, requests.length);
    function value(cell) {
      if (cell.type === 'blob') return Buffer.from(cell.base64,'base64');
      return cell.type === 'integer' ? Number(cell.value) : cell.value;
    }
    function cell(input) {
      if (input instanceof Uint8Array) return { type:'blob', base64:Buffer.from(input).toString('base64') };
      return { type:typeof input === 'number' ? 'integer' : 'text', value:String(input) };
    }
    const results = requests.map(item => {
      try {
        if (item.type === 'close') return { type:'ok', response:{ type:'close' } };
        const { sql, args } = item.stmt;
        const statement = remote.prepare(sql);
        const values = args.map(value);
        let rows = [], affected_row_count = 0;
        if (sql.startsWith('SELECT')) rows = statement.all(...values).map(row => Object.values(row).map(cell));
        else {
          if (sql.startsWith('INSERT INTO archive_chunks')) {
            if (rejectWrite) throw new Error('simulated failure');
            puts++;
          }
          affected_row_count = statement.run(...values).changes;
        }
        return { type:'ok', response:{ type:'execute', result:{ rows, affected_row_count } } };
      } catch {
        return { type:'error', error:{ code:'TEST_ERROR' } };
      }
    });
    return Response.json({ baton:'test-connection', results });
  };
  const firstPath = join(folder,'first','archive.sqlite');
  const secondPath = join(folder,'second','archive.sqlite');
  const thirdPath = join(folder,'third','archive.sqlite');
  const make = path => cloudStore('libsql://example.turso.io','test-token',path,request);
  const original = make(firstPath);
  await original.restore();
  const first = new DatabaseSync(firstPath);
  databases.push(first);
  first.exec('CREATE TABLE test (content BLOB)');
  const media = randomBytes(32 * 1024 * 1024);
  first.prepare('INSERT INTO test VALUES(?)').run(media);
  await writeFile(join(folder,'first','snapshots','1796020000000.sqlite'),'snapshot');
  await original.persist(first);
  assert.ok(puts >= 128);
  assert.equal(largestPipeline, 4);
  const stale = make(secondPath);
  await stale.restore();
  const second = new DatabaseSync(secondPath);
  databases.push(second);
  assert.deepEqual(Buffer.from(second.prepare('SELECT content FROM test').get().content),media);
  await original.persist(first);
  first.prepare('UPDATE test SET content=?').run('new version');
  rejectWrite = true;
  await assert.rejects(original.persist(first), /statement failed/);
  rejectWrite = false;
  await original.persist(first);
  second.prepare('UPDATE test SET content=?').run('stale version');
  await assert.rejects(stale.persist(second), /newer archive generation/);
  const fresh = make(thirdPath);
  await fresh.restore();
  const third = new DatabaseSync(thirdPath);
  databases.push(third);
  assert.equal(third.prepare('SELECT content FROM test').get().content,'new version');
});

