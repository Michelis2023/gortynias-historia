'use strict';

const { randomBytes, createHash, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(scrypt);
const code = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');
const roles = { editor:'Συντάκτης προσχεδίων', publisher:'Συνδιαχειριστής δημοσιεύσεων' };

function team(db) {
  db.exec("CREATE TABLE IF NOT EXISTS editorial_users (username TEXT PRIMARY KEY, role TEXT NOT NULL, password TEXT, invitation TEXT, deadline INTEGER);" +
    "CREATE TABLE IF NOT EXISTS editorial_sessions (id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, username TEXT NOT NULL REFERENCES editorial_users(username) ON DELETE CASCADE);");

  function grant(username, role) {
    const invitation = code();
    db.prepare('INSERT INTO editorial_users VALUES(?,?,NULL,?,?)').run(username,role,digest(invitation),Date.now()+86400000);
    return invitation;
  }
  async function activate(invitation, password) {
    const hash = digest(invitation);
    const user = db.prepare('SELECT username FROM editorial_users WHERE invitation=? AND deadline>? AND password IS NULL').get(hash,Date.now());
    if (!user) return false;
    const salt = randomBytes(24).toString('hex');
    const key = (await derive(password,salt,64)).toString('hex');
    return db.prepare('UPDATE editorial_users SET password=?, invitation=NULL, deadline=NULL WHERE username=? AND invitation=? AND deadline>? AND password IS NULL')
      .run(salt + ':' + key,user.username,hash,Date.now()).changes === 1;
  }
  async function authenticate(username, password) {
    const record = db.prepare('SELECT password FROM editorial_users WHERE username=?').get(username)?.password;
    const [salt, verifier] = (record || ('0'.repeat(48) + ':' + '0'.repeat(128))).split(':');
    const key = await derive(password,salt,64);
    return timingSafeEqual(key,Buffer.from(verifier,'hex')) && !!record;
  }
  return {
    grant, activate, authenticate,
    list: () => db.prepare('SELECT username,role,password IS NOT NULL AS active FROM editorial_users ORDER BY username').all(),
    role: id => db.prepare('SELECT u.role FROM editorial_sessions AS s JOIN editorial_users AS u USING(username) WHERE s.id=?').get(id)?.role || 'owner',
    attach: (id,username) => db.prepare('INSERT INTO editorial_sessions VALUES(?,?)').run(id,username),
    change: (username,role) => db.prepare('UPDATE editorial_users SET role=? WHERE username=?').run(role,username).changes,
    revoke(username) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM sessions WHERE id IN (SELECT id FROM editorial_sessions WHERE username=?)').run(username);
        db.prepare('DELETE FROM editorial_users WHERE username=?').run(username);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
module.exports = { team, roles };
