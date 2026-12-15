'use strict';

const { createServer } = require('node:http');
const { gzipSync } = require('node:zlib');
const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { mkdtempSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { backup } = require('node:sqlite');
const { tmpdir } = require('node:os');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { openStore } = require('./store.cjs');
const { team, roles } = require('./team.cjs');
const { solidGraphic } = require('./graphics.cjs');
const { cloudStore } = require('./cloud-store.cjs');
const { snapshots } = require('./snapshots.cjs');
const { sections, defaults, kinds } = require('./catalog.cjs');
const p = require('./pages.cjs');

const secret = process.env.ADMIN_PASSWORD || '';
const secure = !!process.env.RENDER;
if (secure && (secret.length < 24 || (!process.env.DATA_FILE && !process.env.TURSO_DATABASE_URL))) throw new Error('Set ADMIN_PASSWORD and durable storage');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || (secure ? '0.0.0.0' : '127.0.0.1');
const publicUrl = new URL(process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://localhost:' + port);
if (secure && publicUrl.protocol !== 'https:') throw new Error('Render requires a public HTTPS origin');
const origin = publicUrl.origin;
const cloudEnabled = !!process.env.TURSO_DATABASE_URL || !!process.env.TURSO_AUTH_TOKEN;
if (cloudEnabled && (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN)) throw new Error('Set both Turso credentials');
if (process.env.REQUIRE_DURABLE_CLOUD === '1' && !cloudEnabled) throw new Error('Turso is required for durable free hosting');
const dataFile = cloudEnabled ? join(mkdtempSync(join(tmpdir(),'gortynia-live-')), 'archive.sqlite') :
  process.env.DATA_FILE || join(__dirname,'data','gortynia.sqlite');
const cloud = cloudEnabled ? cloudStore(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN, dataFile) : null;
let store, db, copies, collaborators;
let mutation = Promise.resolve();
let trafficDirty = false;
let cloudFailed = false;
const pendingResponses = new WeakMap();
function loadSections() {
  for (const [key, value] of Object.entries(defaults)) sections[key] = value;
  for (const key of Object.keys(sections)) if (!Object.hasOwn(defaults, key)) delete sections[key];
  for (const row of db.prepare("SELECT key,value FROM settings WHERE key LIKE 'category:%'").all()) sections[row.key.slice(9)] = row.value;
}
const archiveHtml = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const archiveSections = [...archiveHtml.matchAll(/<section id="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)];
const archiveIds = new Set(archiveSections.map(match => match[1]));
const legacy = new Map(archiveSections.map(([, slug, body]) => {
  const html = body.replace(/<(\/?)([a-zA-Z0-9]+)(\s[^<>]*)?>/g, (tag, close, name, attributes = '') => {
    if (name === 'a') {
      if (close) return '</a>';
      const destination = attributes.match(/\bhref="#([a-z0-9]+)"/)?.[1];
      return archiveIds.has(destination) ? '<a href="/posts/' + destination + '">' : '<a>';
    }
    if (!/^(?:div|nav|p|ul|ol|li|span|h[2-6]|cite|table|thead|tbody|tfoot|tr|th|td|aside|strong|em|article|blockquote|br)$/.test(name)) return '';
    const colspan = name === 'td' && attributes.match(/\bcolspan="(\d{1,2})"/)?.[1];
    return '<' + close + name + (colspan ? ' colspan="' + colspan + '"' : '') + '>';
  });
  return [slug, html];
}));
const regionIntro = archiveHtml.match(/<p class="hero-desc">([^<]+)<\/p>/)?.[1];
if (regionIntro) legacy.set('historia', '<p>' + regionIntro + '</p>' + legacy.get('historia'));

function archiveText(post) {
  if (post.slug === 'simera' && post.imported && !post.legacy) {
    return '<details><summary>Αρχειακή καταγραφή της περιοχής</summary>' +
      '<p>Παρακάτω διατηρούνται οι παλαιότερες εκτιμήσεις ως αρχειακό υλικό. Τα διασταυρωμένα στοιχεία για τον δήμο παρατίθενται στο κύριο κείμενο.</p>' +
      legacy.get('simera') + '</details>';
  }
  return legacy.get(post.legacy);
}

const socialImages = new Map();
const uploadLimits = { other:16 * 1024 * 1024, video:32 * 1024 * 1024 };
const uploadAliases = { 'audio/x-wav':'audio/wav', 'audio/vnd.wave':'audio/wav', 'audio/mp3':'audio/mpeg' };
const legacyTeasers = new Map([...legacy].map(([slug, content]) => {
  const paragraphs = [...content.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(match =>
    match[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
  return [slug, excerpt(paragraphs.find(text => text.length >= 100) || '')];
}));
const cookie = secure ? '__Host-gortynia' : 'gortynia';
const token = () => randomBytes(16).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');
const visible = post => post?.status === 'published' && Date.parse(post.publishAt) <= Date.now();
const same = (first, second) => timingSafeEqual(Buffer.from(hash(first)), Buffer.from(hash(second)));
const setting = key => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value || '';
const defaultFeatured = [
  'to-tsampi-tis-argyrainas',
  'theodoros-kolokotronis-limpovisi',
  'tripoli-pyrgos-o-dromos-poy-kleinei-kai-i-orimansi-poy-den-orimazei-pote',
];
function featuredSlugs() {
  const saved = setting('featured');
  return saved ? saved.split(',') : defaultFeatured;
}
const form = (action, fields, label) => '<form class="form" method="post" action="' + action + '">' + fields + '<button>' + label + '</button></form>';

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const contentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://upload.wikimedia.org https://thumb.wikimedia.org https://i.ytimg.com https://www.searchculture.gr/aggregator/thumbnails/edm-record/; frame-src https://www.youtube-nocookie.com https://www.openstreetmap.org; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function send(res, status, type, body, extra = {}) {
  const pending = pendingResponses.get(res);
  if (pending) {
    pending.response = [status,type,body,extra];
    return;
  }
  res.writeHead(status, {
    'Content-Type': type,
    ...(status !== 304 ? { 'Content-Length': Buffer.byteLength(body) } : {}),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': contentSecurityPolicy,
    'Cache-Control': 'no-store',
    ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    ...extra,
  });
  res.end(body);
}

function html(res, body, meta = {}, status = 200) {
  const headers = meta.newsletterForm ? {
    'Content-Security-Policy': contentSecurityPolicy + ' https://api.follow.it https://follow.it',
  } : {};
  const markup = p.layout(body, { origin, ...meta });
  const req = res.req;
  if (status === 200 && !meta.privatePage && req.method === 'GET' &&
      req.headers['sec-gpc'] !== '1' && req.headers.dnt !== '1' && !session(req)) {
    const slug = meta.path?.startsWith('/posts/') ? meta.path.slice('/posts/'.length) : '';
    db.prepare("INSERT INTO site_views VALUES(date('now'),1) ON CONFLICT(day) DO UPDATE SET total=total+1").run();
    if (slug) db.prepare("INSERT INTO views VALUES(?,date('now'),1) ON CONFLICT(slug,day) DO UPDATE SET total=total+1").run(slug);
    trafficDirty = true;
  }
  if (!meta.privatePage && Buffer.byteLength(markup) >= 2048) {
    headers.Vary = 'Accept-Encoding';
    const gzip = req.headers['accept-encoding']?.split(',').some(value => {
      const [encoding, quality] = value.trim().split(';');
      return encoding.toLowerCase() === 'gzip' && (!quality || Number(quality.trim().replace(/^q=/i,'')) > 0);
    });
    if (gzip) return send(res, status, 'text/html; charset=utf-8', gzipSync(markup, { level:4 }), {
      ...headers, 'Content-Encoding':'gzip',
    });
  }
  send(res, status, 'text/html; charset=utf-8', markup, headers);
}

function redirect(res, path, headers = {}) {
  send(res, 303, 'text/plain', '', { Location: path, ...headers });
}

function cookieValue(value, seconds) {
  return cookie + '=' + value + '; Max-Age=' + seconds + '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
}

function sessionKey(value) {
  return value.startsWith('v2.') ? createHmac('sha256', secret).update(value).digest('hex') : hash(value);
}

function session(req) {
  const value = (req.headers.cookie || '').split(/;\s*/).find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
  return value && db.prepare('SELECT id FROM sessions WHERE id=? AND expires>?').get(sessionKey(value), Date.now())?.id;
}

async function read(req, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) {
      req.resume();
      fail(413, 'Το περιεχόμενο υπερβαίνει το όριο μεγέθους.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fields(req) {
  if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) fail(415, 'Μη αποδεκτή μορφή φόρμας.');
  return new URLSearchParams((await read(req, 1250000)).toString());
}

function str(data, key, limit) {
  return (data.get(key) || '').trim().slice(0, limit);
}

function mediaRow(id) {
  return db.prepare('SELECT id,type FROM media WHERE id=?').get(id);
}

function excerpt(value) {
  return value.length > 240 ? value.slice(0, 239).replace(/\s+\S*$/, '') + '…' : value;
}

function withTeaser(post) {
  return {
    ...post, teaser:post.summary ? '' : legacyTeasers.get(post.legacy) || excerpt((post.body || '')
      .replace(/\[\[(?:media|youtube):[\w-]+\]\]/g, ' ')
      .replace(/\[([^\]\n]+)\]\(\S+?\)/g, '$1')
      .replace(/\[[1-9]\d*\]|(?:^|\n)(?:## |> |- )|\*\*|_/g, '')
      .replace(/\s+/g, ' ').trim()),
  };
}

function youtubeId(value) {
  const valid = /^[\w-]{11}$/;
  if (valid.test(value)) return value;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    let id;
    if (['youtu.be','www.youtu.be'].includes(url.hostname)) id = url.pathname.slice(1);
    if (['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(url.hostname)) {
      id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)\/?$/)?.[1];
    }
    return valid.test(id || '') ? id : '';
  } catch { return ''; }
}

function validate(data, old) {
  const title = str(data, 'title', 160);
  const slug = str(data, 'slug', 81);
  const category = str(data, 'category', 40);
  const kind = str(data, 'kind', 40);
  const status = str(data, 'status', 30);
  const date = str(data, 'publishAt', 50);
  const hasZone = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(date);
  if (!title || !/^[a-z0-9-]{1,80}$/.test(slug) || !Object.hasOwn(sections, category) || !Object.hasOwn(kinds, kind) ||
      !['draft', 'published'].includes(status) || (date && (!hasZone || !Number.isFinite(Date.parse(date))))) fail(400, 'Ελέγξτε τον τίτλο, το αναγνωριστικό, την ενότητα και την ημερομηνία.');
  const youtubeInput = str(data, 'youtube', 500);
  const youtube = youtubeId(youtubeInput);
  const cover = str(data, 'cover', 40);
  const coverAlt = str(data, 'coverAlt', 250);
  if (youtubeInput && !youtube) fail(400, 'Εισαγάγετε σύνδεσμο βίντεο YouTube ή κωδικό 11 χαρακτήρων.');
  if (cover && (!mediaRow(cover)?.type.startsWith('image/') || !coverAlt)) fail(400, 'Επιλέξτε έγκυρη εικόνα εξωφύλλου και συμπληρώστε περιγραφή.');
  const sources = str(data, 'sources', 8000).split(/\r?\n/).map(value => value.trim()).filter(Boolean).map(value => {
    const { url, label } = p.sourceReference(value);
    if (!url) fail(400, 'Κάποιος σύνδεσμος πηγής δεν είναι έγκυρος.');
    return label ? url + ' | ' + label : url;
  });
  const files = str(data, 'media', 12000).split(/\r?\n/).filter(Boolean).map(line => {
    const match = line.trim().match(/^([a-f0-9]{32})\s+(.{1,240})$/);
    const row = match && mediaRow(match[1]);
    if (!row) fail(400, 'Στα αρχεία συλλογής χρειάζεται έγκυρο αναγνωριστικό και περιγραφή.');
    return { ...row, label: match[2] };
  });
  const body = str(data, 'body', 90000).replace(/^\[\[(media|youtube):([^\r\n]+)\]\]$/gm, (_, type, value) => {
    if (type === 'media') {
      if (!files.some(file => file.id === value)) fail(400, 'Το αρχείο μέσα στο κείμενο πρέπει να υπάρχει και στη συλλογή αρχείων.');
      return '[[media:' + value + ']]';
    }
    const id = youtubeId(value.trim());
    if (!id) fail(400, 'Ελέγξτε τον σύνδεσμο YouTube μέσα στο κείμενο.');
    return '[[youtube:' + id + ']]';
  });
  return {
    slug, title, category, kind, status, publishAt: date ? new Date(date).toISOString() : new Date().toISOString(),
    subtitle: str(data, 'subtitle', 180), summary: str(data, 'summary', 320), body, sources,
    tags: [...new Set(str(data, 'tags', 1000).split(',').map(value => value.trim()).filter(Boolean))].slice(0, 24),
    youtube, cover, coverAlt, media: files, legacy: data.has('legacy') ? old?.legacy : undefined, source: old?.source, imported: old?.imported,
    author: data.has('author') ? str(data, 'author', 160) : old?.author, gallery: old?.gallery,
  };
}

function normalize(value) {
  return String(value).toLocaleLowerCase('el').normalize('NFD').replace(/\p{M}/gu, '').replace(/ς/g, 'σ');
}

function find(posts, query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return posts.map(post => {
    const title = normalize([post.title, post.subtitle, post.author, sections[post.category], ...(post.tags || [])].join(' '));
    const text = normalize([post.summary, post.body, (legacy.get(post.legacy) || '').replace(/<[^>]+>/g, ' ')].join(' '));
    const score = words.every(word => title.includes(word) || text.includes(word))
      ? words.reduce((sum, word) => sum + (title.includes(word) ? 4 : 1), 0) : 0;
    return { post, score };
  }).filter(row => row.score > 0).sort((a,b) => b.score - a.score).map(row => row.post);
}

function identify(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([255,216,255]))) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (buffer.toString('ascii',0,4) === 'RIFF' && buffer.toString('ascii',8,12) === 'WEBP') return 'image/webp';
  if (buffer.toString('ascii',0,4) === 'RIFF' && buffer.toString('ascii',8,12) === 'WAVE') return 'audio/wav';
  if (buffer.toString('ascii',0,3) === 'ID3' || (buffer[0] === 255 && (buffer[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (buffer.toString('ascii',0,5) === '%PDF-') return 'application/pdf';
  if (buffer.toString('ascii',4,8) === 'ftyp') return 'video/mp4';
  return '';
}

function rate(req, type, limit) {
  const forwarded = secure && req.headers['x-forwarded-for']?.split(',').at(-1).trim();
  const address = forwarded || req.socket.remoteAddress || '';
  const id = hash(secret + '|' + type + '|' + address);
  const now = Date.now();
  db.prepare('DELETE FROM logins WHERE reset <= ?').run(now);
  const row = db.prepare('SELECT attempts FROM logins WHERE address=?').get(id);
  if (row?.attempts >= limit) fail(429, 'Δοκιμάστε ξανά αργότερα.');
  db.prepare('INSERT INTO logins VALUES(?,1,?) ON CONFLICT(address) DO UPDATE SET attempts=attempts+1').run(id, now + 900000);
}

async function readUpload(req) {
  const declared = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const reported = Object.hasOwn(uploadAliases, declared) ? uploadAliases[declared] : declared;
  const mayBeVideo = !reported || reported === 'application/octet-stream' || reported === 'video/mp4';
  const bytes = await read(req, mayBeVideo ? uploadLimits.video : uploadLimits.other);
  const type = identify(bytes);
  if (!type || (reported && reported !== 'application/octet-stream' && type !== reported)) fail(415, 'Μη αποδεκτός τύπος αρχείου.');
  if (type !== 'video/mp4' && bytes.length > uploadLimits.other) fail(413, 'Το αρχείο υπερβαίνει το όριο μεγέθους.');
  return { bytes, type };
}

async function admin(req, res, path, method, upload) {
  const sessionId = session(req);
  const meta = { privatePage: true, heading: 'Διαχείριση' };
  if (path === '/admin/activate' && method === 'GET') {
    return html(res, '<div class="wrap page"><h1>Ενεργοποίηση συνεργάτη</h1>' +
      form('/admin/activate', p.field('Κωδικός πρόσκλησης', 'invitation', '', 'text', 'required autocomplete="off" maxlength="64"') +
        p.field('Νέος προσωπικός κωδικός, τουλάχιστον 16 χαρακτήρες', 'password', '', 'password', 'required minlength="16" maxlength="300" autocomplete="new-password"'), 'Ενεργοποίηση') + '</div>', meta);
  }
  if (path === '/admin/activate' && method === 'POST') {
    rate(req, 'activation', 12);
    const data = await fields(req);
    const password = str(data, 'password', 300);
    if (password.length < 16 || !await collaborators.activate(str(data, 'invitation', 65), password)) fail(400, 'Ελέγξτε την πρόσκληση και τον νέο κωδικό πρόσβασης.');
    return redirect(res, '/admin');
  }
  if (path === '/admin/login' && method === 'POST') {
    rate(req, 'login', 16);
    const data = await fields(req);
    const username = str(data, 'username', 33).toLowerCase();
    const password = str(data, 'password', 300);
    const authenticated = username ? await collaborators.authenticate(username,password) : secret.length >= 24 && same(password,secret);
    if (!authenticated) fail(401, 'Τα στοιχεία σύνδεσης δεν έγιναν δεκτά.');
    if (sessionId) db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId);
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    const lifetime = data.get('remember') === 'yes' ? 90 * 24 * 3600 : 6 * 3600;
    const key = 'v2.' + randomBytes(32).toString('hex');
    const id = sessionKey(key);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO sessions VALUES(?,?)').run(id, Date.now() + lifetime * 1000);
      if (username) collaborators.attach(id,username);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return redirect(res, '/admin', { 'Set-Cookie': cookieValue(key, lifetime) });
  }
  if (!sessionId) {
    if (path !== '/admin' || method !== 'GET') fail(401, 'Απαιτείται σύνδεση διαχειριστή.');
    return html(res, '<div class="wrap page"><h1>Σύνδεση διαχειριστή</h1>' +
      form('/admin/login', p.field('Όνομα χρήστη συνεργάτη (ο ιδιοκτήτης το αφήνει κενό)', 'username', '', 'text', 'autocomplete="username" maxlength="32"') + p.field('Κωδικός πρόσβασης', 'password', '', 'password', 'required autocomplete="current-password"') +
        '<label><input type="checkbox" name="remember" value="yes"> Να παραμείνω συνδεδεμένος σε αυτή τη συσκευή για 90 ημέρες</label>', 'Σύνδεση') + '<p><a href="/admin/activate">Ενεργοποίηση πρόσκλησης συνεργάτη</a></p></div>', meta);
  }
  const role = collaborators.role(sessionId);
  const owner = role === 'owner';
  const draftsOnly = role === 'editor';
  const editorialPaths = new Set(['/admin','/admin/edit','/admin/media','/admin/upload','/admin/preview','/admin/save','/admin/restore','/admin/trash','/admin/untrash','/admin/logout']);
  if (!owner && !editorialPaths.has(path)) fail(403, 'Η ενέργεια απαιτεί λογαριασμό ιδιοκτήτη.');
  if (path === '/admin/team' && method === 'GET') {
    const roleOptions = '<label>Δικαιώματα<select name="role"><option value="editor">Συντάκτης προσχεδίων</option><option value="publisher">Συνδιαχειριστής δημοσιεύσεων</option></select></label>';
    return html(res, '<div class="wrap page"><h1>Συνεργάτες</h1><p><a href="/admin">Επιστροφή στη διαχείριση</a></p>' +
      '<p>Ο συντάκτης ετοιμάζει προσχέδια. Ο συνδιαχειριστής μπορεί επίσης να δημοσιεύει και να προγραμματίζει άρθρα.</p>' +
      form('/admin/team/invite', p.field('Όνομα χρήστη, με λατινικούς χαρακτήρες', 'username', '', 'text', 'required pattern="[a-zA-Z0-9\\-]{3,32}"') +
        roleOptions, 'Δημιουργία πρόσκλησης') + '<h2>Λογαριασμοί</h2>' +
      collaborators.list().map(member => {
        const hidden = '<input type="hidden" name="username" value="' + p.escape(member.username) + '">';
        return '<article class="card"><h3>' + p.escape(member.username) + '</h3><p>' + roles[member.role] + ' · ' +
          (member.active ? 'Ενεργός' : 'Εκκρεμεί ενεργοποίηση') + '</p>' +
          form('/admin/team/role', hidden + roleOptions.replace('value="' + member.role + '"','value="' + member.role + '" selected'), 'Αλλαγή δικαιωμάτων') +
          form('/admin/team/revoke', hidden + '<label><input type="checkbox" name="confirm" value="yes" required> Επιβεβαιώνω την ανάκληση πρόσβασης</label>', 'Ανάκληση πρόσβασης') + '</article>';
      }).join('') + '</div>', meta);
  }
  if (path === '/admin' && method === 'GET') {
    const quick = '<div class="toolbar"><a class="button" href="/admin/edit">Νέα καταχώριση</a>' +
      '<a class="button" href="/admin/edit?category=articles">Νέο άρθρο</a>' +
      '<a class="button" href="/admin/edit?category=essays">Νέο δοκίμιο</a>' +
      '<a class="button" href="/admin/edit?category=history">Ιστορικό άρθρο</a><a class="button" href="/admin/edit?category=literature">Διήγημα</a>' +
      '<a class="button" href="/admin/edit?category=memories">Ιστορία ή μαρτυρία</a><a class="button" href="/admin/media">Βιβλιοθήκη αρχείων</a></div>';
    const params = new URL(req.url, origin).searchParams;
    const query = str(params, 'q', 150);
    const filter = str(params, 'status', 20);
    const category = str(params, 'category', 40);
    const withoutPreview = params.get('preview') === 'missing';
    const posts = store.list();
    const statuses = { draft:'Προσχέδιο', published:'Δημοσιευμένο', scheduled:'Προγραμματισμένο' };
    const active = posts.filter(post => post.status !== 'trashed' && (!draftsOnly || post.status === 'draft'));
    const rows = active.map(post => ({
      post, status:post.status === 'published' && !visible(post) ? 'scheduled' : post.status,
      hasPreview:p.hasPreviewMedia(post),
    }))
      .filter(({ post, status, hasPreview }) => (!Object.hasOwn(statuses, filter) || status === filter) &&
        (!Object.hasOwn(sections, category) || post.category === category) && (!withoutPreview || !hasPreview) &&
        normalize([post.title, post.author, sections[post.category]].join(' ')).includes(normalize(query)))
      .sort((a,b) => a.post.title.localeCompare(b.post.title, 'el'));
    const trash = posts.filter(post => post.status === 'trashed');
    const library = '<section><h2>Καταχωρίσεις</h2><form class="admin-filter" method="get" action="/admin">' +
      p.field('Τίτλος ή συγγραφέας', 'q', query, 'search') + p.sectionFilter(category) +
      '<label>Κατάσταση<select name="status"><option value="">Όλες</option>' +
      Object.entries(statuses).filter(([key]) => !draftsOnly || key === 'draft').map(([key,label]) =>
        '<option value="' + key + '"' + (filter === key ? ' selected' : '') + '>' + label + '</option>').join('') +
      '</select></label><label>Εικόνα ή βίντεο<select name="preview"><option value="">Όλες οι καταχωρίσεις</option>' +
      '<option value="missing"' + (withoutPreview ? ' selected' : '') + '>Χωρίς προεπισκόπηση</option></select></label>' +
      '<button>Εφαρμογή φίλτρων</button></form>' +
      (query || filter || category || withoutPreview ? '<p><a href="/admin">Καθαρισμός φίλτρων</a></p>' : '') +
      (rows.length ? '<p>' + rows.length + ' ' + (rows.length === 1 ? 'καταχώριση' : 'καταχωρίσεις') + '</p><ul class="admin-posts">' +
        rows.map(({post,status,hasPreview}) =>
          '<li><div><a href="/admin/edit?slug=' + post.slug + '">' + p.escape(post.title) + '</a><small>' +
          p.escape(sections[post.category]) + (hasPreview ? '' : ' · Χωρίς προεπισκόπηση') + '</small></div>' +
          '<div class="admin-row-actions"><span class="admin-status">' + statuses[status] + '</span>' +
          (status === 'published' ? '<a href="/posts/' + post.slug + '">Προβολή στο site</a>' : '') + '</div></li>').join('') +
        '</ul>' : '<p>Δεν βρέθηκαν καταχωρίσεις.</p>') + '</section>' +
      (draftsOnly ? '' : '<section><h2>Κάδος</h2><details' + (params.has('trash') ? ' open' : '') + '><summary>Κείμενα στον κάδο (' + trash.length + ')</summary>' +
        '<ul class="admin-posts">' + trash.map(post => '<li><span>' + p.escape(post.title) + '</span>' +
          form('/admin/untrash', '<input type="hidden" name="slug" value="' + post.slug + '"><input type="hidden" name="version" value="' + post.version + '">', 'Επαναφορά σε προσχέδιο') +
          '</li>').join('') + '</ul></details></section>');
    if (!owner) return html(res, '<div class="wrap page"><h1>Διαχείριση δημοσιεύσεων</h1><p>' + roles[role] + '</p>' + quick +
      library + form('/admin/logout','', 'Αποσύνδεση') + '</div>', meta);
    const featuredOptions = { '':'Χωρίς επιλογή', ...Object.fromEntries(posts.filter(visible)
      .sort((a,b) => a.title.localeCompare(b.title, 'el')).map(post => [post.slug, post.title])) };
    const featuredFields = featuredSlugs().map((slug, index) =>
      p.select('Επιλεγμένη δημοσίευση ' + (index + 1), 'featured' + index, featuredOptions, slug)).join('');
    const submissions = db.prepare('SELECT * FROM submissions').all();
    return html(res, '<div class="wrap page"><h1>Διαχείριση αρχείου</h1>' + quick + '<div class="toolbar"><a class="button" href="/admin/team">Συνεργάτες</a>' +
      '<a class="button" href="/admin/traffic">Επισκεψιμότητα</a>' +
      '<a class="button" href="/admin/backup">Λήψη αντιγράφου βάσης</a>' +
      (copies ? '<a class="button" href="/admin/snapshots">Αποθηκευμένα αντίγραφα</a>' : '') +
      form('/admin/logout', '', 'Αποσύνδεση') + '</div>' + library +
      '<h2>Αρχική σελίδα</h2>' + form('/admin/settings', p.area('Εισαγωγή', 'intro', setting('intro'), 'maxlength="1200"') + p.field('Εναλλακτικός σύνδεσμος εγγραφής στο δελτίο', 'newsletter', setting('newsletter'), 'url') + featuredFields, 'Αποθήκευση αρχικής') +
      '<h2>Κατηγορίες</h2><details><summary>Προσθήκη ή μετονομασία κατηγορίας</summary>' +
      '<ul>' + Object.entries(sections).map(([key,label]) => '<li>' + p.escape(label) + ' · <code>' + key + '</code></li>').join('') + '</ul>' +
      form('/admin/category', p.field('Αναγνωριστικό κατηγορίας', 'key', '', 'text', 'required pattern="[a-z0-9\\-]{1,40}"') +
        p.field('Όνομα κατηγορίας', 'label', '', 'text', 'required maxlength="100"'), 'Αποθήκευση κατηγορίας') + '</details>' +
      '<h2>Υποβολές αναγνωστών</h2>' + (submissions.length ? submissions.map(row => {
        const item = JSON.parse(row.data);
        return '<article class="card"><h3>' + p.escape(item.title) + '</h3><p class="pre">' + p.escape(item.body) + '</p>' +
          form('/admin/submission', '<input type="hidden" name="id" value="' + row.id + '"><button name="discard" value="1">Απόρριψη</button>', 'Μεταφορά σε προσχέδιο') + '</article>';
      }).join('') : '<p>Δεν υπάρχουν υποβολές προς έλεγχο.</p>') + '</div>', meta);
  }
  if (path === '/admin/traffic' && method === 'GET') {
    const days = db.prepare("SELECT day,total FROM site_views WHERE day >= date('now','-29 days') ORDER BY day DESC").all();
    const total = days.reduce((sum, day) => sum + day.total, 0);
    const top = db.prepare("SELECT slug,SUM(total) AS total FROM views WHERE day >= date('now','-29 days') GROUP BY slug ORDER BY total DESC,slug")
      .all().filter(row => visible(store.get(row.slug))).slice(0,10);
    const number = new Intl.NumberFormat('el-GR');
    const date = new Intl.DateTimeFormat('el-GR', { timeZone:'UTC', dateStyle:'medium' });
    return html(res, '<div class="wrap page admin-traffic"><p><a href="/admin">Διαχείριση</a></p>' +
      '<h1>Επισκεψιμότητα</h1><h2>Προβολές τελευταίων 30 ημερών</h2>' +
      '<p><strong id="traffic-total">' + number.format(total) + '</strong> προβολές σελίδων στον ιστότοπο</p>' +
      '<p>Οι συνολικές προβολές καταγράφονται από την ενεργοποίηση του πίνακα. Κάθε άνοιγμα σελίδας μετρά ως προβολή. Οι μετρήσεις ομαδοποιούνται ανά ημέρα UTC.</p>' +
      (days.length ? '<details><summary>Ανάλυση ανά ημέρα</summary><table><thead><tr><th scope="col">Ημερομηνία</th><th scope="col">Προβολές</th></tr></thead><tbody>' +
        days.map(day => '<tr><th scope="row"><time datetime="' + day.day + '">' + date.format(new Date(day.day)) + '</time></th><td>' +
          number.format(day.total) + '</td></tr>').join('') + '</tbody></table></details>' : '<p>Δεν έχουν καταγραφεί ακόμη προβολές.</p>') +
      '<h2>Δημοφιλέστερες δημοσιεύσεις</h2>' + (top.length ? '<ol>' + top.map(row =>
        '<li><a href="/posts/' + row.slug + '">' + p.escape(store.get(row.slug).title) + '</a> · ' + number.format(row.total) +
        ' προβολές</li>').join('') + '</ol>' : '<p>Δεν έχουν καταγραφεί προβολές δημοσιεύσεων.</p>') + '</div>', meta);
  }
  if (path === '/admin/edit' && method === 'GET') {
    const params = new URL(req.url, origin).searchParams;
    const slug = params.get('slug');
    const category = params.get('category');
    const suggestedKinds = new Map([['memories', 'testimony'], ['literature', 'literature'], ['articles', 'article'], ['essays', 'essay']]);
    const post = slug ? store.get(slug) : { category, kind: suggestedKinds.get(category) ?? 'research', status:'draft' };
    if (!post || post.status === 'trashed') fail(404, 'Η καταχώριση δεν βρέθηκε. Ελέγξτε τον κάδο.');
    if (draftsOnly && post.status !== 'draft') fail(403, 'Ο συντάκτης επεξεργάζεται μόνο προσχέδια.');
    return html(res, p.edit(post, slug && !draftsOnly ? store.revisions(slug) : [], draftsOnly, uploadLimits, params.has('saved')), meta);
  }
  if (copies && path === '/admin/snapshots' && method === 'GET') {
    return html(res, '<div class="wrap page"><h1>Αποθηκευμένα αντίγραφα</h1><p>Έως τρία αντίγραφα στον μόνιμο τόμο.</p>' +
      form('/admin/snapshot-create', '', 'Δημιουργία αντιγράφου') + '<ul>' + copies.list().map(id =>
        '<li><a href="/admin/snapshot?id=' + id + '">Αντίγραφο ' +
        new Intl.DateTimeFormat('el-GR', { dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Athens' }).format(Number(id)) +
        '</a></li>').join('') + '</ul><p><a href="/admin">Διαχείριση</a></p></div>', meta);
  }
  if (copies && path === '/admin/snapshot' && method === 'GET') {
    const id = new URL(req.url, origin).searchParams.get('id');
    if (!copies.list().includes(id)) fail(404, 'Το αντίγραφο δεν βρέθηκε.');
    const hidden = '<input type="hidden" name="id" value="' + id + '">';
    return html(res, '<div class="wrap page"><h1>Διαχείριση αντιγράφου</h1>' +
      '<p>Η επαναφορά αντικαθιστά το περιεχόμενο, τα αρχεία, τις υποβολές και τις ρυθμίσεις. Πριν συνεχίσετε, κατεβάστε αντίγραφο της τρέχουσας βάσης.</p>' +
      '<p><a href="/admin/backup">Λήψη τρέχουσας βάσης</a></p>' +
      form('/admin/snapshot-restore', hidden + '<label><input type="checkbox" name="confirm" value="yes" required> Επιβεβαιώνω την αντικατάσταση της τρέχουσας βάσης.</label>', 'Επαναφορά αντιγράφου') +
      form('/admin/snapshot-delete', hidden + '<label><input type="checkbox" name="confirm" value="yes" required> Επιβεβαιώνω τη διαγραφή του επιλεγμένου αντιγράφου.</label>', 'Διαγραφή αντιγράφου') +
      '<p><a href="/admin/snapshots">Αποθηκευμένα αντίγραφα</a></p></div>', meta);
  }
  if (path === '/admin/media' && method === 'GET') {
    const files = db.prepare('SELECT id,type,length(data) AS size FROM media ORDER BY rowid DESC').all();
    return html(res, '<div class="wrap page"><h1>Βιβλιοθήκη αρχείων</h1>' +
      p.uploadForm(uploadLimits) + '<ul>' +
      files.map(file => '<li><a href="/media/' + file.id + '"><code>' + file.id + '</code></a> · ' + file.type + ' · ' + Math.ceil(file.size / 1024) + ' KiB</li>').join('') + '</ul></div>', meta);
  }
  if (path === '/admin/upload' && method === 'POST') {
    const { bytes, type } = upload;
    const id = token();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO media VALUES(?,?,?)').run(id, type, bytes);
      checkCapacity();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return send(res, 201, 'text/plain', id, { 'X-Media-Type':type });
  }
  if (path === '/admin/backup' && method === 'GET') {
    const directory = await mkdtemp(join(tmpdir(), 'gortynia-'));
    const file = join(directory, 'gortynia.sqlite');
    try {
      await backup(db, file);
      const copy = new (require('node:sqlite').DatabaseSync)(file);
      try { copy.exec('PRAGMA secure_delete=ON; DELETE FROM editorial_sessions; DELETE FROM editorial_users; DELETE FROM sessions; DELETE FROM logins; VACUUM;'); } finally { copy.close(); }
      return send(res, 200, 'application/octet-stream', await readFile(file), { 'Content-Disposition': 'attachment; filename="gortynia.sqlite"' });
    } finally {
      await rm(directory, { recursive:true, force:true });
    }
  }
  if (method !== 'POST') fail(404, 'Η σελίδα δεν βρέθηκε.');
  const data = await fields(req);
  if (path.startsWith('/admin/team/')) {
    const username = str(data, 'username', 33).toLowerCase();
    const memberRole = str(data, 'role', 16);
    if (!/^[a-z0-9-]{3,32}$/.test(username)) fail(400, 'Το όνομα χρήστη χρειάζεται 3 έως 32 λατινικούς χαρακτήρες, ψηφία ή παύλες.');
    if (path === '/admin/team/revoke') {
      if (data.get('confirm') !== 'yes') fail(400, 'Χρειάζεται επιβεβαίωση ανάκλησης.');
      collaborators.revoke(username);
      return redirect(res, '/admin/team');
    }
    if (!Object.hasOwn(roles,memberRole)) fail(400, 'Επιλέξτε δικαιώματα.');
    if (path === '/admin/team/role') {
      if (!collaborators.change(username,memberRole)) fail(404, 'Ο λογαριασμός δεν βρέθηκε.');
      return redirect(res, '/admin/team');
    }
    if (path === '/admin/team/invite') {
      if (collaborators.list().some(member => member.username === username)) fail(409, 'Το όνομα χρήστη χρησιμοποιείται ήδη.');
      const invitation = collaborators.grant(username,memberRole);
      return html(res, '<div class="wrap page"><h1>Πρόσκληση συνεργάτη</h1><p>Ισχύει για 24 ώρες και χρησιμοποιείται μία φορά.</p>' +
        '<p>Όνομα χρήστη <strong>' + p.escape(username) + '</strong></p><p class="pre"><code>' + invitation + '</code></p>' +
        '<p>Στείλτε ιδιωτικά τον κωδικό στον συνεργάτη μαζί με τη διεύθυνση <a href="/admin/activate">' +
        p.escape(origin + '/admin/activate') + '</a>.</p><p><a href="/admin/team">Συνεργάτες</a></p></div>', meta);
    }
  }
  if (path === '/admin/logout') {
    db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId);
    return redirect(res, '/admin', { 'Set-Cookie': cookieValue('', 0) });
  }
  if (copies && path === '/admin/snapshot-create') {
    await copies.create(checkCapacity);
    return redirect(res, '/admin/snapshots');
  }
  if (copies && ['/admin/snapshot-restore','/admin/snapshot-delete'].includes(path)) {
    const id = str(data, 'id', 13);
    if (data.get('confirm') !== 'yes') fail(400, 'Χρειάζεται ρητή επιβεβαίωση.');
    if (path === '/admin/snapshot-restore') {
      copies.restore(id);
      loadSections();
    } else {
      copies.remove(id);
    }
    return redirect(res, '/admin/snapshots');
  }
  if (path === '/admin/category') {
    const key = str(data, 'key', 41);
    const label = str(data, 'label', 100);
    if (!/^[a-z0-9-]{1,40}$/.test(key) || !label) fail(400, 'Συμπληρώστε έγκυρο αναγνωριστικό και όνομα κατηγορίας.');
    db.prepare("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run('category:' + key, label);
    loadSections();
    return redirect(res, '/admin');
  }
  if (path === '/admin/settings') {
    const newsletter = str(data, 'newsletter', 500);
    if (newsletter && !p.link(newsletter).startsWith('https://')) fail(400, 'Ο σύνδεσμος εγγραφής πρέπει να χρησιμοποιεί HTTPS.');
    const featured = data.has('featured0') ? defaultFeatured.map((_, index) => str(data, 'featured' + index, 100)) : featuredSlugs();
    if (data.has('featured0')) {
      const chosen = featured.filter(Boolean);
      if (new Set(chosen).size !== chosen.length || chosen.some(slug => !visible(store.get(slug)))) {
        fail(400, 'Διάλεξε διαφορετικές, δημοσιευμένες καταχωρίσεις για την αρχική σελίδα.');
      }
    }
    db.prepare("INSERT INTO settings VALUES('intro',?),('newsletter',?),('featured',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(str(data, 'intro', 1200), newsletter, featured.join(','));
    return redirect(res, '/admin');
  }
  if (path === '/admin/submission') {
    const id = str(data, 'id', 32);
    const row = db.prepare('SELECT data FROM submissions WHERE id=?').get(id);
    if (!row) fail(404, 'Η υποβολή δεν βρέθηκε.');
    if (!data.has('discard') && !store.get('submission-' + id)) {
      const { title, body } = JSON.parse(row.data);
      store.save('submission-' + id, { title, body, category:'memories', kind:'testimony', status:'draft', publishAt:new Date().toISOString() }, 0);
    }
    db.prepare('DELETE FROM submissions WHERE id=?').run(id);
    return redirect(res, '/admin');
  }
  const slug = str(data, 'slug', 81);
  if (path === '/admin/trash' || path === '/admin/untrash') {
    if (draftsOnly) fail(403, 'Η διαχείριση του κάδου απαιτεί δικαίωμα δημοσίευσης.');
    const post = store.get(slug);
    if (!post) fail(404, 'Η καταχώριση δεν βρέθηκε.');
    const restoring = path === '/admin/untrash';
    if (restoring !== (post.status === 'trashed')) fail(409, 'Η κατάσταση της καταχώρισης έχει αλλάξει.');
    const { slug: postSlug, version, ...article } = post;
    store.save(postSlug, { ...article, status:restoring ? 'draft' : 'trashed' }, Number(data.get('version')));
    return redirect(res, restoring ? '/admin/edit?slug=' + postSlug + '&saved=1' : '/admin?trash=1');
  }
  if (path === '/admin/restore') {
    if (draftsOnly) fail(403, 'Η επαναφορά απαιτεί δικαίωμα δημοσίευσης.');
    const previous = store.revision(slug, Number(data.get('version')));
    if (!previous || previous.status === 'trashed' || store.get(slug)?.status === 'trashed') fail(404, 'Η έκδοση δεν βρέθηκε.');
    store.save(slug, previous, Number(data.get('expected')));
    return redirect(res, '/admin/edit?slug=' + slug);
  }
  if (path === '/admin/save' || path === '/admin/preview') {
    const previous = store.get(slug);
    if (previous?.status === 'trashed') fail(409, 'Επαναφέρετε πρώτα την καταχώριση από τον κάδο.');
    const post = validate(data, previous);
    if (draftsOnly && ((previous && previous.status !== 'draft') || post.status !== 'draft')) fail(403, 'Ο συντάκτης επεξεργάζεται μόνο προσχέδια.');
    if (path === '/admin/preview') {
      return html(res, p.article(post, archiveText(post), [], origin, true) + p.previewCard(withTeaser(post)), meta);
    }
    store.save(slug, post, Number(data.get('version')));
    return redirect(res, '/admin/edit?slug=' + slug + '&saved=1');
  }
  fail(404, 'Η σελίδα δεν βρέθηκε.');
}

const assets = {
  '/site.css': ['site.css', 'text/css; charset=utf-8'],
  '/site.js': ['site.js', 'text/javascript; charset=utf-8'],
  '/service-worker.js': ['service-worker.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icons/192.png': ['brand/icon-192.png', 'image/png'],
  '/icons/512.png': ['brand/icon-512.png', 'image/png'],
  '/icons/history-180.png': ['brand/history-180.png', 'image/png'],
  '/icons/history-192.png': ['brand/history-192.png', 'image/png'],
  '/icons/history-512.png': ['brand/history-512.png', 'image/png'],
  '/images/gortynia-share.png': ['brand/social.png', 'image/png'],
  '/images/argyraina-vineyard.webp': ['brand/argyraina-vineyard.webp', 'image/webp'],
  '/images/argyraina-grapevines.webp': ['brand/argyraina-grapevines.webp', 'image/webp'],
  '/images/ellinismos-pagkosmia-istoria.png': ['brand/ellinismos-pagkosmia-istoria.png', 'image/png'],
  '/offline.html': ['offline.html', 'text/html; charset=utf-8'],
};
for (const image of require('./story-cover-images.json')) {
  for (const { src } of [image, ...(image.gallery || [])]) {
    const file = src.match(/^\/images\/story-covers\/([a-z0-9-]+\.webp)$/)?.[1];
    if (file) assets[src] = ['brand/story-covers/' + file, 'image/webp'];
  }
}
for (const path of Object.values(require('./share-covers.json'))) {
  const file = path.match(/^\/images\/share-covers\/((?:wide\/)?[a-f0-9]{20}\.jpg)$/)?.[1];
  if (file) assets[path] = ['brand/share-covers/' + file, 'image/jpeg'];
}
const assetCache = new Map();

function serveAsset(req, res, path) {
  if (!assetCache.has(path)) {
    const [file, type] = assets[path];
    const body = readFileSync(join(__dirname, file));
    const etag = '"' + createHash('sha256').update(body).digest('hex') + '"';
    assetCache.set(path, { body, type, etag });
  }
  const { body, type, etag } = assetCache.get(path);
  const headers = { ETag:etag, 'Cache-Control':type.startsWith('image/') ? 'public, max-age=3600' : 'public, no-cache' };
  const tags = req.headers['if-none-match']?.split(',').map(tag => tag.trim().replace(/^W\//, '')) || [];
  return tags.includes(etag) || tags.includes('*')
    ? send(res, 304, type, '', headers)
    : send(res, 200, type, body, headers);
}

function checkCapacity(extra = 0) {
  if (!cloud) return;
  const pages = db.prepare('PRAGMA page_count').get().page_count;
  const pageSize = db.prepare('PRAGMA page_size').get().page_size;
  if (pages * pageSize + copies.totalBytes() + extra > cloud.maxSize - uploadLimits.other) {
    fail(507, 'Ο διαθέσιμος χώρος του αρχείου δεν επαρκεί.');
  }
}

function postPage(res, post, posts) {
  const related = posts.filter(candidate => candidate.slug !== post.slug && candidate.category === post.category).slice(0,3);
  const canonical = '/posts/' + post.slug;
  const preview = p.previewImage(post);
  const image = preview?.src || '/social/' + post.slug + '.png';
  const mediaId = /^\/media\/([a-f0-9]{32})$/.exec(image)?.[1];
  const imageType = mediaId ? mediaRow(mediaId)?.type : undefined;
  const deck = (post.subtitle || '').replace(/\s+/g, ' ').trim();
  let lead = (post.summary || post.teaser || '').replace(/\s+/g, ' ').trim();
  if (lead === deck || lead.startsWith(deck + ' ')) lead = lead.slice(deck.length).trimStart();
  const clip = (value, limit) => {
    if (value.length <= limit) return value;
    const start = value.slice(0, limit - 1);
    return (start.replace(/\s+\S*$/, '').trimEnd() || start) + '…';
  };
  const first = clip(deck, lead ? 160 : 240);
  const separator = first && lead ? (/[.!;…]$/u.test(first) ? ' ' : ' · ') : '';
  const socialDescription = first + separator + clip(lead, 240 - first.length - separator.length);
  const description = post.summary || post.teaser || deck || p.subtitle;
  return html(res, p.article(post, archiveText(post), related, origin), {
    heading: post.title, description, path: canonical, image, imageType, imageAlt:preview?.alt, video:p.shareVideo(post),
    socialDescription: socialDescription || description,
    schema: { '@context':'https://schema.org', '@type':'Article', headline:post.title, description, ...(post.subtitle ? { alternativeHeadline:post.subtitle } : {}),
      mainEntityOfPage:origin + canonical, image:new URL(image, origin).href, inLanguage:'el', ...(post.author ? { author:{ '@type':'Person', name:post.author } } : {}), ...((post.legacy || post.imported) ? {} : { datePublished:post.publishAt }) },
  });
}

async function route(req, res, upload) {
  const url = new URL(req.url, origin);
  const path = url.pathname;
  const method = req.method;
  if (!['GET','HEAD','POST'].includes(method)) fail(405, 'Μη αποδεκτή μέθοδος.');
  if (method === 'POST' && req.headers.origin !== origin) fail(403, 'Το αίτημα προέρχεται από διαφορετικό ιστότοπο.');
  if (path === '/admin' || path.startsWith('/admin/')) return admin(req, res, path, method, upload);
  if (path === '/submit') {
    if (method === 'POST') {
      rate(req, 'submission', 8);
      const data = await fields(req);
      const title = str(data, 'title', 160);
      const body = str(data, 'body', 12000);
      if (!title || !body || data.get('permission') !== 'yes') fail(400, 'Συμπληρώστε τίτλο και κείμενο και επιβεβαιώστε ότι έχετε δικαίωμα υποβολής.');
      db.prepare('INSERT INTO submissions VALUES(?,?)').run(token(), JSON.stringify({ title, body }));
      return redirect(res, '/submit?received=1');
    }
    return html(res, '<div class="wrap page"><h1>Στείλτε υλικό</h1>' + (url.searchParams.has('received') ?
      '<p role="status">Η υποβολή καταχωρίστηκε για έλεγχο.</p>' : '') +
      '<p>Το κείμενο θα εξεταστεί πριν από ενδεχόμενη δημοσίευση. Αποφύγετε στοιχεία επικοινωνίας και ευαίσθητα προσωπικά δεδομένα.</p>' +
      form('/submit', p.field('Τίτλος','title','','text','required maxlength="160"') + p.area('Κείμενο','body','','required maxlength="12000"') +
        '<label><input type="checkbox" name="permission" value="yes" required> Έχω δικαίωμα να υποβάλω το κείμενο για ενδεχόμενη δημοσίευση.</label>', 'Υποβολή') + '</div>', { path, heading:'Στείλτε υλικό' });
  }
  if (!['GET','HEAD'].includes(method)) fail(405, 'Μη αποδεκτή μέθοδος.');
  if (path === '/healthz') {
    db.prepare('SELECT 1').get();
    return send(res, 200, 'text/plain', 'ok');
  }
  if (path === '/original' || path === '/index.html') {
    return send(res, 308, 'text/plain', '', { Location: path === '/original' ? '/section/archive' : '/' });
  }
  if (Object.hasOwn(assets, path)) return serveAsset(req, res, path);
  if (path === '/images/og-image.png') return send(res, 200, 'image/png', readFileSync(join(__dirname, '..', 'images', 'og-image.png')));
  if (path === '/manifest.webmanifest') return send(res, 200, 'application/manifest+json', JSON.stringify({
    id:'/', name:p.title, short_name:p.installName, lang:'el', start_url:'/', scope:'/', display:'standalone',
    description:p.subtitle, background_color:'#f5f1e7', theme_color:'#17372d',
    icons:[192,512].map(size => ({ src:'/icons/history-' + size + '.png?v=2', sizes:size + 'x' + size, type:'image/png', purpose:'any maskable' })),
  }));
  const posts = store.list().filter(visible).sort((a,b) => b.publishAt.localeCompare(a.publishAt)).map(withTeaser);
  const social = path.match(/^\/social\/([a-z0-9-]{1,80})\.png$/)?.[1];
  if (social) {
    const post = posts.find(item => item.slug === social);
    if (!post) fail(404, 'Η καταχώριση δεν βρέθηκε.');
    if (!socialImages.has(social)) {
      if (socialImages.size >= 64) socialImages.delete(socialImages.keys().next().value);
      socialImages.set(social, solidGraphic(1200,630,social));
    }
    return send(res, 200, 'image/png', socialImages.get(social), { 'Cache-Control':'public, max-age=3600' });
  }
  const mediaMatch = path.match(/^\/media\/([a-f0-9]{32})$/);
  if (mediaMatch) {
    const id = mediaMatch[1];
    if (!posts.some(post => post.cover === id || post.media?.some(file => file.id === id)) && !session(req)) fail(404, 'Το αρχείο δεν βρέθηκε.');
    const row = db.prepare('SELECT type,data FROM media WHERE id=?').get(id);
    if (!row) fail(404, 'Το αρχείο δεν βρέθηκε.');
    const headers = row.type === 'application/pdf' ? { 'Content-Disposition':'attachment; filename="document.pdf"' } : {};
    const bytes = Buffer.from(row.data);
    headers['Accept-Ranges'] = 'bytes';
    const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    if (method === 'GET' && range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, bytes.length - Number(range[2]));
      const end = Math.min(range[1] && range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
      if (start > end) return send(res, 416, 'text/plain', '', { ...headers, 'Content-Range':'bytes */' + bytes.length });
      return send(res, 206, row.type, bytes.subarray(start, end + 1), { ...headers, 'Content-Range':'bytes ' + start + '-' + end + '/' + bytes.length });
    }
    return send(res, 200, row.type, bytes, headers);
  }
  if (path === '/') {
    const popular = db.prepare("SELECT slug,SUM(total) AS total FROM views WHERE day >= date('now','-30 days') GROUP BY slug ORDER BY total DESC LIMIT 20").all()
      .map(row => posts.find(post => post.slug === row.slug)).filter(Boolean).slice(0,3);
    const featured = featuredSlugs().map(slug => posts.find(post => post.slug === slug)).filter(Boolean);
    const featuredSet = new Set(featured.map(post => post.slug));
    const latest = posts.filter(post => !featuredSet.has(post.slug)).slice(0,6);
    return html(res, p.home(latest, popular, setting('intro'), p.link(setting('newsletter')), posts.find(post => post.slug === p.welcomeSlug), posts.find(post => post.slug === 'gefyri-karytainas-alfeios'), featured), { newsletterForm:true, schema:{ '@context':'https://schema.org', '@type':'WebSite', name:p.title, alternateName:'Gortynias Historia', inLanguage:'el', url:origin, creator:{ '@type':'Person', name:p.projectCreator } } });
  }
  const category = path.match(/^\/section\/([a-z0-9-]{1,40})$/)?.[1];
  if (category && Object.hasOwn(sections, category)) {
    const items = posts.filter(post => post.category === category);
    if (category === 'villages') {
      items.sort((a, b) => Number(a.slug === 'choria') - Number(b.slug === 'choria') || a.title.localeCompare(b.title, 'el'));
    }
    const extra = category === 'map' ? p.historicalMap() : '';
    return html(res, '<section class="wrap page"><h1>' + p.escape(sections[category]) + '</h1>' +
      '<p><a href="/search?category=' + category + '">Αναζήτηση σε αυτή την ενότητα</a></p>' +
      extra + p.cards(items, { showCategory:false }) + '</section>', { path, heading:sections[category] });
  }
  const slug = path.match(/^\/posts\/([a-z0-9-]+)$/)?.[1];
  if (slug) {
    const post = posts.find(item => item.slug === slug);
    if (!post) fail(404, 'Η καταχώριση δεν βρέθηκε.');
    return postPage(res, post, posts);
  }
  if (path === '/privacy') {
    return html(res, '<div class="wrap reading"><h1>Ιδιωτικότητα</h1>' +
      '<p>Η ιστοσελίδα διατηρεί τοπικά την επιλογή φωτεινής ή σκοτεινής εμφάνισης. Η διαχείριση χρησιμοποιεί cookie σύνδεσης.</p>' +
      '<p>Οι προβολές δημόσιων σελίδων αθροίζονται ανά ημέρα χωρίς προφίλ αναγνώστη. Η καταμέτρηση παραλείπεται όταν ο φυλλομετρητής στέλνει σήμα Global Privacy Control ή Do Not Track.</p>' +
      '<p>Το κείμενο που στέλνετε μέσω της φόρμας παραμένει στη βάση μέχρι να εξεταστεί. Μην συμπεριλαμβάνετε στοιχεία επικοινωνίας ή ευαίσθητα δεδομένα.</p>' +
      '<p>Οι εικόνες του ιστοτόπου μπορεί να φορτώνονται από το Wikimedia Commons ή το SearchCulture.gr. Οι μικρογραφίες βίντεο μπορεί να φορτώνονται από το YouTube. Η αναπαραγωγή και ο χάρτης OpenStreetMap ενεργοποιούνται όταν ανοίξετε την αντίστοιχη προβολή. Οι σύνδεσμοι κοινοποίησης οδηγούν σε εξωτερικές υπηρεσίες.</p>' +
      '<h2>Ενημέρωση με email</h2><p>Όταν πατάτε «Εγγραφή», το email υποβάλλεται απευθείας στο follow.it για τις ενημερώσεις της Γορτυνίας. ' +
      'Η φόρμα δεν αποθηκεύει το email στη βάση του ιστοτόπου. Ο διαχειριστής μπορεί να δει τη διεύθυνση στη λίστα συνδρομητών του follow.it. ' +
      'Μπορείτε να διαγραφείτε από τον σύνδεσμο στο email ενημέρωσης. <a href="https://follow.it/info/privacy">Πολιτική απορρήτου του follow.it</a>.</p></div>', { path, heading:'Ιδιωτικότητα' });
  }
  if (path === '/search') {
    const query = str(url.searchParams, 'q', 150);
    const requestedCategory = str(url.searchParams, 'category', 40);
    const category = Object.hasOwn(sections, requestedCategory) ? requestedCategory : '';
    const candidates = category ? posts.filter(post => post.category === category) : posts;
    const matches = query ? find(candidates, query) : candidates;
    return html(res, '<section class="wrap page"><h1>Αναζήτηση</h1><form class="form" action="/search">' +
      p.field('Λέξεις αναζήτησης','q',query,'search','maxlength="150"') + p.sectionFilter(category) +
      '<button>Αναζήτηση</button></form>' +
      (query || category ? '<h2>Αποτελέσματα (' + matches.length + ')</h2>' +
        (matches.length ? p.cards(matches) : '<p>Δεν βρέθηκαν καταχωρίσεις. Δοκιμάστε άλλες λέξεις ή επιλέξτε όλες τις ενότητες.</p>') : '') +
      '</section>', { path, heading:'Αναζήτηση' });
  }
  if (path === '/rss.xml') {
    const entries = posts.slice(0,50).map(post => {
      const address = p.escape(origin + '/posts/' + post.slug);
      return '<item><title>' + p.escape(post.title) + '</title><link>' + address + '</link><guid>' + address + '</guid>' +
        '<description>' + p.escape(post.summary || post.teaser || post.subtitle || sections[post.category]) + '</description>' +
        ((post.legacy || post.imported) ? '' : '<pubDate>' + new Date(post.publishAt).toUTCString() + '</pubDate>') + '</item>';
    }).join('');
    return send(res, 200, 'application/rss+xml; charset=utf-8', '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>' +
      p.escape(p.title) + '</title><link>' + p.escape(origin) + '</link><description>' + p.escape(p.subtitle) + '</description><language>el</language>' + entries + '</channel></rss>');
  }
  if (path === '/sitemap.xml') {
    const paths = ['/', '/privacy', ...Object.keys(sections).map(key => '/section/' + key), ...posts.map(post => '/posts/' + post.slug)];
    return send(res, 200, 'application/xml; charset=utf-8', '<?xml version="1.0" encoding="utf-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      paths.map(value => '<url><loc>' + p.escape(origin + value) + '</loc></url>').join('') + '</urlset>');
  }
  if (path === '/robots.txt') return send(res, 200, 'text/plain', 'User-agent: *\nDisallow: /admin\nSitemap: ' + origin + '/sitemap.xml\n');
  fail(404, 'Η σελίδα δεν βρέθηκε.');
}

let uploading = false;
async function handle(req, res) {
  const path = new URL(req.url, origin).pathname;
  if (req.method !== 'POST' || path !== '/admin/upload') return handleRequest(req, res);
  if (req.headers.origin !== origin) fail(403, 'Το αίτημα προέρχεται από διαφορετικό ιστότοπο.');
  if (!session(req)) fail(401, 'Απαιτείται σύνδεση διαχειριστή.');
  if (uploading) fail(429, 'Γίνεται ήδη μεταφόρτωση. Δοκιμάστε ξανά σε λίγο.');
  uploading = true;
  try {
    // Receive the file before taking the durable-write queue.
    const upload = await readUpload(req);
    return await handleRequest(req, res, upload);
  } finally { uploading = false; }
}

async function handleRequest(req, res, upload) {
  if (cloudFailed) fail(503, 'Η αποθήκευση ανακτάται. Δοκιμάστε ξανά σε λίγο.');
  if (req.method === 'GET' && req.url === '/healthz') return route(req, res);
  if (!cloud || req.method !== 'POST') {
    if (cloud) await mutation;
    if (cloudFailed) fail(503, 'Η αποθήκευση ανακτάται. Δοκιμάστε ξανά σε λίγο.');
    return route(req,res,upload);
  }
  const job = mutation.then(async () => {
    if (cloudFailed) fail(503, 'Η αποθήκευση ανακτάται. Δοκιμάστε ξανά σε λίγο.');
    const pending = {};
    pendingResponses.set(res,pending);
    try {
      await route(req,res,upload);
      if (pending.response?.[0] < 400) {
        try {
          await cloud.persist(db);
          trafficDirty = false;
        }
        catch (error) {
          console.error('Durable storage write failed:',error.message);
          cloudFailed = true;
          setTimeout(() => process.exit(1),1000).unref();
          fail(503, 'Η αποθήκευση δεν επιβεβαιώθηκε. Ελέγξτε την καταχώριση πριν ξαναδοκιμάσετε.');
        }
      }
    } finally { pendingResponses.delete(res); }
    send(res,...pending.response);
  });
  mutation = job.catch(() => {});
  return job;
}

async function start() {
  if (cloud) await cloud.restore();
  store = openStore(dataFile);
  store.seed();
  store.correctCurrentProfile();
  store.importResearch();
  db = store.db;
  collaborators = team(db);
  copies = snapshots(db,dataFile);
  loadSections();
  if (cloud) await cloud.persist(db);
  setInterval(() => {
    if (!trafficDirty || cloudFailed) return;
    mutation = mutation.then(async () => {
      if (!trafficDirty || cloudFailed) return;
      db.exec("DELETE FROM site_views WHERE day < date('now','-90 days'); DELETE FROM views WHERE day < date('now','-90 days')");
      if (cloud) await cloud.persist(db);
      trafficDirty = false;
    }).catch(error => console.error('Traffic storage write failed:', error.message));
  }, 5 * 60 * 1000).unref();
  createServer((req,res) => {
    handle(req,res).catch(error => {
      if (res.headersSent) return res.destroy();
      if (!error.status) console.error(error);
      const message = error.status ? error.message : 'Παρουσιάστηκε σφάλμα κατά την επεξεργασία.';
      return html(res, '<div class="wrap page"><h1>' + p.escape(message) + '</h1><p><a href="/">Επιστροφή στην αρχική</a></p></div>',
        { heading:'Σφάλμα', privatePage:true }, error.status || 500);
    });
  }).listen(port,host,() => console.log('Gortynias Historia listening on port ' + port));
}
start().catch(error => {
  console.error('Archive startup failed:',error.message);
  process.exitCode = 1;
});

