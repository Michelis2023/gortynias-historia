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
const markup = { bold:['**','**'], italic:['_','_'], heading:['\n\n## ','\n\n'], list:['\n\n- ','\n\n'], quote:['\n\n> ','\n\n'] };
document.querySelectorAll('[data-format]').forEach(button => button.addEventListener('click', () => {
  const [start,end] = markup[button.dataset.format];
  const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  editor.setRangeText(start + selected + end, editor.selectionStart, editor.selectionEnd, 'end');
  editor.focus();
}));

document.querySelector('[data-upload]')?.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const output = form.querySelector('output');
  const button = form.querySelector('button');
  const file = form.elements.file.files[0];
  if (!file) return;
  button.disabled = true;
  output.textContent = 'Μεταφόρτωση…';
  try {
    const response = await fetch('/admin/upload', { method:'POST', headers:{ 'Content-Type':file.type || 'application/octet-stream' }, body:file });
    if (!response.ok) throw new Error();
    output.textContent = 'Αναγνωριστικό αρχείου ' + await response.text();
    form.reset();
  } catch {
    output.textContent = 'Η μεταφόρτωση απέτυχε. Ελέγξτε τον τύπο και το μέγεθος.';
  } finally { button.disabled = false; }
});

if ('serviceWorker' in navigator && !location.pathname.startsWith('/admin')) navigator.serviceWorker.register('/service-worker.js').catch(() => {});

const map = document.querySelector('[data-map]');
map?.addEventListener('toggle', () => {
  if (!map.open || map.querySelector('iframe')) return;
  const frame = document.createElement('iframe');
  frame.className = 'video';
  frame.title = 'Διαδραστικός χάρτης Δημητσάνας';
  frame.referrerPolicy = 'no-referrer';
  frame.src = 'https://www.openstreetmap.org/export/embed.html?bbox=21.93%2C37.54%2C22.15%2C37.65&layer=mapnik&marker=37.59524%2C22.04025';
  map.append(frame);
});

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
