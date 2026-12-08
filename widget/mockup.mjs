// The screenshot opener. A headless browser loads the prospect's public homepage, the widget is
// added to that local copy only, and one tall DESKTOP shot (1366 wide) is taken from the top of their homepage down through the
// widget. Their real site is never touched and no copy of it is hosted. Desktop only; no mobile mockups (decided 2026-12-04).
//
// Real photos only: the cards use the niche's example jobs (niches/{niche}/example/jobs.json and images/), each with
// a "Sample" label. A niche with no example job photos is refused, never filled with grey boxes. Pages behind a bot check are
// refused too (nothing is bypassed): do those by hand.
//
// Steps: load and scroll the page so lazy content loads -> hide floating things (chat bubbles, cookie bars, sticky quote
// bars) -> find the hero and put the widget right after it, picked by where things sit on screen, not their order in the code
// -> shoot from the top down through the widget. When the widget lands wrong (Wix and other grid layouts: not full width), cut
// their page below the hero and splice a separately shot widget image in (method "stitched").
//
// Then it writes a private preview page, {WIDGET_BASE}/{slug}/preview (noindex), with the shot, a "Try the Recent Jobs
// tool" button (the practice link) and the buy button, unless --no-upload. Look at every shot before it is sent: roughly 1 in 4
// needs a tweak, usually the cut point (--cut <px> forces it).
//
// Needs work/{slug}/widget.json (setup.mjs) and brand.json (brand.mjs).
// Usage: node widget/mockup.mjs --slug <slug> [--cut <px>] [--stitch] [--no-upload] [--local]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { cliArgs, db, loadEnv, niche, readJson, widgetPaymentLink, workDir, writeJson } from '../lib.mjs';
import { putFiles } from '../r2.mjs';
import { widgetScript } from '../worker/widget-client.js';
import { WIDGET_BASE, ownerUrl } from '../config.js';
import { BOT_CHECK, chromePath } from './brand.mjs';
import { buildConfig } from './publish.mjs';

export const WIDTH = 1366;
const FAKE = 'https://mockup.callcatcher.invalid';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

/** The niche's example jobs as sample jobs for this customer: their areas, dated a few days back so the badges show. */
export function sampleJobs(example, widget, today = new Date()) {
  const ago = [2, 5, 9, 13];
  return example.filter((j) => j.photos?.length).slice(0, 4).map((j, i) => {
    const { place, source, ...rest } = j;
    const area = widget.areas[i % widget.areas.length];
    return {
      ...rest,
      area: area.slug,
      date: new Date(today.getTime() - ago[i] * 86_400_000).toISOString().slice(0, 10),
      photos: j.photos.map((p) => ({ ...p, src: `jobs/${basename(p.src).replace(/\.\w+$/, '')}.jpg` })),
      source: 'owner',
    };
  });
}

// ---- in the page ------------------------------------------------------------------------------------------------------

/** Hide what floats over the page: fixed or sticky things that are not a top bar, and chat launchers. Returns how many. */
function hideFloaters(width) {
  let n = 0;
  const kill = (e) => { e.style.setProperty('display', 'none', 'important'); n++; };
  for (const e of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(e);
    if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
    const r = e.getBoundingClientRect();
    const topBar = r.top <= 10 && r.width >= width * 0.8 && r.height <= 160;
    if (!topBar) kill(e);
  }
  for (const e of document.querySelectorAll('iframe[src*="chat"], iframe[title*="chat" i], [id*="hubspot-messages"], [id*="intercom"], [class*="intercom"], [id*="tawk"], [id*="drift"], [id*="wixchat" i], [class*="chat-widget" i], [id*="cookie" i], [class*="cookie-banner" i], [class*="wsite-chat" i], [class*="godaddy-chat" i]')) { if (e.style.display !== 'none') kill(e); }
  return n;
}

/** Where the hero ends and what its parent is: the section list of the page, then the first tall section that reaches below the fold. */
function findHero() {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.height > 40 && r.width > 0 && getComputedStyle(e).display !== 'none'; };
  const real = (e) => !/^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE)$/.test(e.tagName) && vis(e);
  const abs = (e) => { const r = e.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY, height: r.height }; };
  // Walk down: a wrapper holding the whole page (one tall child, or one that fills most of it) is not the hero, its first section is.
  let c = document.body, hero = null;
  for (let i = 0; i < 10; i++) {
    const kids = [...c.children].filter(real);
    if (!kids.length) break;
    const cand = kids.find((e) => { const a = abs(e); return a.height >= 250 && a.bottom > 450; }) ?? kids[0];
    const inner = [...cand.children].filter(real);
    hero = cand;
    if (abs(cand).height > 1100 && inner.length >= 1) { c = cand; continue; }
    break;
  }
  if (!hero) return null;
  hero.setAttribute('data-cc-hero', '1');
  return { bottom: Math.round(abs(hero).bottom), tag: hero.tagName.toLowerCase() };
}

/** Put the mount point right after the hero, and say whether the widget would sit full width below it. */
function mountAfterHero() {
  const hero = document.querySelector('[data-cc-hero]');
  const d = document.createElement('div');
  d.id = 'callcatcher-jobs';
  hero.after(d);
  return true;
}

function widgetRect() {
  const h = document.getElementById('callcatcher-jobs');
  const sec = h?.shadowRoot?.querySelector('.w');
  if (!sec) return null;
  const r = sec.getBoundingClientRect();
  return { left: r.left, width: r.width, top: r.top + scrollY, bottom: r.bottom + scrollY };
}

// ---- running ----------------------------------------------------------------------------------------------------------

/** Route the widget's data and photos so the page needs no network for them. */
async function serveSamples(context, jobs, imageDir) {
  await context.route(`${FAKE}/**`, (route) => {
    const u = new URL(route.request().url());
    const cors = { 'access-control-allow-origin': '*' };
    if (u.pathname.endsWith('/jobs.json')) return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(jobs) });
    const name = basename(u.pathname).replace(/-640\.jpg$/, '').replace(/\.jpg$/, '');
    const file = join(imageDir, `${name}.webp`);
    if (!existsSync(file)) return route.fulfill({ status: 404, headers: cors, body: '' });
    return route.fulfill({ status: 200, contentType: 'image/webp', headers: cors, body: readFileSync(file) });
  });
}

/** Wait for the widget's cards, then load every photo now: lazy images below the fold would otherwise never load for a screenshot. */
async function widgetLoaded(page) {
  await page.waitForFunction(() => document.getElementById('callcatcher-jobs')?.shadowRoot?.querySelectorAll('img').length > 0, null, { timeout: 15000 });
  await page.evaluate(() => document.getElementById('callcatcher-jobs').shadowRoot.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }));
  await page.waitForFunction(() => [...document.getElementById('callcatcher-jobs').shadowRoot.querySelectorAll('img')].every((i) => i.complete), null, { timeout: 15000 });
}

async function shootWidgetAlone(browser, config, jobs, imageDir, bg) {
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 900 }, bypassCSP: true });
  await serveSamples(ctx, jobs, imageDir);
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0;background:${bg}"></body></html>`);
  await page.evaluate(widgetScript(config));
  await widgetLoaded(page);
  await page.waitForTimeout(300);
  const buf = await page.locator('#callcatcher-jobs').screenshot();
  await ctx.close();
  return buf;
}

/** Make the mockup for one customer. Returns { file, method, heroBottom, widgetBottom }. */
export async function makeMockup(slug, { cut, forceStitch = false } = {}) {
  const dir = workDir(slug);
  const widget = readJson(join(dir, 'widget.json'));
  if (!existsSync(join(dir, 'brand.json'))) throw new Error(`No work/${slug}/brand.json: run widget/brand.mjs --slug ${slug} first.`);
  const brand = readJson(join(dir, 'brand.json'));
  const n = niche(widget.niche);
  const example = existsSync(n.example) ? readJson(n.example) : [];
  const imageDir = n.images;
  const jobs = sampleJobs(example, widget);
  if (!jobs.length || !jobs.every((j) => j.photos.every((p) => existsSync(join(imageDir, `${basename(p.src, '.jpg')}.webp`))))) {
    throw new Error(`The ${n.name} niche has no example job photos (niches/${n.name}/example/jobs.json + images/). No mockup without real photos: add a set first.`);
  }
  const config = { ...buildConfig(widget, brand), slug, base: FAKE, pages_url: null, sample: true };

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 900 }, userAgent: UA, bypassCSP: true });
    await serveSamples(ctx, jobs, imageDir);
    const page = await ctx.newPage();
    await page.goto(widget.site_url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    const gate = await page.evaluate(() => `${document.title} ${document.body?.innerText?.slice(0, 600) ?? ''}`);
    if (BOT_CHECK.test(gate)) throw new Error('the page is behind a bot check (not bypassed): do this one by hand, or skip it');
    // Scroll so lazy content loads, then back to the top.
    await page.evaluate(async () => { const h = Math.min(document.documentElement.scrollHeight, 6000); for (let y = 0; y < h; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 100)); } scrollTo(0, 0); });
    await page.waitForTimeout(600);
    await page.evaluate(hideFloaters, WIDTH);
    const hero = await page.evaluate(findHero);
    if (!hero) throw new Error('could not find the hero section on this page');
    const heroBottom = cut ?? hero.bottom;

    // Their page down to the hero, as it is, for the stitched version.
    const topShot = await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: WIDTH, height: heroBottom } });

    await page.evaluate(mountAfterHero);
    await page.evaluate(widgetScript(config));
    await widgetLoaded(page);
    await page.waitForTimeout(400);
    const rect = await page.evaluate(widgetRect);
    const fits = rect && rect.width >= WIDTH * 0.85 && rect.left <= WIDTH * 0.08 && rect.top >= hero.bottom - 8 && rect.top <= hero.bottom + 40;

    const out = join(dir, 'mockup');
    mkdirSync(out, { recursive: true });
    const file = join(out, 'desktop.jpg');
    let method, widgetBottom;
    if (fits && !forceStitch && cut == null) {
      method = 'inserted';
      widgetBottom = Math.round(rect.bottom);
      const buf = await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: WIDTH, height: widgetBottom } });
      await sharp(buf).jpeg({ quality: 88 }).toFile(file);
    } else {
      method = 'stitched';
      const wbuf = await shootWidgetAlone(browser, config, jobs, imageDir, brand.bg ?? '#ffffff');
      const wm = await sharp(wbuf).metadata();
      await sharp({ create: { width: WIDTH, height: heroBottom + wm.height, channels: 3, background: brand.bg ?? '#ffffff' } })
        .composite([{ input: topShot, top: 0, left: 0 }, { input: wbuf, top: heroBottom, left: Math.round((WIDTH - wm.width) / 2) }])
        .jpeg({ quality: 88 }).toFile(file);
      widgetBottom = heroBottom + wm.height;
    }
    const meta = { method, hero_bottom: heroBottom, hero_tag: hero.tag, widget_bottom: widgetBottom, widget_rect: rect, site_url: widget.site_url, made_at: new Date().toISOString() };
    writeJson(join(out, 'meta.json'), meta);
    return { file, ...meta };
  } finally {
    await browser.close();
  }
}

// ---- the private preview page -----------------------------------------------------------------------------------------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** {WIDGET_BASE}/{slug}/preview: the shot, the practice link and the buy button. noindex. */
export function previewPage({ business, siteUrl, practiceUrl, buyUrl }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Recent Jobs for ${esc(business)}</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937;background:#f6f7f9;line-height:1.5}
.w{max-width:1100px;margin:0 auto;padding:28px 16px 56px}
h1{font-size:1.75rem;margin:0 0 8px}p{margin:0 0 14px}
.shot{border:1px solid #d6d9de;border-radius:10px;overflow:hidden;background:#fff;margin:18px 0}
.shot img{display:block;width:100%;height:auto}
.cap{font-size:14px;color:#556}
.btns{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}
.b{display:inline-block;padding:13px 22px;border-radius:8px;font-weight:700;text-decoration:none;border:2px solid #1d4ed8}
.p{background:#1d4ed8;color:#fff}.s{color:#1d4ed8;background:#fff}
</style></head><body><div class="w">
<h1>Fresh jobs on ${esc(business)}'s website</h1>
<p>This is what Recent Jobs would look like on <a href="${esc(siteUrl)}">${esc(siteUrl.replace(/^https?:\/\//, ''))}</a>. Your owner snaps photos after a job; the section updates itself, in your colors.</p>
<div class="shot"><img src="preview.jpg" alt="${esc(business)}'s homepage with a Recent Jobs section added below the top banner"></div>
<p class="cap">A mockup: your real site is untouched. The jobs shown are samples; yours will show your own work as you post it.</p>
<div class="btns">${practiceUrl ? `<a class="b p" href="${esc(practiceUrl)}">Try the Recent Jobs tool</a>` : ''}${buyUrl ? `<a class="b s" href="${esc(buyUrl)}">Add it to my site</a>` : ''}</div>
</div></body></html>`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  const args = cliArgs();
  const [slug] = args.slugs;
  if (!slug) { console.error('Pass --slug <slug>.'); process.exit(2); }
  if (!existsSync(join(workDir(slug), 'widget.json'))) { console.error(`No work/${slug}/widget.json: run widget/setup.mjs first.`); process.exit(1); }
  let res;
  try {
    res = await makeMockup(slug, { cut: args.val('--cut') ? Number(args.val('--cut')) : undefined, forceStitch: args.has('--stitch') });
  } catch (e) { console.error(`MOCKUP FAILED ${slug}: ${e.message}`); process.exit(1); }
  console.log(`MOCKUP ${slug}  ${res.method}, hero ends at ${res.hero_bottom}px (${res.hero_tag}), ${WIDTH}x${res.widget_bottom}\n  ${res.file}\n  Look at it before it goes out. Cut point wrong? --cut <px>; widget misplaced? --stitch.`);
  if (args.has('--no-upload')) process.exit(0);

  const widget = readJson(join(workDir(slug), 'widget.json'));
  const client = await db();
  let token;
  try { token = (await client.query('SELECT owner_token FROM customers WHERE slug = $1', [slug])).rows[0]?.owner_token; } finally { await client.end(); }
  if (!widgetPaymentLink(slug)) console.warn('STRIPE_WIDGET_LINK is not set in .env: the preview page has no buy button.');
  if (!token) console.warn(`No owner link yet (no practice button): run node ops/owner-link.mjs --slug ${slug}, then this again.`);
  const tmp = mkdtempSync(join(tmpdir(), 'rjw-mockup-'));
  try {
    const page = join(tmp, 'preview.html');
    writeFileSync(page, previewPage({ business: widget.business, siteUrl: widget.site_url, practiceUrl: token ? ownerUrl(token) : null, buyUrl: widgetPaymentLink(slug) }));
    await putFiles({ [`widgets/${slug}/preview.html`]: page, [`widgets/${slug}/preview.jpg`]: res.file }, { local: args.has('--local') });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`PREVIEW ${WIDGET_BASE}/${slug}/preview  (noindex)`);
}
