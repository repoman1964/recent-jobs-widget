// {WIDGET_BASE}/p/{token}: the owner's Recent Jobs tool. They add photos of a finished job, pick the neighborhood and the
// service, and post; queue.mjs turns it into a job in their widget (jobs/post.mjs). worker.js fills __TOKEN__ with "p/{token}".
// "Add to Home Screen" makes it open like an app (manifest from worker.js). Photos are shrunk in the browser
// (at most 1600px, JPEG), which keeps uploads small on a phone connection and turns iPhone HEIC into JPEG.
// worker.js fills in __TOKEN__, __BUSINESS__ (HTML-escaped) and __INFO__ (the owner's _owners/{token}.json,
// script-safe). Plain HTML in a JS string so wrangler bundles it; the inline script avoids template literals.
export default `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#b5532f">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Recent Jobs">
<link rel="manifest" href="/__TOKEN__/manifest.webmanifest">
<link rel="icon" href="/__TOKEN__/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/__TOKEN__/icon.svg">
<title>Recent Jobs · __BUSINESS__</title>
<style>
  :root { --bg: #f7f1ea; --card: #fffdf9; --ink: #2b2a27; --muted: #6b655c; --line: #e6dccf; --accent: #b5532f; --accent-ink: #fff; --ok: #2f6b45; --err: #a3341f; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 560px; margin: 0 auto; padding: max(24px, env(safe-area-inset-top)) 16px 48px; }
  .biz { color: var(--muted); font-size: 0.9375rem; margin: 0 0 2px; }
  h1 { font: 700 clamp(1.6rem, 6vw, 2rem)/1.15 Georgia, "Times New Roman", serif; margin: 0 0 20px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 20px 16px; }
  .field { margin: 0 0 18px; }
  label.f { display: block; font-weight: 600; margin: 0 0 6px; }
  .hint { color: var(--muted); font-size: 0.875rem; margin: -2px 0 8px; }
  select, textarea { width: 100%; font: inherit; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; background: #fff; color: var(--ink); }
  select:focus, textarea:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  textarea { min-height: 90px; resize: vertical; }
  .adds { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .add { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 96px; padding: 16px 10px; border: 2px dashed var(--accent); border-radius: 12px; background: #fff; color: var(--accent); font-family: inherit; font-weight: 600; font-size: 1rem; line-height: 1.2; text-align: center; cursor: pointer; }
  .add.camera { border-style: solid; background: var(--accent); color: var(--accent-ink); }
  .add svg { width: 28px; height: 28px; }
  .add:has(input:disabled) { opacity: 0.45; cursor: not-allowed; }
  .thumbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 10px 0 0; }
  .thumb { position: relative; aspect-ratio: 1; border-radius: 10px; overflow: hidden; background: var(--line); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .thumb button { position: absolute; top: 4px; right: 4px; width: 30px; height: 30px; border: 0; border-radius: 50%; background: rgba(0,0,0,.6); color: #fff; font-size: 18px; line-height: 30px; padding: 0; cursor: pointer; }
  .post { width: 100%; font-family: inherit; font-weight: 600; font-size: 1.125rem; line-height: 1; padding: 18px; border: 0; border-radius: 12px; background: var(--accent); color: var(--accent-ink); cursor: pointer; }
  .post:disabled { opacity: 0.6; cursor: wait; }
  .ghost { width: 100%; font-family: inherit; font-weight: 600; font-size: 1rem; line-height: 1; padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: #fff; color: var(--ink); cursor: pointer; margin-top: 10px; }
  .req { color: var(--accent); }
  .msg { padding: 12px 14px; border-radius: 10px; margin: 0 0 16px; }
  .msg.err { background: #fbe9e4; color: var(--err); }
  .done h2 { font: 700 1.5rem/1.2 Georgia, serif; margin: 0 0 8px; color: var(--ok); }
  .done a { color: var(--accent); font-weight: 600; }
  .foot { color: var(--muted); font-size: 0.8125rem; text-align: center; margin: 20px 0 0; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main class="wrap">
  <p class="biz">__BUSINESS__</p>
  <h1>Recent Jobs</h1>
  <p class="msg" id="practice" hidden>This is a practice run. Your post goes on your Recent Jobs page so you can see how it works, and we clear it before the section goes on your website.</p>

  <form class="card" id="job" novalidate>
    <div class="msg err" id="error" role="alert" hidden></div>

    <div class="field">
      <label class="f">Photos of the job <span class="req">*</span></label>
      <p class="hint">Up to 6. Take them now, or pick ones you already took. Finished rooms look best: kitchen, bathroom, floors.</p>
      <div class="adds">
        <!-- capture opens the phone's camera app straight away (one shot per tap); the camera app asks for
             nothing, so the browser needs no camera permission. -->
        <label class="add camera">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          <span id="camera-text">Take a photo</span>
          <input type="file" id="camera" accept="image/*" capture="environment" hidden>
        </label>
        <label class="add">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
          <span>Choose from photos</span>
          <input type="file" id="photos" accept="image/*" multiple hidden>
        </label>
      </div>
      <div class="thumbs" id="thumbs"></div>
    </div>

    <div class="field">
      <label class="f" for="area">Neighborhood <span class="req">*</span></label>
      <select id="area" required><option value="">Choose one</option></select>
    </div>

    <div class="field">
      <label class="f" for="service">Service</label>
      <select id="service"><option value="">Not sure / other</option></select>
    </div>

    <div class="field">
      <label class="f" for="note">Anything to say about it?</label>
      <p class="hint">Optional. A few words is plenty. No customer names or street addresses.</p>
      <textarea id="note" maxlength="500" placeholder="__NOTE_EXAMPLE__"></textarea>
    </div>

    <button type="submit" class="post" id="submit">Post job</button>
  </form>

  <div class="card done" id="done" hidden>
    <h2>Posted.</h2>
    <p id="done-text">It'll be in the Recent Jobs section of your website in a few minutes, with its own page. <a id="site" href="#" target="_blank" rel="noopener">Open your website</a></p>
    <p id="done-trial" hidden>It'll be on your Recent Jobs page in about two minutes. <a id="site-trial" href="#" target="_blank" rel="noopener">Open it</a> and refresh it. That's all it takes after every job. <a id="buy" href="#">Add it to my website</a></p>
    <button type="button" class="ghost" id="again">Post another job</button>
  </div>

  <p class="foot">Tip: add this page to your home screen so it's one tap away after every job.</p>
</main>
<script>
(function () {
  var INFO = __INFO__;
  var MAX = 6, SIDE = 1600, QUALITY = 0.85;
  var shots = [];
  var form = document.getElementById('job');
  var inputs = [document.getElementById('camera'), document.getElementById('photos')];
  var thumbs = document.getElementById('thumbs');
  var err = document.getElementById('error');
  var btn = document.getElementById('submit');

  if (INFO.trial) {
    document.getElementById('practice').hidden = false;
    document.getElementById('done-text').hidden = true;
    document.getElementById('done-trial').hidden = false;
    document.getElementById('site-trial').href = INFO.site_url;
    if (INFO.buy_url) document.getElementById('buy').href = INFO.buy_url; else document.getElementById('buy').hidden = true;
  }
  function option(sel, value, label) { var o = document.createElement('option'); o.value = value; o.textContent = label; sel.appendChild(o); }
  INFO.areas.forEach(function (a) { option(document.getElementById('area'), a.slug, a.name); });
  INFO.services.forEach(function (s) { option(document.getElementById('service'), s, s); });
  document.getElementById('site').href = INFO.site_url;

  function fail(text) { err.textContent = text; err.hidden = false; err.scrollIntoView({ block: 'center' }); }

  // A phone photo, shrunk to at most SIDE px on its long edge, as a JPEG blob. <img> applies the photo's
  // rotation (EXIF), so the canvas copy comes out the right way up.
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('encode')); }, 'image/jpeg', QUALITY);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  function render() {
    thumbs.replaceChildren();
    shots.forEach(function (s, i) {
      var d = document.createElement('div'); d.className = 'thumb';
      var im = document.createElement('img'); im.src = s.url; im.alt = 'Photo ' + (i + 1);
      var x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Remove photo ' + (i + 1));
      x.addEventListener('click', function () { URL.revokeObjectURL(s.url); shots.splice(i, 1); render(); });
      d.appendChild(im); d.appendChild(x); thumbs.appendChild(d);
    });
    document.getElementById('camera-text').textContent = shots.length >= MAX ? MAX + ' photos (the most)' : shots.length ? 'Take another' : 'Take a photo';
    inputs.forEach(function (i) { i.disabled = shots.length >= MAX; });
  }

  inputs.forEach(function (input) { input.addEventListener('change', function () {
    err.hidden = true;
    var files = Array.prototype.slice.call(input.files || []);
    input.value = '';
    var room = MAX - shots.length;
    if (files.length > room) fail('Only ' + MAX + ' photos per job: the first ' + room + ' were added.');
    files.slice(0, room).reduce(function (p, f) {
      return p.then(function () {
        return shrink(f).then(function (b) { shots.push({ blob: b, url: URL.createObjectURL(b) }); render(); },
          function () { fail("One photo couldn't be read. Try taking it again, or pick a different one."); });
      });
    }, Promise.resolve());
  }); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    err.hidden = true;
    if (!shots.length) { fail('Add at least one photo of the job.'); return; }
    var area = document.getElementById('area');
    if (!area.value) { fail('Pick the neighborhood the job was in.'); area.focus(); return; }
    var body = new FormData();
    shots.forEach(function (s, i) { body.append('photo', s.blob, 'photo-' + (i + 1) + '.jpg'); });
    body.append('area', area.value);
    body.append('service', document.getElementById('service').value);
    body.append('note', document.getElementById('note').value.trim());
    btn.disabled = true; btn.textContent = 'Posting...';
    fetch('/__TOKEN__/api/job', { method: 'POST', body: body })
      .then(function (r) { if (!r.ok) return r.text().then(function (t) { var e = new Error(t || ('HTTP ' + r.status)); e.status = r.status; throw e; }); })
      .then(function () {
        form.hidden = true; document.getElementById('done').hidden = false; window.scrollTo(0, 0);
        shots.forEach(function (s) { URL.revokeObjectURL(s.url); }); shots = []; render();
        form.reset();
      })
      .catch(function (x) {
        if (x && x.status === 429) { fail(x.message); return; }
        fail("That didn't go through" + (x && x.message && x.message.length < 120 ? ' (' + x.message + ')' : '') + '. Check your signal and tap Post job again.');
      })
      .then(function () { btn.disabled = false; btn.textContent = 'Post job'; });
  });

  document.getElementById('again').addEventListener('click', function () {
    document.getElementById('done').hidden = true; form.hidden = false; window.scrollTo(0, 0);
  });
})();
</script>
</body>
</html>
`;
