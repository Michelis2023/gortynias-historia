'use strict';

const { DatabaseSync } = require('node:sqlite');
const { mkdirSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { legacy } = require('./catalog.cjs');
const essays = require('./gortynia-essays.json');
const launchArticles = require('./gortynia-launch-articles.json');
const duplicateLaunchSources = new Map([
  ['o-syllogos-poy-pethane-siopila', 'https://greek-stories-1.onrender.com/stories/o-syllogos-poy-pethane-siopila'],
  ['den-eichan-diavasei-marx', 'https://greek-stories-1.onrender.com/stories/den-eichan-diavasei-marx'],
  ['o-trygos-kai-to-potiri-poy-thymatai', 'https://www.pemptousia.gr/2026/10/o-trygos-kai-to-potiri-pou-thymatai/'],
]);
const launchSourceUrls = new Map(launchArticles.map(({ slug, sources }) => [slug, sources[0].split(' | ', 1)[0]]));
const essaySourceUrls = new Map(essays.map(({ slug }) => [
  slug, 'https://github.com/Michelis2023/meletemata-istoria-politismos/blob/main/' + slug + '.html',
]));
const researchSeries = [
  ['gortynia-research-2026-11', require('./gortynia-research-2026-11.json')],
  ['gortynia-research-second-series', require('./gortynia-research-second-series.json')],
  ['gortynia-research-third-series', require('./gortynia-research-third-series.json')],
  ['gortynia-research-fourth-series', require('./gortynia-research-fourth-series.json')],
  ['gortynia-author-essays', essays],
  ['gortynia-research-fifth-series', require('./gortynia-research-fifth-series.json')],
  ['gortynia-research-sixth-series', require('./gortynia-research-sixth-series.json')],
  ['gortynia-kolokotronis-profile', require('./kolokotronis-profile.json')],
  ['gortynia-personalities-series', require('./gortynia-personalities-series.json')],
  ['gortynia-monasteries-schools-series', require('./gortynia-monasteries-schools-series.json')],
  ['gortynia-villages-guide', require('./gortynia-villages-guide.json')],
  ['gortynia-villages-second-series', require('./gortynia-villages-second-series.json')],
  ['gortynia-dodekaimero-essay', require('./dodekaimero-essay.json')],
  ['gortynia-greek-stories', require('./gortynia-greek-stories.json')],
  ['gortynia-stories-and-roads', require('./gortynia-stories-and-roads.json')],
  ['gortynia-lagkadia-bypass-articles', require('./lagkadia-bypass-articles.json')],
  ['gortynia-launch-articles', launchArticles],
  ['gortynia-personalities-second-series', require('./gortynia-personalities-second-series.json')],
  ['gortynia-ellinismos-pagkosmia-istoria-2026-12-06', require('./ellinismos-pagkosmia-istoria.json')],
  ['gortynia-kafenio-tis-thanasias-2026-12-16', require('./kafenio-tis-thanasias.json')],
];

function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS posts (slug TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS revisions (slug TEXT NOT NULL REFERENCES posts(slug), version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(slug,version));' +
    'CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS logins (address TEXT PRIMARY KEY, attempts INTEGER NOT NULL, reset INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS views (slug TEXT NOT NULL REFERENCES posts(slug), day TEXT NOT NULL, total INTEGER NOT NULL, PRIMARY KEY(slug,day));' +
    'CREATE TABLE IF NOT EXISTS site_views (day TEXT PRIMARY KEY, total INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS submissions (id TEXT PRIMARY KEY, data TEXT NOT NULL);'
  );

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function decodeData(slug, raw) {
    const data = JSON.parse(raw);
    if (slug === 'vivliografia' && data.title === 'Οι πηγές του αρχικού ιστοτόπου') {
      data.title = legacy.find(([key]) => key === slug)[2];
    }
    const originalEssay = essaySourceUrls.get(slug);
    if (originalEssay && data.sources) {
      data.sources = data.sources.filter(source => source.split(' | ', 1)[0].trim() !== originalEssay);
    }
    const duplicate = duplicateLaunchSources.get(slug);
    if (duplicate && data.sources?.some(source => source.split(' | ', 1)[0] === launchSourceUrls.get(slug))) {
      data.sources = data.sources.filter(source => source.split(' | ', 1)[0] !== duplicate);
    }
    return data;
  }

  function decode(row) {
    if (!row) return undefined;
    return { ...decodeData(row.slug, row.data), slug: row.slug, version: row.version };
  }

  function get(slug) {
    return decode(db.prepare('SELECT * FROM posts WHERE slug=?').get(slug));
  }

  function save(slug, data, expected) {
    return transaction(() => {
      const version = get(slug)?.version ?? 0;
      if (expected !== version) throw Object.assign(new Error('Η καταχώριση έχει ήδη αλλάξει. Φορτώστε την ξανά.'), { status: 409 });
      const raw = JSON.stringify(data);
      db.prepare('INSERT INTO posts VALUES(?,?,?) ON CONFLICT(slug) DO UPDATE SET data=excluded.data,version=excluded.version').run(slug, raw, version + 1);
      db.prepare('INSERT INTO revisions VALUES(?,?,?)').run(slug, version + 1, raw);
      return get(slug);
    });
  }

  function seed() {
    if (db.prepare("SELECT value FROM settings WHERE key='legacy-imported'").get()) return;
    const original = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    const extracts = new Map([...original.matchAll(/<section id="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)].map(match => [match[1], match[2]]));
    transaction(() => {
      for (const [slug, category, title, kind] of legacy) {
        if (!extracts.has(slug)) throw new Error('Missing legacy section ' + slug);
        const data = JSON.stringify({ title, category, kind, status: 'published', publishAt: '1970-01-01T00:00:00.000Z', body: '', legacy: slug });
        db.prepare('INSERT OR IGNORE INTO posts VALUES(?,?,1)').run(slug, data);
        db.prepare('INSERT OR IGNORE INTO revisions VALUES(?,1,?)').run(slug, data);
      }
      db.prepare("INSERT INTO settings VALUES('legacy-imported','1')").run();
    });
  }

  function correctCurrentProfile() {
    const marker = 'source-review-simera-2021';
    if (db.prepare('SELECT value FROM settings WHERE key=?').get(marker)) return;
    const previous = get('simera');
    if (previous?.version === 1 && previous.legacy === 'simera') {
      const { slug, version, ...data } = previous;
      save(slug, {
        ...data, legacy: undefined,
        summary: 'Η Δημητσάνα είναι η έδρα του Δήμου Γορτυνίας. Στην απογραφή του 2021 ο δήμος είχε 7.915 μόνιμους κατοίκους.',
        body: 'Η Δημητσάνα είναι η έδρα του Δήμου Γορτυνίας. Η Ελληνική Στατιστική Αρχή κατέγραψε 7.915 μόνιμους κατοίκους στον δήμο το 2021, έναντι 10.109 το 2011.\n\nΣύμφωνα με το σχέδιο πολιτικής προστασίας του Δήμου Γορτυνίας, η διοικητική έκταση του δήμου είναι 1.054,34 τετραγωνικά χιλιόμετρα.',
        sources: [
          'https://www.statistics.gr/documents/20181/17286366/APOF_APOT_MON_DHM_KOIN.pdf',
          'https://www.statistics.gr/documents/20181/18019778/Census2022_GR.pdf/6d3883f3-6449-18e1-8cb5-069c36f242e0',
          'https://gortynia.gov.gr/wp-content/uploads/2025/07/Πολιτική-Προστασία-Βορέας-2.pdf',
        ],
        imported: true,
      }, version);
    }
    db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').run(marker,'1');
  }

  function importResearchSeries([marker, research]) {
    const hasMarker = db.prepare('SELECT 1 FROM settings WHERE key=?');
    if (hasMarker.get(marker)) return;
    transaction(() => {
      if (hasMarker.get(marker)) return;
      const insertPost = db.prepare('INSERT INTO posts VALUES(?,?,1) ON CONFLICT(slug) DO NOTHING');
      const insertRevision = db.prepare('INSERT INTO revisions VALUES(?,1,?)');
      const publishAt = new Date().toISOString();
      for (const { slug, ...article } of research) {
        const data = JSON.stringify({ ...article, status: 'published', publishAt });
        if (insertPost.run(slug, data).changes) insertRevision.run(slug, data);
      }
      db.prepare('INSERT INTO settings VALUES(?,?)').run(marker, '1');
    });
  }

  function syncThanasiaText(marker, oldText, newText) {
    if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(marker)) return;
    const post = get('to-kafenio-tis-thanasias');
    if (!post) return;
    const { slug, version, ...data } = post;
    const body = data.body.replace(oldText, newText);
    if (body !== data.body) save(slug, { ...data, body }, version);
    db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').run(marker, '1');
  }

  function importResearch() {
    researchSeries.forEach(importResearchSeries);
    syncThanasiaText('gortynia-thanasia-school-opening-2026-12-16', "και καρτερούν το λεωφορείο για το Γυμνάσιο και το Λύκειο των Τροπαίων.", "και καρτερούν το λεωφορείο για τα Τρόπαια. Άλλα πάνε στο δημοτικό κι άλλα στο γυμνάσιο ή στο λύκειο.");
    syncThanasiaText('gortynia-thanasia-ending-2026-12-16', [
      "Όσο περνούσαν τα χρόνια, την ταλαιπωρούσε η καρδιά της. Η κυρα-Θανασία είχε πει στη μάνα μου πως, αν καμιά μέρα δεν την έβλεπε ν’ ανεβαίνει ν’ ανοίξει το καφενείο, να πάει να τη φωνάξει και να δει αν ήταν καλά.",
      "Πέθανε πριν από λίγα χρόνια. Έτυχε να είμαι στο χωριό εκείνη τη μέρα. Τη βρήκαν πεθαμένη στο κρεβάτι της η μάνα μου κι ο ανιψιός της ο Χρήστος, του Κώστα το παιδί. Δεν πρόλαβε να κάνει μπάνιο. Η πετσέτα της ήταν διπλωμένη δίπλα της κι η βρύση της μπανιέρας ήταν ακόμα ανοιχτή.",
      "Με τον θάνατο της Θανασίας το καφενείο έκλεισε οριστικά. Τα παιδιά της δεν ζουν στο χωριό. Το σπίτι μένει κλειστό τον περισσότερο καιρό. Ανοίγει μόνο για λίγες ώρες ή λίγες μέρες, όταν έρχονται εκείνα ή τα εγγόνια της.",
    ].join('\n\n'), "Όταν πέθανε η κυρα-Θανασία, πριν από λίγα χρόνια, το καφενείο έκλεισε οριστικά. Τα παιδιά της δεν ζουν στο χωριό. Το σπίτι ανοίγει μόνο για λίγες ώρες ή λίγες μέρες, όταν έρχονται εκείνα ή τα εγγόνια της.");
    const marker = 'gortynia-lagkadia-bypass-scope';
    const applied = db.prepare('SELECT 1 FROM settings WHERE key=?');
    if (applied.get(marker)) return;
    transaction(() => {
      if (applied.get(marker)) return;
      const update = db.prepare('UPDATE posts SET data=?,version=? WHERE slug=?');
      const revision = db.prepare('INSERT INTO revisions VALUES(?,?,?)');
      const initialRoadPosts = require('./gortynia-stories-and-roads.json').filter(post =>
        ['gortynia-parakampsi-lagkadia', 'tsimentostrosi-stavrodromio'].includes(post.slug));
      for (const { slug, sources } of initialRoadPosts) {
        const post = get(slug);
        if (!post || post.status !== 'published' || !post.sources?.includes(sources[0])) continue;
        const { slug: postSlug, version, ...data } = post;
        const draft = JSON.stringify({ ...data, status:'draft' });
        update.run(draft, version + 1, postSlug);
        revision.run(postSlug, version + 1, draft);
      }
      db.prepare('INSERT INTO settings VALUES(?,?)').run(marker,'1');
    });
  }

  return {
    db, get, save, seed, correctCurrentProfile, importResearch,
    list: () => db.prepare('SELECT * FROM posts ORDER BY slug').all().map(decode),
    revisions: slug => db.prepare("SELECT version FROM revisions WHERE slug=? AND json_extract(data, '$.status') <> 'trashed' ORDER BY version DESC").all(slug),
    revision: (slug, version) => {
      const row = db.prepare('SELECT data FROM revisions WHERE slug=? AND version=?').get(slug, version);
      return row && decodeData(slug, row.data);
    },
  };
}

module.exports = { openStore };

