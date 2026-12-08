// The Recent Jobs widget's Cloudflare Worker. Everything comes from one R2 bucket (env.STORE, config.js BUCKET).
//   {WIDGET_HOST}/{slug}.js                 the embed script (widget-client.js), built from widgets/{slug}/config.json
//   {WIDGET_HOST}/{slug}/...                a customer's job pages, data and photos, until their jobs domain is live
//   {WIDGET_HOST}/{slug}/embed              the same widget on a page of its own, for builders that only allow an iframe
//   {WIDGET_HOST}/{slug}/preview            the private sales preview (widget/mockup.mjs), noindex
//   {WIDGET_HOST}/p/{token}                 the owner's phone tool (post-page.js), token from ops/owner-link.mjs
//   jobs.theirbusiness.com/...              a customer's job pages on their own subdomain (Cloudflare for SaaS, ops/domain.mjs),
//                                           mapped to a slug by _domains/{hostname}.json
// Taken down (ops/takedown.mjs writes _takedown/{slug}): every page and file of that slug answers 410.
// Split out of CallCatcher's preview Worker (build-site/push/worker.js) on 2026-12-08.
import POST_PAGE from './post-page.js';
import { widgetScript } from './widget-client.js';
import { embedPage, indexPage, jobPage, sitemap } from './widget-pages.js';
import { POST_PATH, WIDGET_HOST } from '../config.js';

const BASE = `https://${WIDGET_HOST}`;
const text = (body, status) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname;

    if (host === WIDGET_HOST) {
      if (url.pathname.startsWith(`/${POST_PATH}/`)) return post(request, env, url);
      const m = url.pathname.match(/^\/([a-z0-9-]+)(\.js|\/.*)$/);
      if (!m) return text('Not found', 404);
      return serve(request, env, m[1], m[2], `/${m[1]}`);
    }

    const slug = await customDomainSlug(env, host);
    if (!slug) return text('Not found', 404);
    return serve(request, env, slug, url.pathname, '');
  },
};

/**
 * One customer's file or page. `path` is relative to their root ('.js' for the script); `prefix` is where that root sits on this
 * host ('' on their own jobs domain, '/{slug}' on the widget host), which the pages use for their links.
 */
async function serve(request, env, slug, path, prefix) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return text('Method not allowed', 405);
  if (!/^[a-z0-9-]+$/.test(slug)) return text('Not found', 404);
  if (await env.STORE.head(`_takedown/${slug}`)) return text('This page has been removed.', 410);
  const head = request.method === 'HEAD';
  const cors = { 'access-control-allow-origin': '*' };
  const key = (f) => `widgets/${slug}/${f}`;

  // Their data and files: what the script and the pages read. Photos have a unique name per post, so they can be kept longer.
  const file = path.match(/^\/(jobs\.json|jobs\/[A-Za-z0-9._-]+|logo\.[a-z]+)$/);
  if (file) {
    const obj = await env.STORE.get(key(file[1]));
    if (!obj) return file[1] === 'jobs.json' ? new Response('[]', { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60', ...cors } }) : text('Not found', 404);
    const headers = new Headers(cors);
    obj.writeHttpMetadata(headers);
    headers.set('cache-control', file[1] === 'jobs.json' ? 'public, max-age=60' : 'public, max-age=86400');
    return new Response(head ? null : obj.body, { headers });
  }

  // The sales preview (widget/mockup.mjs): only on the widget host, never indexed, never cached for long (a re-shot replaces it).
  if (prefix && (path === '/preview' || path === '/preview.jpg')) {
    const obj = await env.STORE.get(key(path === '/preview' ? 'preview.html' : 'preview.jpg'));
    if (!obj) return text('Not found', 404);
    const headers = new Headers({ 'cache-control': 'no-cache', 'x-robots-tag': 'noindex' });
    obj.writeHttpMetadata(headers);
    headers.set('cache-control', 'no-cache');
    return new Response(head ? null : obj.body, { headers });
  }

  const cfgObj = await env.STORE.get(key('config.json'));
  if (!cfgObj) return text('Not found', 404);
  const config = await cfgObj.json();

  if (path === '.js') {
    const js = widgetScript({ ...config, slug, base: BASE });
    return new Response(head ? null : js, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300', ...cors } });
  }

  // The same widget on a page of its own, for builders that only allow an iframe. Always on the widget host.
  if (path === '/embed') {
    return new Response(head ? null : embedPage(slug, BASE), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'content-security-policy': 'frame-ancestors *' },
    });
  }

  const jobsObj = await env.STORE.get(key('jobs.json'));
  const jobs = jobsObj ? await jobsObj.json() : [];
  const cfg = { ...config, slug, logo_url: config.logo ? `${prefix}/${config.logo}` : null };
  const html = (body) => new Response(head ? null : body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } });
  if (path === '/sitemap.xml') return new Response(head ? null : sitemap(cfg, jobs), { headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=300' } });
  if (path === '/' || path === '') return html(indexPage(cfg, jobs, { prefix }));
  const job = jobs.find((j) => `/${encodeURIComponent(j.slug)}` === path.replace(/\/$/, ''));
  if (!job) return text('Not found', 404);
  return html(jobPage(cfg, job, jobs, { prefix }));
}

// A customer's jobs domain -> its slug, from _domains/{hostname}.json ({"slug": "..."}); null when unmapped.
async function customDomainSlug(env, host) {
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  const obj = await env.STORE.get(`_domains/${host}.json`);
  if (!obj) return null;
  try {
    return (await obj.json()).slug ?? null;
  } catch {
    return null;
  }
}

// {WIDGET_HOST}/p/{token}: the owner's Recent Jobs tool. _owners/{token}.json (ops/owner-link.mjs) says whose widget it is and
// which neighborhoods and services to offer; an unknown token is a 404.
//   GET  /p/{token}                       the page (post-page.js)
//   GET  /p/{token}/manifest.webmanifest   + /p/{token}/icon.svg, so "Add to Home Screen" opens it like an app
//   POST /p/{token}/api/job               multipart: photo (1-6 JPEGs, shrunk in the browser), area, service, note.
// A job is kept in R2 (_uploads/{slug}/{id}/: the photos and job.json), then forwarded to JOB_WEBHOOK_URL (JOB_WEBHOOK_SECRET in
// the x-widget-secret header), which inserts the job_uploads row that queue.mjs works (jobs/post.mjs). A failed forward
// answers 502 so the owner taps Post again; the copy in R2 is how to find it if they don't.
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_NOTE = 500;
const TRIAL_MAX_JOBS = 3; // a practice link (owner.trial, until the customer pays) takes this many posts
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="#b5532f"/><path d="M70 66a4 4 0 0 1-4 4H30a4 4 0 0 1-4-4V40a4 4 0 0 1 4-4h8l4-6h12l4 6h8a4 4 0 0 1 4 4z" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><circle cx="48" cy="52" r="9" fill="none" stroke="#fff" stroke-width="5"/></svg>';

async function post(request, env, url) {
  const m = url.pathname.slice(POST_PATH.length + 1).match(/^\/([A-Za-z0-9_-]{20,64})(\/.*)?$/);
  if (!m) return text('Not found', 404);
  const [, token, rest = ''] = m;
  const obj = await env.STORE.get(`_owners/${token}.json`);
  if (!obj) return text("This link isn't active. Text us and we'll send you a new one.", 404);
  const owner = await obj.json();
  const root = `/${POST_PATH}/${token}`;
  const private_ = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' };
  const isRead = request.method === 'GET' || request.method === 'HEAD';

  if ((rest === '' || rest === '/') && isRead) {
    // Function replacements: a "$" in a business name must stay a "$", not a replace pattern.
    const info = JSON.stringify({ areas: owner.areas, services: owner.services, site_url: owner.site_url, trial: Boolean(owner.trial), buy_url: owner.buy_url ?? null })
      .replace(/</g, '\\u003c'); // inside a <script>: no "</script>" or "<!--" can close it early
    const html = POST_PAGE
      .replaceAll('__TOKEN__', () => root.slice(1))
      .replaceAll('__BUSINESS__', () => escapeHtml(owner.business))
      .replace('__NOTE_EXAMPLE__', () => escapeHtml(owner.post_note ?? 'e.g. What you did, and anything the photos cannot show.'))
      .replace('__INFO__', () => info);
    return new Response(request.method === 'HEAD' ? null : html, { headers: { 'content-type': 'text/html; charset=utf-8', ...private_ } });
  }
  if (rest === '/manifest.webmanifest' && isRead) {
    return Response.json({
      name: `Recent Jobs · ${owner.business}`,
      short_name: 'Recent Jobs',
      start_url: root,
      scope: root,
      display: 'standalone',
      background_color: '#f7f1ea',
      theme_color: '#b5532f',
      icons: [{ src: `${root}/icon.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    }, { headers: { 'content-type': 'application/manifest+json', ...private_ } });
  }
  if (rest === '/icon.svg' && isRead) return new Response(ICON, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });
  if (rest !== '/api/job') return text('Not found', 404);
  if (request.method !== 'POST') return text('Method not allowed', 405);

  const origin = request.headers.get('origin');
  if (origin && new URL(origin).hostname !== WIDGET_HOST) return text('Forbidden', 403);
  if (await env.STORE.head(`_takedown/${owner.slug}`)) return text('This link is no longer active.', 410);
  if (Number(request.headers.get('content-length') ?? 0) > MAX_PHOTOS * MAX_PHOTO_BYTES + 64_000) return text('Too large', 413);
  let form;
  try {
    form = await request.formData();
  } catch {
    return text('Bad form', 400);
  }
  const photos = form.getAll('photo').filter((p) => typeof p === 'object');
  if (!photos.length) return text('Add at least one photo', 400);
  if (photos.length > MAX_PHOTOS) return text(`At most ${MAX_PHOTOS} photos`, 400);
  const area = String(form.get('area') ?? '');
  if (!owner.areas.some((a) => a.slug === area)) return text('Pick a neighborhood', 400);
  const service = String(form.get('service') ?? '');
  if (service && !owner.services.includes(service)) return text('Unknown service', 400);
  const note = String(form.get('note') ?? '').trim();
  if (note.length > MAX_NOTE) return text(`Note is over ${MAX_NOTE} characters`, 400);
  if (owner.trial) {
    // Each post is a Claude call, so a practice link is capped. One folder per post in R2.
    const sent = (await env.STORE.list({ prefix: `_uploads/${owner.slug}/`, delimiter: '/' })).delimitedPrefixes.length;
    if (sent >= TRIAL_MAX_JOBS) return text(`That's the ${TRIAL_MAX_JOBS} practice posts. Once it's on your website there's no limit.`, 429);
  }

  const bufs = [];
  for (const p of photos) {
    if (p.size > MAX_PHOTO_BYTES) return text('A photo is too large', 413);
    const buf = await p.arrayBuffer();
    const b = new Uint8Array(buf, 0, 3);
    if (b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return text('Photos must be JPEG', 415);
    bufs.push(buf);
  }

  const id = crypto.randomUUID();
  const slug = owner.slug;
  const photo_keys = bufs.map((_, i) => `_uploads/${slug}/${id}/${i + 1}.jpg`);
  await Promise.all(bufs.map((buf, i) => env.STORE.put(photo_keys[i], buf, { httpMetadata: { contentType: 'image/jpeg' } })));
  const job = { id, slug, area, service: service || null, note: note || null, photo_keys, received_at: new Date().toISOString() };
  await env.STORE.put(`_uploads/${slug}/${id}/job.json`, JSON.stringify(job), { httpMetadata: { contentType: 'application/json' } });

  if (!env.JOB_WEBHOOK_URL || !env.JOB_WEBHOOK_SECRET) {
    console.log(JSON.stringify({ kind: 'job_not_forwarded', reason: 'JOB_WEBHOOK_URL or JOB_WEBHOOK_SECRET unset', id, slug }));
    return text('Not set up yet', 503);
  }
  try {
    const res = await fetch(env.JOB_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-widget-secret': env.JOB_WEBHOOK_SECRET },
      body: JSON.stringify({ ...job, business: owner.business }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    console.log(JSON.stringify({ kind: 'job_forward_failed', error: String(e), id, slug }));
    return text('Could not send it', 502);
  }
  return Response.json({ ok: true, id }, { headers: private_ });
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
