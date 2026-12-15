'use strict';

const theme = document.querySelector('[data-theme]');
try {
  const saved = localStorage.getItem('theme');
  if (saved === 'dark' || saved === 'light') document.documentElement.dataset.theme = saved;
} catch {}
theme?.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark' ||
    (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme:dark)').matches);
  const next = dark ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch {}
});

const sectionMenu = document.querySelector('.section-menu');
if (sectionMenu) {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !sectionMenu.open) return;
    sectionMenu.open = false;
    sectionMenu.querySelector('summary').focus();
  });
  document.addEventListener('click', event => {
    if (sectionMenu.open && !sectionMenu.contains(event.target)) sectionMenu.open = false;
  });
}

const share = document.querySelector('[data-share]');
if (share) {
  share.hidden = !navigator.share && !navigator.clipboard;
  share.addEventListener('click', async () => {
    try {
      if (navigator.share) await navigator.share({ title:document.title, url:location.href });
      else {
        await navigator.clipboard.writeText(location.href);
        share.textContent = 'Ο σύνδεσμος αντιγράφηκε';
      }
    } catch (error) {
      if (error.name !== 'AbortError') share.textContent = 'Αποτυχία κοινοποίησης';
    }
  });
}

const editor = document.querySelector('#body-editor');
function insertBlock(marker, end = editor.selectionEnd) {
  editor.setRangeText('\n\n' + marker + '\n\n', end, end, 'end');
  editor.focus();
}
const markup = { bold:['**','**'], italic:['_','_'], heading:['\n\n## ','\n\n'], list:['\n\n- ','\n\n'], quote:['\n\n> ','\n\n'] };
document.querySelectorAll('[data-format]').forEach(button => button.addEventListener('click', () => {
  if (button.dataset.format === 'youtube') {
    const url = prompt('Σύνδεσμος YouTube ή κωδικός βίντεο')?.trim();
    if (url) insertBlock('[[youtube:' + url + ']]');
    return;
  }
  const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  if (button.dataset.format === 'link') {
    const url = prompt('Διεύθυνση συνδέσμου (https://…)')?.trim();
    if (!url) return;
    editor.setRangeText('[' + (selected || 'Σύνδεσμος') + '](' + url + ')', editor.selectionStart, editor.selectionEnd, 'end');
  } else {
    const [start,end] = markup[button.dataset.format];
    editor.setRangeText(start + selected + end, editor.selectionStart, editor.selectionEnd, 'end');
  }
  editor.focus();
}));

async function sharingImageFile(file, limit) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    return jpeg && jpeg.type === 'image/jpeg' && jpeg.size <= limit
      ? new File([jpeg], file.name.replace(/\.webp$/i, '') + '.jpg', { type:'image/jpeg' })
      : file;
  } finally {
    bitmap.close();
  }
}

const uploadForm = document.querySelector('[data-upload]');
if (uploadForm) {
  const output = uploadForm.querySelector('output');
  const button = uploadForm.querySelector('button');
  const actions = uploadForm.querySelector('[data-upload-actions]');
  const editorForm = document.querySelector('form.editor');
  const coverButton = uploadForm.querySelector('[data-cover]');
  const posterButton = uploadForm.querySelector('[data-video-poster]');
  const attachButton = uploadForm.querySelector('[data-attach]');
  const inlineButton = uploadForm.querySelector('[data-insert-media]');
  let uploaded;
  const errors = {
    401:'Η σύνδεσή σας έληξε. Συνδεθείτε ξανά για να συνεχίσετε.',
    415:'Ο τύπος του αρχείου δεν υποστηρίζεται.',
    429:'Γίνεται ήδη μεταφόρτωση. Δοκιμάστε ξανά σε λίγο.',
    507:'Ο διαθέσιμος χώρος του αρχείου δεν επαρκεί.',
  };

  uploadForm.addEventListener('submit', async event => {
    event.preventDefault();
    const file = uploadForm.elements.file.files[0];
    if (!file) return;
    const isVideo = file.type === 'video/mp4' || /\.mp4$/i.test(file.name);
    const limit = Number(isVideo ? uploadForm.dataset.videoLimit : uploadForm.dataset.limit);
    const tooLarge = 'Το αρχείο υπερβαίνει τα ' + limit / (1024 * 1024) + ' MiB.';
    if (file.size > limit) {
      output.textContent = tooLarge;
      return;
    }
    button.disabled = true;
    if (actions) actions.hidden = true;
    output.textContent = 'Μεταφόρτωση…';
    try {
      const media = file.type === 'image/webp' || /\.webp$/i.test(file.name)
        ? await sharingImageFile(file, limit).catch(() => file)
        : file;
      const response = await fetch('/admin/upload', { method:'POST', headers:{ 'Content-Type':media.type || 'application/octet-stream' }, body:media });
      if (!response.ok) {
        output.textContent = response.status === 413 ? tooLarge : errors[response.status] || 'Η αποθήκευση δεν επιβεβαιώθηκε. Δοκιμάστε ξανά.';
        return;
      }
      const id = (await response.text()).trim();
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid upload ID');
      uploaded = {
        id, title:file.name.replace(/\.[^.]*$/, '').replace(/\s+/g, ' ').trim().slice(0, 240) || 'Συνημμένο αρχείο',
      };
      output.textContent = 'Το αρχείο αποθηκεύτηκε. Αναγνωριστικό ' + id;
      if (actions) {
        actions.hidden = false;
        coverButton.hidden = !response.headers.get('X-Media-Type')?.startsWith('image/');
        posterButton.hidden = response.headers.get('X-Media-Type') !== 'video/mp4';
        attachButton.disabled = false;
        inlineButton.disabled = false;
      }
      uploadForm.reset();
    } catch {
      output.textContent = 'Η σύνδεση διακόπηκε. Ελέγξτε τη βιβλιοθήκη αρχείων πριν δοκιμάσετε ξανά.';
    } finally { button.disabled = false; }
  });

  function attachUpload() {
    const media = editorForm.elements.media;
    if (!media.value.split('\n').some(line => line.trim().startsWith(uploaded.id + ' '))) {
      media.value = [media.value.trim(), uploaded.id + ' ' + uploaded.title].filter(Boolean).join('\n');
    }
    attachButton.disabled = true;
  }

  attachButton?.addEventListener('click', () => {
    attachUpload();
    output.textContent = 'Το αρχείο προστέθηκε στα συνημμένα. Αποθηκεύστε το άρθρο.';
  });

  inlineButton?.addEventListener('click', () => {
    attachUpload();
    insertBlock('[[media:' + uploaded.id + ']]');
    inlineButton.disabled = true;
    output.textContent = 'Το αρχείο προστέθηκε στο κείμενο. Ελέγξτε την προεπισκόπηση.';
  });

  posterButton?.addEventListener('click', async () => {
    const current = uploaded;
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    posterButton.disabled = true;
    button.disabled = true;
    output.textContent = 'Λήψη καρέ από το βίντεο…';
    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Video timed out')), 12000);
        const finish = callback => value => { clearTimeout(timeout); callback(value); };
        const failed = finish(reject);
        video.addEventListener('error', failed, { once:true });
        video.addEventListener('loadeddata', () => {
          const time = Math.min(video.duration / 8, 1);
          if (!Number.isFinite(time) || time <= 0.05) finish(resolve)();
          else {
            video.addEventListener('seeked', finish(resolve), { once:true });
            video.currentTime = time;
          }
        }, { once:true });
        video.src = '/media/' + current.id;
      });
      if (!video.videoWidth || !video.videoHeight) throw new Error('Empty frame');
      const scale = Math.min(1, 1200 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      if (!frame) throw new Error('Frame encoding failed');
      const response = await fetch('/admin/upload', { method:'POST', headers:{ 'Content-Type':'image/jpeg' }, body:frame });
      if (!response.ok) throw new Error('Poster upload failed');
      const id = (await response.text()).trim();
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid image ID');
      editorForm.elements.cover.value = id;
      editorForm.elements.coverAlt.value = ('Στιγμιότυπο από το βίντεο: ' + current.title).slice(0,240);
      output.textContent = 'Το καρέ ορίστηκε ως εξώφυλλο. Αποθηκεύστε το άρθρο.';
    } catch {
      output.textContent = 'Δεν δημιουργήθηκε καρέ. Μπορείτε να μεταφορτώσετε χωριστή φωτογραφία εξωφύλλου.';
    } finally {
      video.removeAttribute('src');
      video.load();
      posterButton.disabled = false;
      button.disabled = false;
    }
  });

  coverButton?.addEventListener('click', () => {
    editorForm.elements.cover.value = uploaded.id;
    editorForm.elements.coverAlt.value = uploaded.title;
    editorForm.elements.coverAlt.focus();
    output.textContent = 'Το εξώφυλλο προστέθηκε. Ελέγξτε την περιγραφή και αποθηκεύστε το άρθρο.';
  });
}

if ('serviceWorker' in navigator && !location.pathname.startsWith('/admin')) navigator.serviceWorker.register('/service-worker.js').catch(() => {});

document.querySelectorAll('[data-map]').forEach(map => map.addEventListener('toggle', () => {
  if (!map.open || map.querySelector('iframe')) return;
  const frame = document.createElement('iframe');
  frame.className = 'video';
  frame.title = 'Διαδραστικός χάρτης: ' + map.dataset.mapTitle;
  frame.referrerPolicy = 'no-referrer';
  frame.src = map.dataset.map;
  map.append(frame);
}));

document.querySelectorAll('[data-youtube]').forEach(video => video.addEventListener('toggle', () => {
  if (!video.open || video.querySelector('iframe')) return;
  const frame = document.createElement('iframe');
  frame.className = 'video';
  frame.title = 'Βίντεο YouTube';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.src = 'https://www.youtube-nocookie.com/embed/' + video.dataset.youtube;
  frame.allowFullscreen = true;
  video.append(frame);
}));


const readingSize = document.querySelector('[data-reading-size]');
if (readingSize) {
  const articleText = document.getElementById(readingSize.getAttribute('aria-controls'));
  const storageKey = 'reading-font-size';
  const sizes = Array.from(readingSize.options, option => option.value);
  try {
    const savedSize = localStorage.getItem(storageKey);
    if (sizes.includes(savedSize)) readingSize.value = savedSize;
  } catch { /* The preference still works when storage is disabled. */ }
  articleText.dataset.readingSize = readingSize.value;
  readingSize.addEventListener('change', () => {
    articleText.dataset.readingSize = readingSize.value;
    try { localStorage.setItem(storageKey, readingSize.value); } catch { /* Storage is optional. */ }
  });
  readingSize.closest('label').hidden = false;
}

(() => {
  const regions = 'article.reading';
  const selector = 'img';
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;

  const prepared = new WeakSet();
  const photoControls = new WeakMap();
  let dialog;
  let content;
  let close;
  let trigger;
  let navigation, previous, next, counter;
  let photos = [];
  let photoIndex = 0;
  let gesture;

  function showPhoto(step = 0) {
    if (!photos.length) return;
    const target = photoIndex + step;
    if (target < 0 || target >= photos.length) return;
    photoIndex = target;
    const photo = photos[photoIndex];
    const control = photoControls.get(photo);
    const enlarged = new Image();
    enlarged.src = control instanceof HTMLAnchorElement ? control.href : photo.src || photo.currentSrc;
    enlarged.alt = photo.alt;
    enlarged.referrerPolicy = photo.referrerPolicy;
    enlarged.draggable = false;
    enlarged.className = 'reader-media-slide';
    content.replaceChildren(enlarged);
    counter.textContent = (photoIndex + 1) + ' / ' + photos.length;
    previous.setAttribute('aria-disabled', String(photoIndex === 0));
    next.setAttribute('aria-disabled', String(photoIndex === photos.length - 1));
  }

  function galleryButton(text, label, step) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reader-media-step';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => showPhoto(step));
    return button;
  }

  function open(media, control) {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'reader-media-dialog';
      dialog.setAttribute('aria-label', 'Μεγάλη προβολή πολυμέσων');
      close = document.createElement('button');
      close.type = 'button';
      close.className = 'reader-media-close';
      close.textContent = 'Κλείσιμο';
      close.addEventListener('click', () => dialog.close());
      content = document.createElement('div');
      content.className = 'reader-media-content';
      navigation = document.createElement('div');
      navigation.className = 'reader-media-navigation';
      navigation.setAttribute('role', 'group');
      navigation.setAttribute('aria-label', 'Πλοήγηση φωτογραφιών');
      previous = galleryButton('←', 'Προηγούμενη φωτογραφία', -1);
      next = galleryButton('→', 'Επόμενη φωτογραφία', 1);
      counter = document.createElement('span');
      counter.setAttribute('aria-live', 'polite');
      navigation.append(previous, counter, next);
      dialog.append(close, content, navigation);
      dialog.addEventListener('keydown', event => {
        if (photos.length < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        showPhoto(event.key === 'ArrowLeft' ? -1 : 1);
      });
      content.addEventListener('pointerdown', event => {
        if (photos.length < 2 || !event.isPrimary || event.button !== 0 ||
            !event.target.matches('.reader-media-slide')) return;
        gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
        content.setPointerCapture(event.pointerId);
      });
      content.addEventListener('pointerup', event => {
        if (gesture?.id !== event.pointerId) return;
        const dx = event.clientX - gesture.x;
        const dy = event.clientY - gesture.y;
        gesture = undefined;
        if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.25) showPhoto(dx < 0 ? 1 : -1);
      });
      content.addEventListener('pointercancel', () => { gesture = undefined; });
      document.body.append(dialog);
      dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
      });
      dialog.addEventListener('close', () => {
        content.replaceChildren();
        photos = [];
        gesture = undefined;
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        trigger = undefined;
      });
    }
    photos = [...media.closest(regions).querySelectorAll('img')].filter(photo => photoControls.has(photo));
    photoIndex = photos.indexOf(media);
    navigation.hidden = photos.length < 2;
    showPhoto();
    trigger = control;
    dialog.showModal();
    close.focus();
  }

  function prepare(media) {
    if (prepared.has(media) || !media.closest(regions) || media.closest('.card, button, .reader-media-dialog')) return;
    if (!media.getAttribute('src')) return;
    const link = media.closest('a[href]');
    if (link && link.href !== media.src && !/\.(?:avif|gif|jpe?g|png|webp)(?:[?#]|$)/i.test(link.href)) return;
    const control = link || media;
    photoControls.set(media, control);
    control.classList.add('reader-media-zoom');
    control.setAttribute('aria-haspopup', 'dialog');
    control.setAttribute('aria-label', ['Μεγέθυνση φωτογραφίας', media.alt].filter(Boolean).join(' — '));
    if (!link) {
      control.tabIndex = 0;
      control.setAttribute('role', 'button');
      control.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open(media, control);
      });
    }
    control.addEventListener('click', event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(media, control);
    });
    prepared.add(media);
  }

  function scan(node) {
    if (!(node instanceof Element) || node.closest('.reader-media-dialog')) return;
    if (node.matches(selector)) prepare(node);
    node.querySelectorAll(selector).forEach(prepare);
  }

  scan(document.body);
  new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(scan);
  }).observe(document.body, { childList: true, subtree: true });
})();

(() => {
  const selector = '[data-reader-video-slide]';
  const initialized = new WeakSet();
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;

  function stopInline(slide) {
    slide.querySelector('video')?.pause();
    slide.querySelector('iframe')?.remove();
    const embed = slide.querySelector('[data-video-embed]');
    if (embed) embed.hidden = false;
    const youtube = slide.querySelector('details[data-youtube]');
    if (youtube) youtube.open = false;
  }

  function button(text, label = text) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.setAttribute('aria-label', label);
    return control;
  }

  function setup(first) {
    if (initialized.has(first) || first.previousElementSibling?.matches(selector)) return;
    const slides = [];
    for (let item = first; item?.matches(selector); item = item.nextElementSibling) slides.push(item);
    if (slides.length < 2) return;
    slides.forEach(item => initialized.add(item));

    const dialog = document.createElement('dialog');
    dialog.className = 'reader-video-fullscreen';
    dialog.setAttribute('aria-label', 'Βίντεο σε πλήρη οθόνη');
    const close = button('Κλείσιμο');
    close.className = 'reader-video-close';
    const stage = document.createElement('div');
    stage.className = 'reader-video-stage';
    const navigation = document.createElement('div');
    navigation.className = 'reader-video-navigation';
    navigation.setAttribute('role', 'group');
    navigation.setAttribute('aria-label', 'Πλοήγηση βίντεο');
    const previous = button('←', 'Προηγούμενο βίντεο');
    const next = button('→', 'Επόμενο βίντεο');
    const position = document.createElement('span');
    position.className = 'reader-video-position';
    position.setAttribute('aria-live', 'polite');
    position.title = 'Σύρετε αριστερά ή δεξιά για αλλαγή βίντεο';
    navigation.append(previous, position, next);
    dialog.append(close, stage, navigation);

    const times = new WeakMap();
    let active = 0;
    let trigger;
    let gesture;

    function clearPlayer() {
      const current = stage.querySelector('video');
      if (current) {
        times.set(slides[active], current.currentTime);
        current.pause();
      }
      stage.replaceChildren();
    }

    function show(index, resume = false) {
      if (index < 0 || index >= slides.length) return;
      clearPlayer();
      active = index;
      const slide = slides[index];
      const original = slide.querySelector('video[controls]');
      const embedded = slide.querySelector('[data-video-embed]')?.dataset.videoEmbed;
      const youtube = slide.querySelector('[data-youtube]')?.dataset.youtube;
      const frame = slide.querySelector('iframe');
      const address = embedded || frame?.src || (youtube ? 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(youtube) : '');
      stopInline(slide);

      if (original) {
        const video = original.cloneNode(true);
        video.removeAttribute('id');
        video.removeAttribute('autoplay');
        video.playsInline = true;
        video.preload = 'metadata';
        const time = times.get(slide) ?? original.currentTime;
        if (time > 0) video.addEventListener('loadedmetadata', () => {
          if (time < video.duration) video.currentTime = time;
        }, { once: true });
        stage.append(video);
        if (resume) video.play().catch(() => {});
      } else if (address) {
        const player = document.createElement('iframe');
        player.src = address;
        player.title = frame?.title || 'Βίντεο ' + (index + 1);
        player.allow = 'encrypted-media; picture-in-picture; fullscreen';
        player.allowFullscreen = true;
        player.referrerPolicy = 'strict-origin-when-cross-origin';
        stage.append(player);
      }
      position.textContent = 'Βίντεο ' + (index + 1) + ' / ' + slides.length;
      previous.setAttribute('aria-disabled', String(index === 0));
      next.setAttribute('aria-disabled', String(index === slides.length - 1));
    }

    function finish() {
      if (document.fullscreenElement === dialog) document.exitFullscreen().catch(() => {});
      dialog.close();
    }

    close.addEventListener('click', finish);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish();
    });
    dialog.addEventListener('close', () => {
      clearPlayer();
      gesture = undefined;
      dialog.remove();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
    previous.addEventListener('click', () => show(active - 1));
    next.addEventListener('click', () => show(active + 1));
    dialog.addEventListener('keydown', event => {
      if (event.target.closest('video, iframe') || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
      event.preventDefault();
      show(active + (event.key === 'ArrowLeft' ? -1 : 1));
    });

    position.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
      position.setPointerCapture(event.pointerId);
    });
    position.addEventListener('pointerup', event => {
      if (gesture?.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      gesture = undefined;
      if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.25) show(active + (dx < 0 ? 1 : -1));
    });
    position.addEventListener('pointercancel', () => { gesture = undefined; });

    slides.forEach((slide, index) => {
      const open = button('Πλήρης οθόνη', 'Πλήρης οθόνη για το βίντεο ' + (index + 1));
      open.className = 'reader-video-open';
      open.setAttribute('aria-haspopup', 'dialog');
      open.addEventListener('click', () => {
        trigger = open;
        const original = slide.querySelector('video');
        const resume = original && !original.paused;
        if (resume) times.set(slide, original.currentTime);
        slides.filter(item => item !== slide).forEach(stopInline);
        document.body.append(dialog);
        dialog.showModal();
        show(index, resume);
        close.focus();
        dialog.requestFullscreen?.().catch(() => {});
      });
      slide.append(open);
    });
  }

  function scan(node) {
    if (!(node instanceof Element) || node.closest('.reader-video-fullscreen')) return;
    if (node.matches(selector)) setup(node);
    node.querySelectorAll(selector).forEach(setup);
  }

  scan(document.body);
  new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(scan);
  }).observe(document.body, { childList: true, subtree: true });
})();
