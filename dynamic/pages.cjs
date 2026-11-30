'use strict';

const { sections, kinds } = require('./catalog.cjs');
const title = 'Γορτυνία – Ιστορία, Μνήμη & Πολιτισμός';
const projectCreator = 'Μιχαήλ Σωτηρίου Μιχαλακόπουλος';
const welcomeSlug = 'kalos-irthate-sti-gortynia';
const brandShare = '/images/gortynia-share.png';
const newsletterAction = 'https://api.follow.it/subscription-form/NmVBQ0Q4T3FkZ3o0ZUJBVjVjd014bjlkQitEdm04YkcvbjVTUVQzTG1zbGJCV2s3bENLK09ZcngwdFdkaTJ5dE95ZXVJR1V4Y2o0M0JzdkQvcUI0cnFFdm1MdHNVNFUwMUJ0QlVYclQ4ZjhmWUhnNXZoSjZDNVVPQllTRU5LUDl8NGk1RGpEVVRvMWQzM2xPNmU3UnE4Vk85U2h2ODVKV0xqUS9aTno1eUF4OD0=/8';
const subtitle = 'Ψηφιακή Εγκυκλοπαίδεια και Ιστορικό Αρχείο της Γορτυνίας';
const photo = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/31/%CE%91%CF%81%CF%87%CE%B1%CE%AF%CE%B1_%CE%93%CF%8C%CF%81%CF%84%CF%85%CE%BD%CE%B1_3495.jpg/1280px-%CE%91%CF%81%CF%87%CE%B1%CE%AF%CE%B1_%CE%93%CF%8C%CF%81%CF%84%CF%85%CE%BD%CE%B1_3495.jpg';
const photoSource = 'https://commons.wikimedia.org/wiki/File:%CE%91%CF%81%CF%87%CE%B1%CE%AF%CE%B1_%CE%93%CF%8C%CF%81%CF%84%CF%85%CE%BD%CE%B1_3495.jpg';

function escape(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function repositoryCode(url) {
  const host = url.hostname.replace(/^www\./, '');
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch {}
  const readableDocument = /\.(?:md|markdown|pdf|rst|adoc)\/?$/i.test(path);
  if (['raw.githubusercontent.com', 'raw.github.com', 'gist.githubusercontent.com'].includes(host)) return true;
  if (host === 'github.com') {
    return /^\/[^/]+\/[^/]+\/(?:raw|blame|tree|commit|compare)(?:\/|$)/i.test(path) ||
      (!readableDocument && /^\/[^/]+\/[^/]+\/blob(?:\/|$)/i.test(path));
  }
  if (host === 'gitlab.com') {
    return /\/-\/(?:raw|blame|tree|commit|compare)(?:\/|$)/i.test(path) ||
      (!readableDocument && /\/-\/blob(?:\/|$)/i.test(path));
  }
  if (host === 'bitbucket.org' || host === 'codeberg.org') {
    return /^\/[^/]+\/[^/]+\/(?:raw|blame|commits?)(?:\/|$)/i.test(path) ||
      (!readableDocument && /^\/[^/]+\/[^/]+\/src(?:\/|$)/i.test(path));
  }
  return false;
}

function link(value = '') {
  if (/^\/(?:|submit|(?:posts|section)\/[a-z0-9-]{1,80}|media\/[a-f0-9]{32})$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.hostname === 'michelis2023.github.io' && /^\/gortynias-historia(?:\/|$)/i.test(url.pathname)) return '';
    if (['http:', 'https:'].includes(url.protocol) && !repositoryCode(url)) return url.href;
  } catch {}
  return '';
}

function sourceReference(value) {
  const [url, ...label] = value.split(' | ');
  return { url: link(url.trim()), label: label.join(' | ').trim() };
}

function rich(value = '', sources = [], renderBlock = () => '') {
  function format(text) {
    return escape(text)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/_([^_\n]+)_/g, '<em>$1</em>')
      .replace(/\[([1-9]\d*)\]/g, (marker, number) => sources[Number(number) - 1]?.label
        ? '<sup><a href="#source-' + number + '" aria-label="Πηγή ' + number + '">' + marker + '</a></sup>'
        : marker);
  }
  function inline(text) {
    let html = '';
    let offset = 0;
    for (const match of text.matchAll(/\[([^\]\n]+)\]\((\S+?)\)/g)) {
      html += format(text.slice(offset, match.index));
      const url = link(match[2]);
      html += url ? '<a href="' + escape(url) + '">' + escape(match[1]) + '</a>' : escape(match[1]);
      offset = match.index + match[0].length;
    }
    return html + format(text.slice(offset));
  }
  return value.split(/\r?\n\s*\r?\n/).map(block => {
    const embedded = renderBlock(block);
    if (embedded) return embedded;
    const lines = block.split(/\r?\n/);
    if (lines.every(line => line.startsWith('- '))) {
      return '<ul>' + lines.map(line => '<li>' + inline(line.slice(2)) + '</li>').join('') + '</ul>';
    }
    if (lines.length === 1 && block.startsWith('## ')) return '<h2>' + inline(block.slice(3)) + '</h2>';
    if (lines.length === 1 && block.startsWith('> ')) return '<blockquote>' + inline(block.slice(2)) + '</blockquote>';
    return '<p>' + lines.map(inline).join('<br>') + '</p>';
  }).join('');
}

function layout(content, { origin, path = '/', heading = '', description = subtitle, socialDescription = description, image = brandShare, privatePage = false, schema } = {}) {
  const pageTitle = heading ? heading + ' | ' + title : title;
  const canonical = origin + path;
  const imageUrl = new URL(image, origin).href;
  const tags = privatePage ? '<meta name="robots" content="noindex,nofollow">' :
    '<link rel="canonical" href="' + escape(canonical) + '"><meta name="description" content="' + escape(description) + '">' +
    [['og:title',pageTitle],['og:description',socialDescription],['og:url',canonical],['og:image',imageUrl],['og:image:alt',pageTitle],['og:site_name','Gortynias Historia'],['og:locale','el_GR'],['og:type',schema?.['@type'] === 'Article' ? 'article' : 'website']]
      .concat(image === brandShare ? [['og:image:width','1200'],['og:image:height','630']] : [])
      .map(([name,value]) => '<meta property="' + name + '" content="' + escape(value) + '">').join('') +
    '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="' + escape(pageTitle) +
    '"><meta name="twitter:description" content="' + escape(socialDescription) + '"><meta name="twitter:image" content="' + escape(imageUrl) + '">';
  const structured = schema ? '<script type="application/ld+json">' + JSON.stringify(schema).replace(/</g, '\\u003c') + '</script>' : '';
  return '<!doctype html><html lang="el"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + escape(pageTitle) + '</title>' + tags + structured +
    '<link rel="stylesheet" href="/site.css"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/png" href="/icons/192.png?v=2"><link rel="apple-touch-icon" href="/icons/192.png?v=2"><meta name="theme-color" content="#17372d">' +
    '<link rel="alternate" type="application/rss+xml" href="/rss.xml"><script src="/site.js" defer></script></head><body>' +
    '<a class="skip" href="#main">Μετάβαση στο περιεχόμενο</a><header class="top"><div class="wrap bar"><a class="brand" href="/"><img src="/icons/192.png?v=2" width="46" height="46" alt=""><span>Γορτυνία<small>Gortynias Historia</small></span></a>' +
    '<nav aria-label="Κεντρική πλοήγηση"><details class="section-menu"><summary>Ενότητες</summary><ul id="site-sections">' +
    Object.entries(sections).map(([key,label]) => {
      const href = '/section/' + key;
      return '<li><a href="' + href + '"' + (path === href ? ' aria-current="page"' : '') + '>' + escape(label) + '</a></li>';
    }).join('') + '</ul></details><a class="header-search" href="/search">Αναζήτηση</a></nav>' +
    '<button type="button" data-theme aria-label="Εναλλαγή φωτεινής και σκοτεινής εμφάνισης">◐</button></div></header>' +
    '<main id="main">' + content + '</main><footer><div class="wrap bar"><span>Έμπνευση και δημιουργία <strong>' + escape(projectCreator) + '</strong></span><a href="/#newsletter">Ενημέρωση με email</a><a href="/rss.xml">RSS</a><a href="/privacy">Ιδιωτικότητα</a><a href="/submit">Στείλτε υλικό</a><a href="/admin">Διαχείριση</a></div></footer></body></html>';
}

function previewImage(post) {
  if (post.cover) return { src:'/media/' + post.cover, alt:post.coverAlt };
  const photo = post.media?.find(file => file.type.startsWith('image/'));
  if (photo) return { src:'/media/' + photo.id, alt:photo.label };
  if (post.gallery?.length) return { src:post.gallery[0].src, alt:post.gallery[0].caption };
  if (post.slug === welcomeSlug) return { src:brandShare, alt:'' };
  const youtube = post.youtube || post.body?.match(/(?:^|\n)\[\[youtube:([\w-]{11})\]\]/)?.[1];
  if (youtube) return { src:'https://i.ytimg.com/vi/' + youtube + '/hqdefault.jpg', alt:'' };
  return null;
}

function cardContent(post, preview = false) {
  const video = post.media?.find(file => file.type.startsWith('video/'));
  const image = previewImage(post);
  const thumbnail = image
    ? '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="' + escape(image.src) + '" alt="' + escape(image.alt) + '">'
    : video ? '<video muted playsinline preload="metadata" aria-hidden="true" src="/media/' + video.id + '#t=0.1"></video>' : '';
  const href = '/posts/' + post.slug;
  const overlay = video || post.youtube ? '<span aria-hidden="true">▶ Βίντεο</span>' : '';
  const media = !thumbnail ? '' : preview ? '<div class="post-preview">' + thumbnail + overlay + '</div>' :
    '<a class="post-preview" href="' + href + '" aria-label="' + escape(post.title) + '">' + thumbnail + overlay + '</a>';
  const heading = escape(post.title);
  return media + '<span class="eyebrow">' + escape(sections[post.category]) + '</span><h3>' +
    (preview ? heading : '<a href="' + href + '">' + heading + '</a>') + '</h3>' +
    (post.subtitle ? '<p class="post-subtitle">' + escape(post.subtitle) + '</p>' : '') +
    (post.summary || post.teaser ? '<p>' + escape(post.summary || post.teaser) + '</p>' : '');
}

function previewCard(post) {
  return '<section class="wrap page"><h2>Κάρτα δημοσιεύματος</h2><div class="grid"><article class="card">' +
    cardContent(post, true) + '</article></div></section>';
}

function cards(posts) {
  if (!posts.length) return '<p>Δεν υπάρχουν ακόμη δημοσιευμένες καταχωρίσεις.</p>';
  return '<div class="grid">' + posts.map(post =>
    '<article class="card">' + cardContent(post) + '</article>').join('') + '</div>';
}

const featuredSections = [
  [
    "history",
    "Ιστορία και κληρονομιά",
    "Ένα ταξίδι στους αιώνες",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/10/%CE%91%CF%81%CF%87%CE%B1%CE%AF%CE%B1_%CE%93%CF%8C%CF%81%CF%84%CF%85%CE%BD%CE%B1_3497.jpg/960px-%CE%91%CF%81%CF%87%CE%B1%CE%AF%CE%B1_%CE%93%CF%8C%CF%81%CF%84%CF%85%CE%BD%CE%B1_3497.jpg",
    "Αρχαία Γόρτυνα",
    "https://commons.wikimedia.org/wiki/File:%CE%91%CF%81%CF%87%CE%B1%CE%AF%CE%B1_%CE%93%CF%8C%CF%81%CF%84%CF%85%CE%BD%CE%B1_3497.jpg",
    "C messier",
    "CC BY-SA 4.0",
    "https://creativecommons.org/licenses/by-sa/4.0/"
  ],
  [
    "villages",
    "Τα χωριά μας",
    "Τόποι, άνθρωποι και παραδόσεις",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/3/3e/DimitsanaArkadiasPanoramicView.jpg/1280px-DimitsanaArkadiasPanoramicView.jpg",
    "Πανοραμική άποψη της Δημητσάνας",
    "https://commons.wikimedia.org/wiki/File:DimitsanaArkadiasPanoramicView.jpg",
    "Thanasoulas10",
    "CC0",
    "https://creativecommons.org/publicdomain/zero/1.0/"
  ],
  [
    "memories",
    "Ιστορίες και αναμνήσεις",
    "Οι φωνές του παρελθόντος",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/Lousiosgorge_with-monasteries.jpg/500px-Lousiosgorge_with-monasteries.jpg",
    "Το φαράγγι του Λούσιου",
    "https://commons.wikimedia.org/wiki/File:Lousiosgorge_with-monasteries.jpg",
    "Ulrichstill",
    "CC BY-SA 2.0 DE",
    "https://creativecommons.org/licenses/by-sa/2.0/de/"
  ],
  [
    "archive",
    "Ψηφιακό ιστορικό αρχείο",
    "Τεκμήρια και ιστορικές πηγές",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d7/Dimitsana_library.jpeg/500px-Dimitsana_library.jpeg",
    "Η ιστορική βιβλιοθήκη Δημητσάνας",
    "https://commons.wikimedia.org/wiki/File:Dimitsana_library.jpeg",
    "Sp!ros",
    "CC BY-SA 4.0",
    "https://creativecommons.org/licenses/by-sa/4.0/"
  ]
];

function sectionHighlights() {
  return '<div class="feature-grid">' + featuredSections.map(([key,label,description,url,alt,source,credit,license,licenseUrl]) =>
    '<article class="feature"><a class="feature-link" href="/section/' + key + '"><img loading="lazy" decoding="async" src="' + url +
    '" alt="' + escape(alt) + '"><div class="feature-copy"><h3>' + escape(label) + '</h3><p>' + escape(description) + '</p></div></a>' +
    '<p class="feature-credit"><a href="' + source + '">' + escape(credit) + '</a> · <a href="' + licenseUrl + '">' + license + '</a> · περικοπή προβολής</p></article>'
  ).join('') + '</div>';
}

function latestPosts(posts) {
  if (!posts.length) return cards(posts);
  return '<div class="editorial-posts">' + posts.map(post =>
    '<article class="editorial-post">' + cardContent(post) + '</article>').join('') + '</div>';
}

function newsletterSection(alternative) {
  return '<section id="newsletter" class="newsletter" aria-labelledby="newsletter-title">' +
    '<div><h2 id="newsletter-title">Νέες δημοσιεύσεις στο email σου</h2>' +
    '<p>Λάβε ενημέρωση για νέα άρθρα, δοκίμια και καταχωρίσεις στο αρχείο της Γορτυνίας.</p></div>' +
    '<div><form class="newsletter-form" action="' + escape(newsletterAction) + '" method="post">' +
    '<label for="newsletter-email">Διεύθυνση email</label><div class="newsletter-controls">' +
    '<input id="newsletter-email" name="email" type="email" autocomplete="email" required>' +
    '<button type="submit">Εγγραφή</button></div></form>' +
    '<p class="newsletter-note">Η εγγραφή γίνεται μέσω <a href="https://follow.it">follow.it</a>. ' +
    '<a href="/privacy">Πώς χρησιμοποιείται το email σου</a></p>' +
    (alternative ? '<p class="newsletter-note"><a href="' + escape(alternative) + '">Εναλλακτικός σύνδεσμος εγγραφής</a></p>' : '') +
    '</div></section>';
}

function home(posts, popular, intro, newsletter, welcome, brandStory) {
  return '<section class="hero"><img fetchpriority="high" src="' + photo + '" alt="Ερείπια της αρχαίας Γόρτυνας στην Αρκαδία"><div class="wrap hero-copy">' +
    '<p class="eyebrow">Gortynias Historia</p><h1>Γορτυνία <span>Ιστορία · Μνήμη · Πολιτισμός</span></h1><p class="hero-subtitle">' + subtitle + '</p>' +
    '<p class="motto">Ένας τόπος, αιώνες ιστορίας, ανεξίτηλη μνήμη.</p><a class="button" href="#sections">Εξερευνήστε την εγκυκλοπαίδεια</a></div>' +
    '<div class="credit"><a href="' + photoSource + '">Αρχαία Γόρτυνα Αρκαδίας · C messier</a> <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> · περικοπή προβολής</div></section>' +
    '<div class="wrap page"><p class="intro">' + escape(intro || 'Η ιστορική Γορτυνία της Αρκαδίας πήρε το όνομά της από την αρχαία Γόρτυνα, κοντά στον Λούσιο. Το αρχείο συγκεντρώνει ιστορικά τεκμήρια, τοπικές αφηγήσεις και λογοτεχνία από την περιοχή.') + '</p><p><a href="https://5a.arch.ntua.gr/project/1193/1688">Πηγή για την ονομασία της Γορτυνίας</a></p>' +
    (welcome ? '<p class="welcome-link"><a href="/posts/' + welcomeSlug + '">' + escape(welcome.title) + '</a>' +
      (brandStory ? ' <span>·</span> <a href="/posts/' + brandStory.slug + '">Το γεφύρι στο σήμα μας</a>' : '') + '</p>' : '') +
    '<section id="sections"><h2>Ανακαλύψτε τη Γορτυνία</h2>' + sectionHighlights() + '</section>' +
    '<section><h2>Πρόσφατες δημοσιεύσεις</h2>' + latestPosts(posts) + '</section>' +
    newsletterSection(newsletter) +
    (popular.length ? '<section><h2>Δημοφιλείς καταχωρίσεις</h2>' + cards(popular) + '</section>' : '') + '</div>';
}

function youtubePlayer(id) {
  return '<p><a href="https://www.youtube.com/watch?v=' + id + '">Προβολή στο YouTube</a></p>' +
    '<details data-youtube="' + id + '"><summary>Φόρτωση βίντεο από το YouTube' +
    '<img class="youtube-preview" src="https://i.ytimg.com/vi/' + id + '/hqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer"></summary></details>';
}

function mediaFigure(file) {
  const src = '/media/' + file.id;
  const label = escape(file.label);
  if (file.type.startsWith('image/')) return '<figure><img loading="lazy" src="' + src + '" alt="' + label + '"><figcaption>' + label + '</figcaption></figure>';
  if (file.type.startsWith('audio/')) return '<figure><figcaption>' + label + '</figcaption><audio controls preload="none" src="' + src + '"></audio></figure>';
  if (file.type.startsWith('video/')) return '<figure><video controls playsinline preload="metadata" src="' + src + '"></video><figcaption>' + label + '</figcaption></figure>';
  return '<p><a href="' + src + '" download>' + label + ' (PDF)</a></p>';
}

function article(post, oldHtml, related, origin, preview = false) {
  const url = encodeURIComponent(origin + '/posts/' + post.slug);
  const sources = [post.source, ...(post.sources || [])].filter(Boolean).map(sourceReference).filter(source => source.url);
  const media = new Map((post.media || []).map(file => [file.id, file]));
  const inlineMedia = new Set();
  const body = rich(post.body, sources, block => {
    const marker = block.match(/^\[\[(media|youtube):([\w-]+)\]\]$/);
    if (!marker) return '';
    const [, type, id] = marker;
    if (type === 'youtube' && /^[\w-]{11}$/.test(id)) return youtubePlayer(id);
    const file = type === 'media' && media.get(id);
    if (!file) return '';
    inlineMedia.add(id);
    return mediaFigure(file);
  });
  return '<article class="wrap reading"><p class="eyebrow"><a href="/section/' + post.category + '">' + escape(sections[post.category]) +
    '</a> · ' + kinds[post.kind] + '</p><h1>' + escape(post.title) + '</h1>' +
    (post.subtitle ? '<p class="article-subtitle">' + escape(post.subtitle) + '</p>' : '') +
    (post.author ? '<p class="byline">Γράφει ο ' + escape(post.author) + '</p>' : '') +
    (post.summary ? '<p class="intro">'  + escape(post.summary) + '</p>' : '') +
    (preview ? '<p class="note">Ιδιωτική προεπισκόπηση</p>' : '') +
    (post.legacy ? '<p class="note">Αρχειακό κείμενο. Η τεκμηρίωση των επιμέρους ισχυρισμών βρίσκεται σε εξέλιξη.</p>' : '') +
    (post.cover ? '<img class="cover" src="/media/' + post.cover + '" alt="' + escape(post.coverAlt) + '">' : '') +
    body +
    (oldHtml ? '<div class="legacy">' + oldHtml +
      '<p class="note">Άδεια αρχειακού υλικού <a href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a></p></div>' : '') +
    (post.youtube ? youtubePlayer(post.youtube) : '') +
    (post.gallery?.length ? '<div class="archive-gallery">' + post.gallery.map(item => {
      return '<figure><img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="' + escape(item.src) +
        '" alt="' + escape(item.caption) + '"><figcaption>' + escape(item.caption) +
        (item.sourceUrl ? '<br><a href="' + escape(item.sourceUrl) + '">' + escape(item.credit) + '</a>' : '') + '</figcaption></figure>';
    }).join('') + '</div>' : '') +
    (post.media || []).filter(file => !inlineMedia.has(file.id)).map(mediaFigure).join('') +
    (sources.length ? '<h2>Πηγές</h2><ol>' + sources.map(({ url, label }, index) =>
      '<li id="source-' + (index + 1) + '"><a href="' + escape(url) + '">' +
      escape(label || url) + '</a></li>').join('') + '</ol>' : '') +
    (post.tags?.length ? '<p>' + post.tags.map(tag => '<a class="pill" href="/search?q=' + encodeURIComponent(tag) + '">' + escape(tag) + '</a>').join(' ') + '</p>' : '') +
    (preview ? '' : '<div class="share"><button type="button" data-share>Κοινοποίηση</button><a href="https://www.facebook.com/sharer/sharer.php?u=' + url + '">Facebook</a>' +
      '<a href="fb-messenger://share/?link=' + url + '">Messenger</a><a href="viber://forward?text=' + url + '">Viber</a><a href="https://wa.me/?text=' + url + '">WhatsApp</a></div>') +
    (related.length ? '<section><h2>Σχετικές καταχωρίσεις</h2>' + cards(related) + '</section>' : '') + '</article>';
}

function historicalMap() {
  const places = [
    ['Στεμνίτσα', 37.55610, 22.08310, 'https://mapcarta.com/Stemnitsa'],
    ['Δημητσάνα', 37.59524, 22.04025, 'https://www.geonames.org/263075/dimitsana.html'],
    ['Λαγκάδια', 37.68186, 22.03002, 'https://www.geonames.org/258600/langadhia.html'],
  ];
  return '<p>Επιλέξτε έναν οικισμό για να τον δείτε στον χάρτη ή ανοίξτε τον επίσημο χάρτη του μονοπατιού.</p>' +
    places.map(([name, lat, lon, source]) => {
      const query = new URLSearchParams({
        bbox:[lon - .025, lat - .016, lon + .025, lat + .016].map(value => value.toFixed(5)).join(','),
        layer:'mapnik', marker:lat + ',' + lon,
      });
      const direct = 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lon + '#map=15/' + lat + '/' + lon;
      return '<details class="map" data-map="https://www.openstreetmap.org/export/embed.html?' + escape(query) +
        '" data-map-title="' + name + '"><summary>' + name + '</summary><p><a href="' + escape(direct) +
        '">Άνοιγμα στο OpenStreetMap</a> · <a href="' + source + '">Πηγή συντεταγμένων</a></p></details>';
    }).join('') + '<p><a href="https://menalontrail.eu/xartes/">Επίσημοι χάρτες του Μονοπατιού του Μαινάλου</a></p>';
}

function field(label, name, value, type = 'text', extra = '') {
  return '<label>' + label + '<input name="' + name + '" type="' + type + '" value="' + escape(value) + '" ' + extra + '></label>';
}

function area(label, name, value, extra = '') {
  return '<label>' + label + '<textarea name="' + name + '" ' + extra + '>' + escape(value) + '</textarea></label>';
}

function select(label, name, options, value) {
  return '<label>' + label + '<select name="' + name + '">' + Object.entries(options).map(([key,text]) =>
    '<option value="' + key + '"' + (key === value ? ' selected' : '') + '>' + escape(text) + '</option>').join('') + '</select></label>';
}

function uploadForm(limits, forEditor = false) {
  const mib = 1024 * 1024;
  return '<p>Βίντεο MP4 έως ' + limits.video / mib + ' MiB. JPEG, PNG, WebP, MP3, WAV και PDF έως ' + limits.other / mib + ' MiB.</p>' +
    '<form class="form" data-upload data-limit="' + limits.other + '" data-video-limit="' + limits.video + '"><label>Επιλογή αρχείου' +
    '<input type="file" name="file" required accept=".jpg,.jpeg,.png,.webp,.mp3,.wav,.mp4,.pdf"></label>' +
    '<button>Μεταφόρτωση</button><output aria-live="polite"></output>' +
    (forEditor ? '<div class="toolbar" data-upload-actions hidden>' +
      '<button type="button" data-attach>Προσθήκη στα συνημμένα</button>' +
      '<button type="button" data-insert-media>Εισαγωγή στο κείμενο</button>' +
      '<button type="button" data-cover>Χρήση ως εξώφυλλο</button></div>' : '') + '</form>';
}

function edit(post, revisions, draftsOnly, uploadLimits, saved = false) {
  const slug = post.slug || '';
  return '<div class="wrap page"><p><a href="/admin">Διαχείριση</a></p><h1>' + (slug ? 'Επεξεργασία' : 'Νέα καταχώριση') + '</h1>' +
    (saved ? '<p class="note" role="status">Οι αλλαγές αποθηκεύτηκαν.</p>' : '') +
    '<form method="post" action="/admin/save" class="form editor">' +
    '<input type="hidden" name="version" value="' + (post.version || 0) + '">' +
    field('Αναγνωριστικό URL', 'slug', slug, 'text', 'required pattern="[a-z0-9\\-]{1,80}"' + (slug ? ' readonly' : '')) +
    field('Τίτλος', 'title', post.title, 'text', 'required maxlength="160"') + select('Ενότητα','category',sections,post.category) +
    field('Υπότιτλος (προαιρετικός)', 'subtitle', post.subtitle, 'text', 'maxlength="180"') +
    select('Είδος καταχώρισης','kind',kinds,post.kind) +
    '<p class="note"><strong>Άρθρο</strong> για ενημέρωση, ρεπορτάζ ή παρουσίαση. Δώστε διασταυρωμένα στοιχεία και παραπομπές στις πηγές. ' +
    '<strong>Άρθρο γνώμης</strong> για τη θέση του συγγραφέα σε ένα ζήτημα. Υπογράψτε το κείμενο, εξηγήστε τα επιχειρήματα και διακρίνετε τις εκτιμήσεις από τα γεγονότα. ' +
    '<strong>Δοκίμιο</strong> για εκτενέστερη διερεύνηση ή στοχασμό πάνω σε ένα θέμα.</p>' +
    field('Συγγραφέας (όνομα που εμφανίζεται δημόσια)', 'author', post.author, 'text', 'maxlength="160"') +
    select('Κατάσταση','status',(draftsOnly ? { draft:'Προσχέδιο' } : { draft:'Προσχέδιο', published:'Δημοσιευμένο / προγραμματισμένο' }),post.status) +
    field('Δημοσίευση (ημερομηνία και ώρα με ζώνη ISO 8601, π.χ. 2027-01-10T09:00:00+02:00)', 'publishAt', post.publishAt) +
    area('Περίληψη και περιγραφή SEO', 'summary', post.summary, 'maxlength="320"') +
    '<div class="toolbar" aria-label="Μορφοποίηση">' + Object.entries({ bold:'Έντονα', italic:'Πλάγια', heading:'Επικεφαλίδα', list:'Λίστα', quote:'Παράθεμα', link:'Σύνδεσμος', youtube:'YouTube στο κείμενο' }).map(([key,text]) =>
      '<button type="button" data-format="' + key + '">' + text + '</button>').join('') + '</div>' +
    area('Κείμενο', 'body', post.body, 'id="body-editor" rows="18"') +
    (post.legacy ? '<label><input name="legacy" type="checkbox" checked> Εμφάνιση του αρχειακού κειμένου μαζί με το κείμενο της καταχώρισης</label>' : '') +
    area('Πηγές (σύνδεσμος ανά γραμμή, προαιρετικά «σύνδεσμος | συγγραφέας και τίτλος»)', 'sources', (post.sources || []).join('\n')) +
    field('Ετικέτες, χωρισμένες με κόμμα', 'tags', post.tags?.join(', ')) +
    field('Σύνδεσμος ή κωδικός βίντεο YouTube', 'youtube', post.youtube) +
    field('Αναγνωριστικό εικόνας εξωφύλλου', 'cover', post.cover) +
    field('Περιγραφή εξωφύλλου για αναγνώστες οθόνης', 'coverAlt', post.coverAlt) +
    area('Αρχεία συλλογής (αναγνωριστικό και περιγραφή ανά γραμμή)', 'media', post.media?.map(file => file.id + ' ' + file.label).join('\n')) +
    '<div class="toolbar"><button type="submit">Αποθήκευση</button><button formaction="/admin/preview" formtarget="_blank">Προεπισκόπηση</button></div></form>' +
    (slug ? '<section><h2>Προηγούμενες εκδόσεις</h2>' + revisions.filter(row => row.version !== post.version).map(row =>
      '<form class="inline" method="post" action="/admin/restore"><input type="hidden" name="slug" value="' + slug + '">' +
      '<input type="hidden" name="version" value="' + row.version + '"><input type="hidden" name="expected" value="' + post.version + '">' +
      '<button>Επαναφορά έκδοσης ' + row.version + '</button></form>').join('') + '</section>' : '') +
    '<section class="editor-upload"><h2>Μεταφόρτωση αρχείου για το άρθρο</h2>' +
    uploadForm(uploadLimits, true) + '</section>' +
    '<p><a href="/admin/media" target="_blank" rel="noopener">Βιβλιοθήκη αρχείων και μεταφόρτωση</a></p>' +
    (slug && !draftsOnly ? '<details class="admin-trash"><summary>Μεταφορά στον κάδο</summary>' +
      '<p>Η καταχώριση θα πάψει να εμφανίζεται δημόσια. Από τον κάδο μπορείτε να την επαναφέρετε ως προσχέδιο.</p>' +
      '<form method="post" action="/admin/trash"><input type="hidden" name="slug" value="' + slug + '">' +
      '<input type="hidden" name="version" value="' + post.version + '"><button>Μεταφορά στον κάδο</button></form></details>' : '') + '</div>';
}

module.exports = { title, subtitle, projectCreator, welcomeSlug, historicalMap, escape, link, sourceReference, layout, cards, home, article, previewImage, previewCard, field, area, uploadForm, edit };

