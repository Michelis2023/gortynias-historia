'use strict';

const { backup, DatabaseSync } = require('node:sqlite');
const { dirname, join } = require('node:path');
const { mkdirSync, readdirSync, renameSync, rmSync, statSync } = require('node:fs');

const tables = ['posts', 'revisions', 'media', 'views', 'settings', 'submissions'];

function snapshots(db, path) {
  if (path === ':memory:') return null;
  const directory = join(dirname(path), 'snapshots');
  mkdirSync(directory, { recursive:true, mode:0o700 });
  let saving = false;

  function list() {
    return readdirSync(directory).map(name => /^(\d{13})\.sqlite$/.exec(name)?.[1]).filter(Boolean).sort().reverse();
  }

  function error(status, message) {
    throw Object.assign(new Error(message), { status });
  }

  function get(id) {
    if (!list().includes(id)) error(404, 'Το αντίγραφο δεν βρέθηκε.');
    return join(directory, id + '.sqlite');
  }

  async function create(checkCapacity) {
    if (saving) error(409, 'Δημιουργείται ήδη αντίγραφο.');
    if (list().length >= 3) error(409, 'Έχουν αποθηκευτεί τρία αντίγραφα. Διαγράψτε ένα για να συνεχίσετε.');
    saving = true;
    const id = String(Date.now());
    const temp = join(directory, id + '.partial');
    try {
      await backup(db, temp);
      const copy = new DatabaseSync(temp);
      try {
        copy.exec('PRAGMA secure_delete=ON; DELETE FROM editorial_sessions; DELETE FROM editorial_users; DELETE FROM sessions; DELETE FROM logins; VACUUM;');
        copy.exec('PRAGMA journal_mode=DELETE;');
      } finally { copy.close(); }
      checkCapacity(statSync(temp).size);
      renameSync(temp, join(directory, id + '.sqlite'));
    } finally {
      rmSync(temp, { force:true });
      saving = false;
    }
  }

  function restore(id) {
    if (saving) error(409, 'Δημιουργείται ήδη αντίγραφο.');
    db.prepare('ATTACH DATABASE ? AS snapshot').run(get(id));
    try {
      if (db.prepare('PRAGMA snapshot.quick_check').get().quick_check !== 'ok') error(422, 'Το αντίγραφο δεν πέρασε τον έλεγχο ακεραιότητας.');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const table of [...tables].reverse()) db.exec('DELETE FROM main.' + table);
        for (const table of tables) db.exec('INSERT INTO main.' + table + ' SELECT * FROM snapshot.' + table);
        db.exec('COMMIT');
      } catch (failure) {
        db.exec('ROLLBACK');
        throw failure;
      }
    } finally { db.exec('DETACH DATABASE snapshot'); }
  }

  const totalBytes = () => list().reduce((sum, id) => sum + statSync(get(id)).size, 0);
  return { list, create, restore, totalBytes, remove: id => rmSync(get(id)) };
}

module.exports = { snapshots };

