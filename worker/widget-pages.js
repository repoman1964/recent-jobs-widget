// Recent Jobs widget, Phase 5: the pages a widget customer's jobs get, rendered by the Worker on request from
// widgets/{slug}/config.json and widgets/{slug}/jobs.json (nothing is built or deployed per job).
//   {pages_url}/                 every job, newest first
//   {pages_url}/{job slug}       one job: their logo and name, the photos, the summary, the neighborhood, call and quote buttons, more jobs
//   {pages_url}/sitemap.xml      the job pages, for Google
// pages_url is https://jobs.theirbusiness.com once that domain is live (ops/domain.mjs), else {WIDGET_BASE}/{slug} (config.js).
// `prefix` is where those pages sit on the host serving them: '' on their jobs domain, '/{slug}' on w.callcatcher.site.
// Pages are noindex until config.indexable (publish.mjs --live), so a practice customer's jobs never reach Google.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const jsonLd = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const photoUrl = (prefix, src, thumb) => {
  const path = String(src).replace(/^\//, '');
  return `${prefix}/${thumb ? path.replace(/\.jpe?g$/i, '') + '-640.jpg' : path}`;
};
const telHref = (phone) => `tel:+1${String(phone).replace(/\D/g, '').slice(-10)}`;

const FRESH_DAYS = 60, DAY = 86_400_000;
/** "2 days ago" style label, null past 60 days, same rule as the widget (widget-client.js). */
export function ageLabel(date, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  if (!m) return null;
  const days = Math.round((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / DAY);
  if (days > FRESH_DAYS || days < 0) return null;
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? `${days} days ago` : days < 14 ? 'Last week' : `${Math.floor(days / 7)} weeks ago`;
}

const placeOf = (cfg, j) => j.place || (j.area && cfg.areas?.[j.area]) || null;

function css(cfg) {
  const b = cfg.brand ?? {};
  return `:root{--accent:${b.accent || '#1d4ed8'};--on:${b.on_accent || '#fff'};--link:${b.accent_text || b.accent || '#1d4ed8'};--text:${b.text || '#1f2937'};--bg:${b.bg || '#fff'};--r:${b.radius_px ?? 8}px}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;font-family:${b.font_body || 'system-ui,sans-serif'};color:var(--text);background:var(--bg);line-height:1.55}
h1,h2,h3{font-family:${b.font_heading || b.font_body || 'inherit'};line-height:1.2;margin:0 0 .5em}
a{color:var(--link)}
.wrap{max-width:1100px;margin:0 auto;padding:0 16px}
header.top{border-bottom:1px solid rgba(127,127,127,.25);padding:14px 0}
header.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:1.125rem;color:var(--text);text-decoration:none}
.brand img{max-height:44px;max-width:160px;width:auto}
.btn{display:inline-block;background:var(--accent);color:var(--on);font-weight:700;text-decoration:none;border-radius:var(--r);padding:11px 18px;border:2px solid var(--accent)}
.btn.ghost{background:transparent;color:var(--link);border-color:currentColor}
main{padding:32px 0 56px}
.crumb{font-size:14px;margin-bottom:14px}
.meta{display:flex;flex-wrap:wrap;gap:8px 16px;font-size:14px;opacity:.8;margin-bottom:18px}
.photos{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));margin:20px 0}
.photos figure{margin:0;position:relative}
.photos img{width:100%;height:auto;display:block;border-radius:var(--r);background:rgba(127,127,127,.15)}
.tag{position:absolute;left:10px;bottom:10px;font-size:12px;font-weight:700;background:rgba(0,0,0,.65);color:#fff;border-radius:99px;padding:2px 10px}
.cta{display:flex;flex-wrap:wrap;gap:12px;margin:24px 0}
.grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));padding:0;list-style:none;margin:0}
.card{display:block;text-decoration:none;color:inherit;border:1px solid rgba(127,127,127,.28);border-radius:var(--r);overflow:hidden}
.card:hover,.card:focus-visible{border-color:var(--accent)}
.card .ph{position:relative;aspect-ratio:4/3;background:rgba(127,127,127,.15)}
.card img{width:100%;height:100%;object-fit:cover;display:block}
.ago{position:absolute;left:10px;top:10px;font-size:12px;font-weight:700;background:var(--accent);color:var(--on);border-radius:99px;padding:3px 10px}
.card .bd{padding:14px 16px 16px}.card h3{font-size:1.0625rem;margin:0 0 4px}.card p{margin:0;font-size:13px;opacity:.7}
.more{margin-top:48px}
footer{border-top:1px solid rgba(127,127,127,.25);padding:22px 0;font-size:14px;opacity:.8}`;
}

function shell(cfg, { title, description, canonical, robots, body, ld }) {
  const b = cfg.brand ?? {};
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta name="robots" content="${robots}">
${b.fonts_google_url ? `<link rel="stylesheet" href="${esc(b.fonts_google_url)}">` : ''}
<style>${css(cfg)}</style>
${ld ? `<script type="application/ld+json">${jsonLd(ld)}</script>` : ''}
</head><body>
<header class="top"><div class="wrap">
<a class="brand" href="${esc(cfg.site_url)}">${cfg.logo_url ? `<img src="${esc(cfg.logo_url)}" alt="">` : ''}<span>${esc(cfg.business)}</span></a>
<a class="btn" href="${telHref(cfg.phone)}">Call ${esc(cfg.phone)}</a>
</div></header>
<main><div class="wrap">${body}</div></main>
<footer><div class="wrap">${esc(cfg.business)}${cfg.phone ? ` &middot; ${esc(cfg.phone)}` : ''} &middot; <a href="${esc(cfg.site_url)}">${esc(cfg.site_url.replace(/^https?:\/\//, ''))}</a></div></footer>
</body></html>`;
}

const robotsFor = (cfg) => (cfg.indexable ? 'index,follow' : 'noindex,nofollow');

function card(cfg, prefix, j, now) {
  const ago = ageLabel(j.date, now);
  const place = placeOf(cfg, j);
  return `<li><a class="card" href="${prefix}/${encodeURIComponent(j.slug)}"><div class="ph"><img src="${esc(photoUrl(prefix, j.photos[0].src, true))}" alt="${esc(j.photos[0].alt)}" width="640" height="480" loading="lazy">${ago ? `<span class="ago">${esc(ago)}</span>` : ''}</div><div class="bd"><h3>${esc(j.title)}</h3>${place ? `<p>${esc(place)}</p>` : ''}</div></a></li>`;
}

/** The index of all jobs. */
export function indexPage(cfg, jobs, { prefix, now = new Date() }) {
  const body = `<h1>Recent jobs by ${esc(cfg.business)}</h1>
${jobs.length ? `<ul class="grid">${jobs.map((j) => card(cfg, prefix, j, now)).join('')}</ul>` : '<p>Our newest jobs go up here as we finish them.</p>'}
<div class="cta"><a class="btn" href="${esc(cfg.quote_url || cfg.site_url)}">Get a free quote</a><a class="btn ghost" href="${telHref(cfg.phone)}">Call ${esc(cfg.phone)}</a></div>`;
  return shell(cfg, {
    title: `Recent jobs | ${cfg.business}`,
    description: `Recent work by ${cfg.business}${cfg.areas ? ` around ${Object.values(cfg.areas)[0]}` : ''}.`,
    canonical: `${cfg.pages_url}/`, robots: robotsFor(cfg), body,
  });
}

/** One job's page, with the rest as "More recent jobs". */
export function jobPage(cfg, job, jobs, { prefix, now = new Date() }) {
  const place = placeOf(cfg, job);
  const ago = ageLabel(job.date, now);
  const canonical = `${cfg.pages_url}/${encodeURIComponent(job.slug)}`;
  const photos = job.photos.map((p) => `<figure><img src="${esc(photoUrl(prefix, p.src))}" alt="${esc(p.alt)}" width="1600" height="1200" loading="lazy">${p.role ? `<span class="tag">${p.role === 'before' ? 'Before' : 'After'}</span>` : ''}</figure>`).join('');
  const others = jobs.filter((j) => j.slug !== job.slug).slice(0, 4);
  const body = `<p class="crumb"><a href="${prefix}/">&larr; All recent jobs</a></p>
<h1>${esc(job.title)}</h1>
<div class="meta">${place ? `<span>${esc(place)}</span>` : ''}${job.service ? `<span>${esc(job.service)}</span>` : ''}${ago ? `<span>${esc(ago)}</span>` : ''}</div>
<p>${esc(job.summary)}</p>
<div class="photos">${photos}</div>
<div class="cta"><a class="btn" href="${esc(cfg.quote_url || cfg.site_url)}">Get a free quote</a><a class="btn ghost" href="${telHref(cfg.phone)}">Call ${esc(cfg.phone)}</a></div>
${others.length ? `<section class="more"><h2>More recent jobs</h2><ul class="grid">${others.map((j) => card(cfg, prefix, j, now)).join('')}</ul></section>` : ''}`;
  const ld = [
    {
      '@context': 'https://schema.org', '@type': 'LocalBusiness', name: cfg.business, telephone: cfg.phone, url: cfg.site_url,
      ...(cfg.areas && { areaServed: Object.values(cfg.areas).map((name) => ({ '@type': 'City', name })) }),
    },
    {
      '@context': 'https://schema.org', '@type': 'Article', headline: job.title, description: job.summary, mainEntityOfPage: canonical,
      ...(job.date && { datePublished: job.date }),
      image: job.photos.map((p) => new URL(photoUrl(prefix, p.src), canonical).href),
      author: { '@type': 'Organization', name: cfg.business },
    },
  ];
  return shell(cfg, {
    title: `${job.title}${place ? ` in ${place}` : ''} | ${cfg.business}`,
    description: job.summary.slice(0, 160), canonical, robots: robotsFor(cfg), body, ld,
  });
}

/** sitemap.xml: the index and each job. Empty-ish when not indexable, so nothing is advertised. */
export function sitemap(cfg, jobs) {
  const urls = [`${cfg.pages_url}/`, ...jobs.map((j) => `${cfg.pages_url}/${encodeURIComponent(j.slug)}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
}

/**
 * The widget as a page of its own, for builders that only allow an iframe (Wix "Embed a site", some GoDaddy and Squarespace
 * setups): {base}/{slug}/embed. It loads the same script, opens every link in the parent page, and tells the parent its height
 * (a message {callcatcher: 'height', slug, height}; the iframe snippet in widget/embed.mjs listens for it). Google credits this
 * content to w.callcatcher.site, not to the customer's page.
 */
export function embedPage(slug, base) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<base target="_top">
<title>Recent jobs</title>
<style>html,body{margin:0;background:transparent}</style>
</head><body>
<script src="${esc(base)}/${esc(slug)}.js"></script>
<script>
(function(){
  function send(){ try { parent.postMessage({callcatcher:'height',slug:${JSON.stringify(slug)},height:document.documentElement.scrollHeight},'*'); } catch(e){} }
  addEventListener('load', send); addEventListener('resize', send);
  if (window.ResizeObserver) new ResizeObserver(send).observe(document.documentElement);
  setInterval(send, 1000);
})();
</script>
</body></html>`;
}
