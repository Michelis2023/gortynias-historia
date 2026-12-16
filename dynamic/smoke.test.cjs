'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');

test('imported essays suppress the old HTML source while preserving other sources', () => {
  const { openStore } = require('./store.cjs');
  const archive = openStore(':memory:');
  try {
    const slug = 'i-gortunia-sto-perasma-ton-aionon';
    const original = 'https://github.com/Michelis2023/meletemata-istoria-politismos/blob/main/' + slug + '.html | Μελετήματα';
    const bibliography = 'https://example.org/reference | Βιβλιογραφία';
    const body = 'Το κείμενο του δοκιμίου.';
    const saved = archive.save(slug, { body, sources:[original, bibliography] }, 0);
    assert.deepEqual(saved.sources, [bibliography]);
    assert.deepEqual(archive.revision(slug, 1).sources, [bibliography]);
    assert.equal(archive.get(slug).body, body);
    assert.deepEqual(archive.save('another-essay', { sources:[original] }, 0).sources, [original]);
  } finally { archive.db.close(); }
});

test('reader links omit repository code and keep readable external sources', () => {
  const { link, article } = require('./pages.cjs');
  const code = 'https://github.com/account/repository/blob/main/index.html';
  const published = 'https://account.github.io/repository/index.html';
  const document = 'https://github.com/account/repository/blob/main/research.pdf';
  assert.equal(link(code), '');
  assert.equal(link('https://raw.githubusercontent.com/account/repository/main/index.html'), '');
  assert.equal(link('https://gitlab.com/account/repository/-/blob/main/index.html'), '');
  assert.equal(link('https://bitbucket.org/account/repository/src/main/index.html'), '');
  assert.equal(link(published), published);
  assert.equal(link(document), document);
  const html = article({
    slug:'demo', category:'essays', kind:'essay', title:'Δοκιμή',
    body:'[Κώδικας](' + code + ') και [Δημοσιευμένο κείμενο](' + published + ')',
    sources:[code, published + ' | Δημοσιευμένο κείμενο'],
  }, '', [], 'https://example.test');
  assert.ok(html.includes('Κώδικας και'));
  assert.ok(html.includes('href="' + published + '"'));
  assert.ok(!html.includes(code));
});

test('one-article editorial import preserves its exact body and never overwrites an existing edition', () => {
  const { openStore } = require('./store.cjs');
  const [original] = require('./ellinismos-pagkosmia-istoria.json');
  const archive = openStore(':memory:');
  const existing = openStore(':memory:');
  try {
    archive.importResearch();
    assert.equal(archive.get(original.slug).status, 'published');
    assert.equal(archive.get(original.slug).body, original.body);
    assert.deepEqual(archive.get(original.slug).sources, original.sources);
    archive.importResearch();
    assert.deepEqual(archive.revisions(original.slug).map(row => row.version), [1]);

    existing.save(original.slug, { body:'Έκδοση του διαχειριστή.', status:'draft' }, 0);
    existing.importResearch();
    assert.equal(existing.get(original.slug).body, 'Έκδοση του διαχειριστή.');
    assert.equal(existing.get(original.slug).status, 'draft');
    assert.deepEqual(existing.revisions(original.slug).map(row => row.version), [1]);
  } finally { archive.db.close(); existing.db.close(); }
});

test('public archive and end-to-end editorial workflow', { timeout:15000 }, async t => {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const production = process.env.GORTYNIA_TEST_PRODUCTION === '1';
  const publicOrigin = production ? 'https://gortynia-test.onrender.com' : origin;
  const secret = 'strict-local-smoke-password-456';
  const serviceDirectory = await mkdtemp(join(tmpdir(), 'gortynia-snapshot-test-'));
  const server = spawn(process.execPath, [join(__dirname, 'server.cjs')], {
    env:{
      ...process.env,
      RENDER:production ? 'true' : '',
      HOST:'127.0.0.1',
      PORT:String(port),
      PUBLIC_ORIGIN:publicOrigin,
      DATA_FILE:join(serviceDirectory, 'archive.sqlite'),
      ADMIN_PASSWORD:secret,
      TURSO_DATABASE_URL:'',
      TURSO_AUTH_TOKEN:'',
      REQUIRE_DURABLE_CLOUD:'',
    },
    stdio:['ignore','pipe','pipe'],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
    await rm(serviceDirectory, { recursive:true, force:true });
  });
  const stderr = [];
  server.stderr.on('data', chunk => stderr.push(chunk.toString()));
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => assert.fail(stderr.join('')))]);
  let cookie = '';
  async function get(path, authenticated = false) {
    return fetch(origin + path, { headers: authenticated ? { cookie } : {} });
  }
  async function post(path, body, authenticated = true, requestOrigin = publicOrigin) {
    return fetch(origin + path, {
      method:'POST', redirect:'manual', body:new URLSearchParams(body),
      headers:{ origin:requestOrigin, ...(authenticated ? { cookie } : {}) },
    });
  }
  const css = await get('/site.css');
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('cache-control'), 'public, no-cache');
  assert.ok(css.headers.get('etag'));
  const cachedCss = await fetch(origin + '/site.css', { headers:{ 'If-None-Match':css.headers.get('etag') } });
  assert.equal(cachedCss.status, 304);
  assert.equal(await cachedCss.text(), '');
  assert.equal((await get('/admin')).headers.get('cache-control'), 'no-store');
  assert.match((await get('/')).headers.get('permissions-policy'), /camera=\(\), microphone=\(\), geolocation=\(\)/);
  assert.match(await (await get('/posts/apografi-2021-dimos-oikismoi')).text(), /editorial-diagram[\s\S]*322 μόνιμοι κάτοικοι[\s\S]*7\.915 μόνιμοι κάτοικοι/);
  assert.match(await (await get('/posts/scholes-stemnitsas-lagkadia-zygovisti')).text(), /editorial-diagram[\s\S]*1791/);
  assert.match(await (await get('/search?category=essays&q=' + encodeURIComponent('μιχαλακόπουλος'))).text(), /to-dodekaimero-sta-oreina-choria-tis-gortynias/);
  assert.match(await (await get('/search?q=qzzzzedqq')).text(), /Δεν βρέθηκαν καταχωρίσεις/);
  const [essay] = require('./ellinismos-pagkosmia-istoria.json');
  const essayUrl = '/posts/' + essay.slug;
  const essayCover = '/images/' + essay.slug + '.png';
  const essayResponse = await get(essayUrl);
  assert.equal(essayResponse.status, 200);
  const essayPage = await essayResponse.text();
  const { escape } = require('./pages.cjs');
  assert.ok(essayPage.includes('<h1>' + escape(essay.title) + '</h1>'));
  assert.ok(essayPage.includes('class="article-subtitle">' + escape(essay.subtitle)));
  assert.ok(essayPage.includes('class="byline">Γράφει ο ' + essay.author));
  assert.ok(essayPage.includes('<h2>Πηγές και επιλεγμένη βιβλιογραφία</h2>'));
  assert.ok(essayPage.includes('<h3>Αρχαία ελληνική ιστορία, φιλοσοφία και δημοκρατία</h3>'));
  assert.ok(essayPage.includes('<hr>'));
  assert.ok(essayPage.includes('Μιχαήλ Πελοποννήσιος'));
  const bibliographyLinks = Array.from(essay.body.matchAll(/\]\((https?:[^)]+)\)/g), match => match[1]);
  assert.equal(bibliographyLinks.length, 16);
  for (const url of bibliographyLinks) assert.ok(essayPage.includes('href="' + escape(url) + '"'), url);
  assert.ok(essayPage.includes('property="og:title" content="' + escape(essay.title)));
  assert.ok(essayPage.includes('property="og:description" content="' + escape(essay.subtitle) + ' Υπάρχουν σελίδες'));
  assert.ok(essayPage.includes('property="og:image" content="' + publicOrigin + essayCover + '"'));
  assert.ok(essayPage.includes('property="og:url" content="' + publicOrigin + essayUrl + '"'));
  assert.ok(essayPage.includes('rel="canonical" href="' + publicOrigin + essayUrl + '"'));
  const originalCover = await get(essayCover);
  assert.equal(originalCover.status, 200);
  assert.equal(originalCover.headers.get('content-type'), 'image/png');
  const coverHash = require('node:crypto').createHash('sha256').update(Buffer.from(await originalCover.arrayBuffer())).digest('hex');
  assert.equal(coverHash, '8390d72c59de859d8bc6a00a8d1a2e4e6eddc7b60038a65a08700e99be5f7c9c');
  const englishArticleSection = await (await get('/section/essays')).text();
  assert.ok(englishArticleSection.includes('href="' + essayUrl + '"'));
  assert.ok(englishArticleSection.includes(escape(essay.subtitle)));

  const health = await get('/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.headers.has('strict-transport-security'), production);
  const homePage = await get('/');
  const home = await homePage.text();
  assert.match(home, /<section id="newsletter"/);
  assert.match(home, /<form class="newsletter-form" action="https:\/\/api\.follow\.it\/subscription-form\/[A-Za-z0-9+\/=]+\/8" method="post">/);
  assert.match(home, /name="email" type="email" autocomplete="email" required/);
  assert.match(home, /href="\/#newsletter"/);
  assert.match(homePage.headers.get('content-security-policy'), /form-action 'self' https:\/\/api\.follow\.it https:\/\/follow\.it$/);
  const privacy = await get('/privacy');
  assert.match(privacy.headers.get('content-security-policy'), /form-action 'self'$/);
  assert.match(await privacy.text(), /href="https:\/\/follow\.it\/info\/privacy"/);
  assert.match(home, /Ψηφιακή Εγκυκλοπαίδεια/);
  const menu = home.match(/<div id="site-sections">([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(menu, 'The main header contains the section menu');
  const menuLinks = [...menu.matchAll(/<li><a href="\/section\/([^"]+)"/g)].map(match => match[1]);
  assert.equal([...menu.matchAll(/class="section-group"/g)].length, 6);
  assert.deepEqual(menuLinks.sort(), Object.keys(require('./catalog.cjs').defaults).sort());
  const sectionPanel = home.match(/<section id="sections">([\s\S]*?)<\/section>/)?.[1];
  assert.equal([...sectionPanel.matchAll(/class="section-group"/g)].length, 6);
  assert.ok(home.indexOf('id="sections"') < home.indexOf('Πρόσφατες δημοσιεύσεις'));
  assert.match(await (await get('/section/essays')).text(), /<a href="\/section\/essays" aria-current="page">Δοκίμια/);
  assert.match(home, /href="\/section\/articles">Άρθρα/);
  assert.match(await (await get('/section/articles')).text(), /<h1>Άρθρα<\/h1>/);
  assert.match(home, /href="\/section\/essays">Δοκίμια/);
  const essays = await (await get('/section/essays')).text();
  for (const slug of ['i-gortunia-sto-perasma-ton-aionon', 'i-gortunia-os-fylakas-thriskeftikon-paradoseon']) {
    assert.ok(essays.includes('href="/posts/' + slug + '"'), slug);
    const essay = await (await get('/posts/' + slug)).text();
    assert.match(essay, /Γράφει ο Μιχαήλ Σωτηρίου Μιχαλακόπουλος/);
    assert.match(essay, /property="og:description"/);
    assert.doesNotMatch(essay, /github\.com\/Michelis2023\/meletemata-istoria-politismos\/blob\//, slug);
    assert.doesNotMatch(essay, /<h2>Πηγές<\/h2>/, slug);
  }
  const [dodekaimero] = require('./dodekaimero-essay.json');
  const dodekaimeroPath = '/posts/' + dodekaimero.slug;
  assert.ok(essays.includes('href="' + dodekaimeroPath + '"'));
  const dodekaimeroPage = await get(dodekaimeroPath);
  assert.equal(dodekaimeroPage.status, 200);
  const dodekaimeroHtml = await dodekaimeroPage.text();
  assert.match(dodekaimeroHtml, /Γράφει ο Μιχαήλ Σωτηρίου Μιχαλακόπουλος/);
  const paragraphs = dodekaimero.body.split('\n\n');
  assert.equal(paragraphs.length, 16);
  for (const paragraph of paragraphs) assert.ok(dodekaimeroHtml.includes('<p>' + require('./pages.cjs').escape(paragraph) + '</p>'));
  assert.ok(dodekaimeroHtml.includes('href="' + dodekaimero.sources[0].split(' | ')[0] + '"'));
  const literature = await (await get('/section/literature')).text();
  for (const story of require('./gortynia-greek-stories.json')) {
    const path = '/posts/' + story.slug;
    assert.ok(literature.includes('href="' + path + '"'), story.slug);
    const response = await get(path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Γράφει ο Μιχαήλ Σωτηρίου Μιχαλακόπουλος/);
    assert.ok(html.includes('href="' + story.sources[0].split(' | ')[0] + '"'));
  }
  for (const image of ['argyraina-vineyard', 'argyraina-grapevines']) {
    const response = await get('/images/' + image + '.webp');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
  }
  for (const [path, destination] of [['/original', '/section/archive'], ['/index.html', '/']]) {
    const formerAddress = await fetch(origin + path, { redirect:'manual' });
    assert.equal(formerAddress.status,308);
    assert.equal(formerAddress.headers.get('location'), destination);
  }
  assert.match(await (await get('/posts/historia')).text(), /href="\/posts\/eklogikoi"/);
  assert.match(await (await get('/posts/vivliografia')).text(), /Βιβλιογραφία και ιστορικές πηγές/);
  assert.match(await (await get('/posts/apografi1834')).text(), /<table>/);
  assert.match(home, /Αρχαία Γόρτυνα Αρκαδίας/);
  assert.match(home, /Ανακαλύψτε τη Γορτυνία<\/h2>/);
  assert.match(home, /Πρόσφατες δημοσιεύσεις/);
  assert.match(home, /Έμπνευση και δημιουργία <strong>Μιχαήλ Σωτηρίου Μιχαλακόπουλος<\/strong>/);
  assert.match(home, /<a class="brand" href="\/"><img src="\/icons\/192.png/);
  const socialBrand = await get('/images/gortynia-share.png');
  assert.equal(socialBrand.headers.get('content-type'), 'image/png');
  const socialBrandBytes = Buffer.from(await socialBrand.arrayBuffer());
  assert.equal(socialBrandBytes.readUInt32BE(16), 1200);
  assert.equal(socialBrandBytes.readUInt32BE(20), 630);
  for (const key of ['memories','literature','photos','testimonies','map']) {
    assert.match(await (await get('/section/' + key)).text(), /<a href="\/posts\//);
  }
  for (const { slug, sources } of [...require('./gortynia-research-fifth-series.json'), ...require('./gortynia-research-sixth-series.json'), ...require('./kolokotronis-profile.json'), ...require('./gortynia-personalities-series.json'), ...require('./gortynia-monasteries-schools-series.json'), ...require('./gortynia-villages-guide.json'), ...require('./gortynia-villages-second-series.json')]) {
    const article = await get('/posts/' + slug);
    assert.equal(article.status, 200, slug);
    const content = await article.text();
    assert.match(content, /<h2>Πηγές<\/h2>/, slug);
    assert.equal([...content.matchAll(/<li id="source-/g)].length, sources.length, slug);
  }
  const photoGuide = await (await get('/posts/fotothiki-choria-gortynias')).text();
  assert.equal([...photoGuide.matchAll(/<figcaption>/g)].length, 8);
  assert.match(await (await get('/section/photos')).text(), /fotothiki-choria-gortynias/);
  const villageSection = await (await get('/section/villages')).text();
  const villageProfiles = [...require('./gortynia-villages-guide.json'), ...require('./gortynia-villages-second-series.json')]
    .filter(({ category }) => category === 'villages');
  const villageSlugs = villageProfiles.map(({ slug }) => slug);
  for (const slug of villageSlugs) assert.ok(villageSection.includes('/posts/' + slug), slug);
  assert.match(villageSection, /class="post-preview" href="\/posts\/karytaina-chorio"/);
  assert.doesNotMatch(villageSection, /class="post-preview" href="\/posts\/stavrodromio-tropaion-chorio"/);
  assert.ok(villageSection.indexOf('/posts/vytina-chorio') < villageSection.indexOf('/posts/dimitsana-chorio'));
  assert.ok(villageSection.indexOf('/posts/tropaia-chorio') < villageSection.indexOf('/posts/choria'));
  for (const { body } of villageProfiles) {
    for (const [, path] of body.matchAll(/\]\((\/posts\/[^)]+)\)/g)) assert.equal((await get(path)).status, 200, path);
  }
  const filtered = await (await get('/search?category=history&q=' + encodeURIComponent('Λούσιος'))).text();
  assert.match(filtered, /<option value="history" selected>/);
  assert.match(filtered, /\/posts\/pausanias-lousios-gortynios/);
  assert.doesNotMatch(filtered, /\/posts\/dimitsana-zigovisti-peripatos/);
  const browse = await (await get('/search?category=people')).text();
  assert.match(browse, /\/posts\/grigorios-e-mnimi-dimitsana/);
  const monasteries = await (await get('/posts/mones-gortynias-odigos')).text();
  assert.match(monasteries, /href="\/posts\/palaiomonastiro-valtesiniko"/);
  assert.match(monasteries, /href="\/posts\/loysios-askitaria-gortynias"/);
  const peopleSection = await (await get('/section/people')).text();
  assert.match(peopleSection, /class="post-preview portrait-preview" href="\/posts\/giorgos-vasileiou-vytina"/);
  const fotopoulos = await get('/posts/mimis-fotopoulos-zatouna');
  assert.match(fotopoulos.headers.get('content-security-policy'), /img-src [^;]*https:\/\/www\.searchculture\.gr\/aggregator\/thumbnails\/edm-record\//);
  assert.match(peopleSection, /class="post-preview portrait-preview" href="\/posts\/mimis-fotopoulos-zatouna"/);
  const withdrawnRoadPosts = new Set(['gortynia-parakampsi-lagkadia', 'tsimentostrosi-stavrodromio']);
  const newPosts = [
    ...require('./gortynia-stories-and-roads.json'),
    ...require('./lagkadia-bypass-articles.json'),
    ...require('./gortynia-launch-articles.json'),
  ];
  for (const story of newPosts) {
    const path = '/posts/' + story.slug;
    const section = await (await get('/section/' + story.category)).text();
    const response = await get(path);
    if (withdrawnRoadPosts.has(story.slug)) {
      assert.ok(!section.includes('href="' + path + '"'), story.slug);
      assert.equal(response.status, 404, story.slug);
      continue;
    }
    assert.ok(section.includes('href="' + path + '"'), story.slug);
    assert.equal(response.status, 200);
    const html = await response.text();
    for (const source of story.sources) assert.ok(html.includes('href="' + source.split(' | ')[0] + '"'));
    assert.ok(html.includes(story.author));
  }
  const editorialImages = [...require('./editorial-images.json'), ...require('./story-cover-images.json')];
  const shareCovers = require('./share-covers.json');
  for (const path of Object.values(shareCovers)) {
    const image = await get(path);
    assert.equal(image.status, 200, path);
    assert.equal(image.headers.get('content-type'), 'image/jpeg', path);
  }
  for (const { articles, src, sourceUrl, credit, gallery = [] } of editorialImages) {
    for (const slug of articles) {
      if (withdrawnRoadPosts.has(slug)) continue;
      const response = await get('/posts/' + slug);
      assert.equal(response.status, 200, slug);
      const html = await response.text();
      const coverAt = html.indexOf('src="' + src + '"');
      assert.ok(coverAt >= 0 && coverAt < html.indexOf('<h1>'), slug);
      assert.ok(html.includes('href="' + sourceUrl + '">'), slug);
      assert.ok(html.includes(credit), slug);
      assert.ok(html.includes('property="og:image" content="' + new URL(shareCovers[src] || src, publicOrigin).href + '"'), slug);
      for (const path of [src, ...gallery.map(item => item.src)].filter(path => path.startsWith('/images/'))) {
        const image = await get(path);
        assert.equal(image.status, 200, path);
        const imageTypes = { png:'image/png', jpg:'image/jpeg', webp:'image/webp' };
        assert.equal(image.headers.get('content-type'), imageTypes[path.split('.').at(-1)], path);
      }
      for (const item of gallery) {
        assert.ok(html.includes('src="' + item.src + '"'), slug);
        assert.ok(html.includes('href="' + item.sourceUrl + '">'), slug);
        if (item.licenseUrl) assert.ok(html.includes('href="' + item.licenseUrl + '">' + item.license), slug);
      }
    }
  }
  assert.match(peopleSection, /michalis-mouroutsos-lagkadia/);
  for (const { slug } of [...require('./gortynia-personalities-series.json'), ...require('./gortynia-personalities-second-series.json')]) {
    assert.ok(peopleSection.includes('/posts/' + slug), slug);
  }
  const biography = await (await get('/posts/theodoros-kolokotronis-limpovisi')).text();
  assert.match(biography, /Ραμοβούνι της Μεσσηνίας/);
  assert.match(biography, /πατρογονικός τόπος/);
  assert.match(biography, /Πάνος/);
  assert.match(biography, /Αγίου Ιωάννη του Προδρόμου/);
  assert.match(biography, /γιλέκο και την περικεφαλαία/);
  for (const { src, sourceUrl } of require('./kolokotronis-profile.json')[0].gallery) {
    assert.ok(biography.includes('src="' + src + '"'));
    assert.ok(biography.includes('href="' + sourceUrl + '"'));
  }
  assert.match(await (await get('/section/people')).text(), /theodoros-kolokotronis-limpovisi/);
  const gallery = await (await get('/posts/fotothiki-tesseris-opseis-gortynias')).text();
  assert.match(gallery, /class="archive-gallery"/);
  assert.match(gallery, /Dimitsal/);
  const map = await (await get('/section/map')).text();
  assert.equal([...map.matchAll(/data-map-title=/g)].length, 3);
  assert.match(await (await get('/posts/zatouna-vinteo-mousiki-mnimi')).text(), /data-youtube="xwNgVae6HNI"/);
  const welcome = await (await get('/posts/kalos-irthate-sti-gortynia')).text();
  assert.match(welcome, /class="byline">Γράφει ο Μιχαήλ Σωτηρίου Μιχαλακόπουλος/);
  assert.match(welcome, /<a href="\/submit">στείλετε στο αρχείο<\/a>/);

  assert.match(home, /creativecommons\.org\/licenses\/by-sa\/4\.0/);
  const profile = await (await get('/posts/simera')).text();
  assert.match(profile, /7\.915/);
  assert.match(profile, /statistics\.gr/);
  assert.match(profile, /<details><summary>Αρχειακή καταγραφή της περιοχής<\/summary>[\s\S]*~9\.000[\s\S]*<\/details>/);
  assert.ok(profile.indexOf('7.915') < profile.indexOf('~9.000'));
  assert.match(await (await get('/privacy')).text(), /Global Privacy Control/);
  const manifest = await (await get('/manifest.webmanifest')).json();
  assert.equal(manifest.id, '/');
  assert.equal(manifest.short_name, 'Ιστορία Γορτυνίας');
  assert.match(home, /name="apple-mobile-web-app-title" content="Ιστορία Γορτυνίας"/);
  assert.match(home, /rel="apple-touch-icon" sizes="180x180" href="\/icons\/history-180\.png\?v=2"/);
  const appleIcon = await get('/icons/history-180.png');
  assert.equal(appleIcon.headers.get('content-type'), 'image/png');
  const appleBytes = Buffer.from(await appleIcon.arrayBuffer());
  assert.equal(appleBytes.readUInt32BE(16), 180);
  assert.equal(appleBytes.readUInt32BE(20), 180);
  for (const [i,size] of [192,512].entries()) {
    assert.equal(manifest.icons[i].sizes, size + 'x' + size);
    assert.equal(manifest.icons[i].src, '/icons/history-' + size + '.png?v=2');
    assert.equal(manifest.icons[i].purpose, 'any maskable');
    const icon = await get(manifest.icons[i].src);
    assert.equal(icon.headers.get('content-type'),'image/png');
    const bytes = Buffer.from(await icon.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16),size);
    assert.equal(bytes.readUInt32BE(20),size);
  }
  const social = await get('/social/simera.png');
  assert.equal(social.status,200);
  const socialBytes = Buffer.from(await social.arrayBuffer());
  assert.equal(socialBytes.readUInt32BE(16),1200);
  assert.equal(socialBytes.readUInt32BE(20),630);
  assert.notDeepEqual(socialBytes, Buffer.from(await (await get('/social/historia.png')).arrayBuffer()));
  assert.match(await (await get('/search?q=' + encodeURIComponent('απογραφη'))).text(), /\/posts\/apografi1834/);
  const sitemap = await (await get('/sitemap.xml')).text();
  const exposedPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]).pathname);
  for (const path of exposedPaths) {
    const page = await get(path);
    assert.equal(page.status, 200, path);
    assert.doesNotMatch(await page.text(), /michelis2023\.github\.io|href="\/original|αρχική έκδοση|αρχικού ιστοτόπου/i, path);
  }
  assert.equal((await fetch(origin + '/healthz', { method:'HEAD' })).status, 200);
  assert.equal((await get('/section/unknown-page')).status, 404);
  assert.equal((await get('/admin/backup')).status,401);
  assert.match(await (await get('/admin')).text(), /name="remember"/);
  assert.equal((await post('/admin/login', { password:secret }, false, 'https://example.com')).status,403);
  const login = await post('/admin/login', { password:secret }, false);
  assert.equal(login.status,303);
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal(login.headers.get('set-cookie').startsWith('__Host-'), production);
  assert.equal(login.headers.get('set-cookie').endsWith('; Secure'), production);
  assert.match(login.headers.get('set-cookie'), /Max-Age=21600/);
  cookie = login.headers.get('set-cookie').split(';')[0];
  const remembered = await post('/admin/login', { password:secret, remember:'yes' });
  assert.equal(remembered.status,303);
  assert.match(remembered.headers.get('set-cookie'), /Max-Age=7776000/);
  assert.equal((await get('/admin/backup', true)).status,401);
  cookie = remembered.headers.get('set-cookie').split(';')[0];
  assert.equal((await get('/admin/traffic')).status, 401);
  async function trafficTotal() {
    const report = await (await get('/admin/traffic', true)).text();
    assert.match(report, /Δημοφιλέστερες δημοσιεύσεις/);
    return Number(report.match(/id="traffic-total">([0-9.]+)</)[1].replaceAll('.', ''));
  }
  const beforeTraffic = await trafficTotal();
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/section/history')).status, 200);
  assert.equal((await get('/posts/theodoros-kolokotronis-limpovisi')).status, 200);
  assert.equal((await get('/', true)).status, 200);
  assert.equal((await fetch(origin + '/', { method:'HEAD' })).status, 200);
  assert.equal((await fetch(origin + '/', { headers:{ 'sec-gpc':'1' } })).status, 200);
  assert.equal((await fetch(origin + '/', { headers:{ dnt:'1' } })).status, 200);
  assert.equal((await get('/not-a-public-page')).status, 404);
  assert.equal(await trafficTotal(), beforeTraffic + 3);
  const homeBefore = await (await get('/')).text();
  const featuredBefore = homeBefore.match(/<section id="featured">[\s\S]*?<\/section>/)?.[0] || '';
  for (const slug of ['to-tsampi-tis-argyrainas', 'theodoros-kolokotronis-limpovisi', 'tripoli-pyrgos-o-dromos-poy-kleinei-kai-i-orimansi-poy-den-orimazei-pote']) {
    assert.ok(featuredBefore.includes('/posts/' + slug), slug);
  }
  assert.ok(homeBefore.indexOf('id="featured"') < homeBefore.indexOf('id="sections"'));
  const preferences = { featured0:'o-syllogos-poy-pethane-siopila', featured1:'', featured2:'' };
  assert.equal((await post('/admin/settings', preferences)).status,303);
  const featuredAfter = (await (await get('/')).text()).match(/<section id="featured">[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(featuredAfter, /href="\/posts\/o-syllogos-poy-pethane-siopila"/);
  assert.doesNotMatch(featuredAfter, /to-tsampi-tis-argyrainas/);
  assert.equal((await post('/admin/settings', { ...preferences, featured1:preferences.featured0 })).status,400);
  const shelf = await (await get('/admin?category=people', true)).text();
  assert.match(shelf, /<option value="people" selected>/);
  assert.match(shelf, /slug=grigorios-e-mnimi-dimitsana/);
  assert.doesNotMatch(shelf, /slug=pausanias-lousios-gortynios/);
  const missingPreviews = await (await get('/admin?category=villages&preview=missing', true)).text();
  assert.match(missingPreviews, /<option value="missing" selected>/);
  assert.match(missingPreviews, /slug=stavrodromio-tropaion-chorio/);
  assert.match(missingPreviews, /href="\/posts\/stavrodromio-tropaion-chorio">Προβολή στο site/);
  assert.doesNotMatch(missingPreviews, /slug=karytaina-chorio/);
  const draft = { slug:'smoke', title:'Δοκιμή', category:'memories', kind:'testimony', body:'**Μαρτυρία** <script>alert(1)</script>', status:'draft', version:'0' };
  assert.equal((await post('/admin/save', draft, false)).status,401);
  assert.equal((await post('/admin/save', draft)).status,303);
  assert.equal((await get('/posts/smoke')).status,404);
  assert.equal((await get('/social/smoke.png')).status,404);
  const preview = await post('/admin/preview', draft);
  const previewHtml = await preview.text();
  assert.match(previewHtml, /<strong>Μαρτυρία<\/strong> &lt;script&gt;/);
  assert.match(previewHtml, /Κάρτα δημοσιεύματος/);
  const scheduled = { ...draft, status:'published', publishAt:'2099-01-01T09:00:00+02:00', version:'1' };
  assert.equal((await post('/admin/save', scheduled)).status,303);
  assert.equal((await get('/posts/smoke')).status,404);
  assert.doesNotMatch(await (await get('/sitemap.xml')).text(), /\/posts\/smoke/);
  assert.equal((await post('/admin/save', scheduled)).status,409);
  const asset = await fetch(origin + '/admin/upload', { method:'POST', headers:{ origin:publicOrigin, cookie, 'Content-Type':'image/png' },
    body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCJ0AAAAASUVORK5CYII=', 'base64') });
  assert.equal(asset.status,201);
  const id = await asset.text();
  assert.equal((await get('/media/' + id)).status,404);
  assert.equal((await get('/media/' + id, true)).status,200);
  const bad = await fetch(origin + '/admin/upload', { method:'POST', headers:{ origin:publicOrigin, cookie, 'Content-Type':'image/png' }, body:'<svg></svg>' });
  assert.equal(bad.status,415);
  const attachments = [];
  for (const [type, content, expected] of [
    ['audio/x-wav', 'RIFF0000WAVE0000', 'audio/wav'],
    ['video/mp4', '0000ftypisom0000', 'video/mp4'],
    ['application/octet-stream', '%PDF-1.4\n%%EOF', 'application/pdf'],
  ]) {
    const uploaded = await fetch(origin + '/admin/upload', { method:'POST',
      headers:{ origin:publicOrigin, cookie, 'Content-Type':type }, body:content });
    assert.equal(uploaded.status,201);
    assert.equal(uploaded.headers.get('x-media-type'),expected);
    attachments.push({ id:await uploaded.text(), content, type:expected });
  }
  const oversized = await fetch(origin + '/admin/upload', { method:'POST',
    headers:{ origin:publicOrigin, cookie, 'Content-Type':'application/pdf' }, body:Buffer.alloc(16 * 1024 * 1024 + 1) });
  assert.equal(oversized.status,413);
  assert.match(await (await get('/admin/media', true)).text(), /Βίντεο MP4 έως 32 MiB/);
  const largeMp4 = Buffer.alloc(32 * 1024 * 1024);
  largeMp4.write('ftyp', 4);
  const uploadVideo = bytes => fetch(origin + '/admin/upload', { method:'POST',
    headers:{ origin:publicOrigin, cookie, 'Content-Type':'video/mp4' }, body:bytes });
  const largeVideo = await uploadVideo(largeMp4);
  assert.equal(largeVideo.status,201);
  const largeId = await largeVideo.text();
  assert.equal((await get('/media/' + largeId)).status,404);
  assert.equal((await uploadVideo(Buffer.concat([largeMp4, Buffer.from([0])]))).status,413);
  const complete = { ...scheduled, publishAt:'', version:'2', cover:id, coverAlt:'Δοκιμαστική φωτογραφία',
    subtitle:'Δοκιμαστικός υπότιτλος', summary:'Σύντομη περιγραφή δοκιμής',
    youtube:'https://youtu.be/dQw4w9WgXcQ?t=5',
    body:'[Πηγή έκδοσης](https://example.org/articles?q=1&year=2026) [1]\n\n' +
      '[[media:' + id + ']]\n\n[[media:' + attachments[1].id + ']]\n\n' +
      '[[youtube:https://youtu.be/xwNgVae6HNI]]\n\nΤέλος του κειμένου.',
    sources:'https://example.org | Εκδοτικός φορέας',
    media:[id + ' Φωτογραφία στο κείμενο', ...attachments.map(file => file.id + ' Δοκιμαστικό συνημμένο')].join('\n') };
  assert.equal((await post('/admin/preview', { ...complete, body:'[[youtube:https://example.org/video]]' })).status,400);
  assert.equal((await post('/admin/preview', { ...complete, body:'[[media:' + largeId + ']]' })).status,400);
  const inlinePreview = await (await post('/admin/preview', complete)).text();
  assert.match(inlinePreview, /Φωτογραφία στο κείμενο[\s\S]*data-youtube="xwNgVae6HNI"[\s\S]*Τέλος του κειμένου/);
  assert.equal((await post('/admin/save', complete)).status,303);
  for (const file of attachments) {
    const url = origin + '/media/' + file.id;
    const head = await fetch(url, { method:'HEAD' });
    assert.equal(head.status,200);
    assert.equal(head.headers.get('content-length'),String(file.content.length));
    assert.equal(head.headers.get('accept-ranges'),'bytes');
    const suffix = await fetch(url, { headers:{ Range:'bytes=-3' } });
    assert.equal(suffix.status,206);
    assert.equal(suffix.headers.get('content-type'),file.type);
    assert.equal(await suffix.text(),file.content.slice(-3));
    const unavailable = await fetch(url, { headers:{ Range:'bytes=900-' } });
    assert.equal(unavailable.status,416);
    assert.equal(unavailable.headers.get('content-range'),'bytes */' + file.content.length);
  }
  const published = await get('/posts/smoke');
  const publishedHtml = await published.text();
  assert.equal(published.status,200);
  assert.match(publishedHtml, /og:image/);
  assert.match(publishedHtml, /property="og:description" content="Δοκιμαστικός υπότιτλος · Σύντομη περιγραφή δοκιμής"/);
  assert.match(publishedHtml, /Δοκιμαστικός υπότιτλος/);
  assert.match(publishedHtml, /data-youtube="dQw4w9WgXcQ"/);
  assert.match(publishedHtml, /<a href="https:\/\/example.org\/articles\?q=1&amp;year=2026">Πηγή έκδοσης<\/a>/);
  assert.match(publishedHtml, /href="#source-1"/);
  assert.match(publishedHtml, /<video controls playsinline preload="metadata"/);
  assert.match(publishedHtml, /property="og:video" content="https?:[^"]+\/media\/[a-f0-9]{32}"/);
  assert.match(publishedHtml, /property="og:video:type" content="video\/mp4"/);
  const compressedHome = await fetch(origin + '/', { headers:{ 'Accept-Encoding':'gzip' } });
  assert.equal(compressedHome.headers.get('content-encoding'), 'gzip');
  assert.match(compressedHome.headers.get('vary'), /Accept-Encoding/);
  assert.match(await compressedHome.text(), /Επιλεγμένες δημοσιεύσεις/);
  const uncompressedHome = await fetch(origin + '/', { headers:{ 'Accept-Encoding':'identity, gzip;q=0' } });
  assert.equal(uncompressedHome.headers.get('content-encoding'), null);
  assert.equal([...publishedHtml.matchAll(/<video controls playsinline preload="metadata"/g)].length, 1);
  assert.match(publishedHtml, /Φωτογραφία στο κείμενο[\s\S]*<video controls[\s\S]*data-youtube="xwNgVae6HNI"[\s\S]*Τέλος του κειμένου/);
  const cards = await (await get('/section/memories')).text();
  assert.match(cards, /class="post-preview"/);
  assert.match(cards, /Δοκιμαστικός υπότιτλος/);
  assert.match(cards, /Σύντομη περιγραφή δοκιμής/);
  assert.match(publishedHtml, /application\/ld\+json/);
  assert.match(await (await get('/rss.xml')).text(), /\/posts\/smoke/);
  assert.equal((await get('/media/' + id)).status,200);
  const copy = await get('/admin/backup', true);
  assert.equal(copy.status,200);
  const directory = await mkdtemp(join(tmpdir(), 'gortynia-test-'));
  const path = join(directory, 'backup.sqlite');
  try {
    await writeFile(path, Buffer.from(await copy.arrayBuffer()));
    const db = new DatabaseSync(path, { readOnly:true });
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions').get().total,0);
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM media').get().total,5);
    } finally { db.close(); }
  } finally { await rm(directory, { recursive:true, force:true }); }
  assert.equal((await post('/admin/restore', { slug:'smoke', version:'1', expected:'3' })).status,303);
  assert.equal((await get('/posts/smoke')).status,404);
  assert.equal((await get('/media/' + id)).status,404);
  assert.equal((await post('/submit', { title:'Ανάμνηση', body:'Ένα κείμενο', permission:'yes' },false)).status,303);
  const admin = await (await get('/admin', true)).text();
  const submission = admin.match(/name="id" value="([a-f0-9]{32})"/)[1];
  assert.equal((await post('/admin/submission', { id:submission })).status,303);
  assert.equal((await get('/posts/submission-' + submission)).status,404);
  assert.match(await (await get('/admin', true)).text(), /Ανάμνηση/);
  assert.equal((await post('/admin/snapshot-create', {})).status,303);
  const snapshots = await (await get('/admin/snapshots', true)).text();
  const snapshot = snapshots.match(/snapshot\?id=(\d{13})/)[1];
  assert.equal((await post('/admin/category', { key:'manuscripts-2', label:'Χειρόγραφα <script>' })).status,303);
  const category = await get('/section/manuscripts-2');
  assert.equal(category.status,200);
  assert.match(await category.text(), /Χειρόγραφα &lt;script&gt;/);
  assert.equal((await post('/admin/snapshot-restore', { id:snapshot })).status,400);
  assert.equal((await post('/admin/snapshot-restore', { id:snapshot, confirm:'yes' })).status,303);
  assert.equal((await get('/section/manuscripts-2')).status,404);
  assert.equal((await get('/posts/apografi1834')).status,200);
  const ownerCookie = cookie;
  const invite = await post('/admin/team/invite', { username:'test-editor', role:'editor' });
  assert.equal(invite.status,200);
  const code = (await invite.text()).match(/<code>([a-f0-9]{64})<\/code>/)[1];
  const memberPassword = 'test-editor-local-password';
  assert.equal((await post('/admin/activate',{ invitation:code, password:memberPassword },false)).status,303);
  assert.equal((await post('/admin/activate',{ invitation:code, password:memberPassword },false)).status,400);
  const memberResponse = await post('/admin/login',{ username:'test-editor', password:memberPassword },false);
  assert.equal(memberResponse.status,303);
  const memberCookie = memberResponse.headers.get('set-cookie').split(';')[0];
  cookie = memberCookie;
  assert.equal((await get('/admin/team',true)).status,403);
  assert.equal((await get('/admin/backup',true)).status,403);
  assert.equal((await get('/admin/edit?slug=historia',true)).status,403);
  const memberForm = await (await get('/admin/edit?category=articles',true)).text();
  assert.match(memberForm, /value="opinion">Άρθρο γνώμης/);
  assert.match(memberForm, /διασταυρωμένα στοιχεία/);
  assert.match(memberForm, /name="kind"[\s\S]*value="article" selected/);
  const memberDraft = { ...draft, slug:'member-workflow', version:'0', category:'articles', kind:'opinion', author:'Δοκιμαστικός συγγραφέας' };
  assert.equal((await post('/admin/save', { ...memberDraft, status:'published' })).status,403);
  assert.equal((await post('/admin/save',memberDraft)).status,303);
  assert.equal((await post('/admin/trash', { slug:'member-workflow', version:'1' })).status,403);
  cookie = ownerCookie;
  assert.equal((await post('/admin/team/role', { username:'test-editor', role:'publisher' })).status,303);
  cookie = memberCookie;
  assert.equal((await post('/admin/save', { ...memberDraft, status:'published', version:'1' })).status,303);
  const memberPublished = await get('/posts/member-workflow');
  assert.equal(memberPublished.status,200);
  const memberPublishedHtml = await memberPublished.text();
  assert.match(memberPublishedHtml, /Γράφει ο Δοκιμαστικός συγγραφέας/);
  assert.match(memberPublishedHtml, /class="opinion-label">Γνώμη/);
  assert.match(await (await get('/section/articles')).text(), /\/posts\/member-workflow/);
  assert.match(await (await get('/admin?q=' + encodeURIComponent('δοκιμαστικος συγγραφεας') + '&status=published',true)).text(), /slug=member-workflow/);
  assert.equal((await post('/admin/trash', { slug:'member-workflow', version:'1' })).status,409);
  assert.equal((await post('/admin/trash', { slug:'member-workflow', version:'2' })).status,303);
  assert.equal((await get('/posts/member-workflow')).status,404);
  assert.doesNotMatch(await (await get('/sitemap.xml')).text(), /member-workflow/);
  assert.match(await (await get('/admin?trash=1',true)).text(), /Κείμενα στον κάδο \(1\)/);
  assert.equal((await post('/admin/untrash', { slug:'member-workflow', version:'3' })).status,303);
  assert.equal((await get('/posts/member-workflow')).status,404);
  assert.match(await (await get('/admin/edit?slug=member-workflow',true)).text(), /value="draft" selected/);
  assert.equal((await get('/admin/team',true)).status,403);
  cookie = ownerCookie;
  assert.equal((await post('/admin/team/revoke', { username:'test-editor', confirm:'yes' })).status,303);
  cookie = memberCookie;
  assert.equal((await get('/admin/edit',true)).status,401);
  cookie = ownerCookie;
  assert.equal((await post('/admin/logout', {})).status,303);
  assert.equal((await get('/admin/backup', true)).status,401);
});

