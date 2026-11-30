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

const uploadForm = document.querySelector('[data-upload]');
if (uploadForm) {
  const output = uploadForm.querySelector('output');
  const button = uploadForm.querySelector('button');
  const actions = uploadForm.querySelector('[data-upload-actions]');
  const editorForm = document.querySelector('form.editor');
  const coverButton = uploadForm.querySelector('[data-cover]');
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
      const response = await fetch('/admin/upload', { method:'POST', headers:{ 'Content-Type':file.type || 'application/octet-stream' }, body:file });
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

