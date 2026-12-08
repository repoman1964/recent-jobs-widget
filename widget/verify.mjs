// Check an install and mark the customer as installed (work/{slug}/widget.json installed_at).
// 1. fetches the page the widget was put on and looks for our snippet (script or iframe)
// 2. loads it in a headless browser and confirms the widget really renders: heading, then cards or the empty message
// 3. confirms {WIDGET_BASE}/{slug}.js is served, and, when a jobs domain was set up, that it serves over HTTPS
// Nothing is changed on their site. A page behind a bot check can't be verified here: look at it by hand, then --mark-anyway.
// Usage: node widget/verify.mjs --slug <slug> [--page <url the widget is on; default their homepage>] [--no-mark] [--mark-anyway]
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { cliArgs, readJson, workDir, writeJson } from '../lib.mjs';
import { BOT_CHECK, chromePath } from './brand.mjs';
import { BASE, installKind } from './embed.mjs';
import { MOUNT_ID } from '../config.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

/** One line per check: { ok, what, detail }. `ok: null` means could not be checked (not a failure by itself). */
export async function verify(slug, { page: pageUrl } = {}) {
  const w = readJson(join(workDir(slug), 'widget.json'));
  const url = pageUrl ?? w.site_url;
  const checks = [];
  const add = (ok, what, detail = '') => { checks.push({ ok, what, detail }); return ok; };

  // The script itself.
  try {
    const r = await fetch(`${BASE}/${slug}.js`);
    const body = r.ok ? await r.text() : '';
    add(r.ok && /javascript/.test(r.headers.get('content-type') ?? '') && body.includes(MOUNT_ID), `${BASE}/${slug}.js is served`, r.ok ? '' : `HTTP ${r.status}: run widget/publish.mjs and deploy the Worker (npm run deploy)`);
  } catch (e) { add(false, `${BASE}/${slug}.js is served`, e.message); }

  // Their page carries the snippet.
  let kind = null;
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    kind = installKind(await r.text(), slug);
    add(kind ? true : null, `snippet in the page source of ${url}`, kind ? `${kind} install` : 'not in the HTML (a tag manager can add it later; the rendered check below decides)');
  } catch (e) { add(null, `page source of ${url}`, e.message); }

  // It renders.
  let rendered = false;
  const errors = [];
  try {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
    try {
      const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 }, userAgent: UA })).newPage();
      page.on('console', (m) => { if (m.type() === 'error' && /callcatcher/i.test(m.text())) errors.push(m.text()); });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      const gate = await page.evaluate(() => `${document.title} ${document.body?.innerText?.slice(0, 600) ?? ''}`);
      if (BOT_CHECK.test(gate)) {
        add(null, 'the widget renders', 'the page is behind a bot check (not bypassed): look at it by hand');
      } else {
        // Script install: a shadow root on #{MOUNT_ID}. Iframe install: the same inside the embed frame.
        const read = async (ctx) => ctx.evaluate((id) => {
          const s = document.getElementById(id)?.shadowRoot;
          if (!s) return null;
          return { heading: s.querySelector('h2')?.textContent ?? '', cards: s.querySelectorAll('.card').length, empty: Boolean(s.querySelector('.empty')) };
        }, MOUNT_ID);
        let found = null;
        for (let i = 0; i < 10 && !found; i++) {
          found = await read(page).catch(() => null);
          for (const f of page.frames()) if (!found && f.url().includes(`/${slug}/embed`)) found = await read(f).catch(() => null);
          if (!found) await page.waitForTimeout(500);
        }
        rendered = Boolean(found && /latest jobs/i.test(found.heading));
        add(rendered, 'the widget renders on their page', found ? `${found.cards} card(s)${found.empty ? ', empty message (no jobs yet)' : ''}` : 'no widget found (placeholder missing, script blocked, or the page is not the one it was installed on: try --page)');
      }
    } finally { await browser.close(); }
  } catch (e) { add(null, 'the widget renders', e.message); }
  if (errors.length) add(false, 'no CallCatcher errors in the browser console', errors.join(' | ').slice(0, 300));

  // Their jobs domain, when one was set up.
  if (w.jobs_domain) {
    try {
      const r = await fetch(`https://${w.jobs_domain}/`, { redirect: 'manual' });
      add(r.status === 200, `https://${w.jobs_domain}/ serves the job pages`, r.status === 200 ? '' : `HTTP ${r.status}: check the CNAME with node ops/domain.mjs --hostname ${w.jobs_domain} --status`);
    } catch (e) { add(false, `https://${w.jobs_domain}/ serves the job pages`, e.cause?.code ?? e.message); }
  } else {
    add(null, 'jobs domain', `none set up: job pages are on ${BASE}/${slug}/ (node ops/domain.mjs --slug ${slug} --hostname jobs.theirsite.com)`);
  }
  return { slug, url, kind, rendered, checks, ok: checks.every((c) => c.ok !== false) && rendered };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = cliArgs();
  const [slug] = args.slugs;
  if (!slug) { console.error('Pass --slug <slug>.'); process.exit(2); }
  const res = await verify(slug, { page: args.val('--page') });
  for (const c of res.checks) console.log(`${c.ok === true ? 'PASS' : c.ok === false ? 'FAIL' : 'NOTE'}  ${c.what}${c.detail ? `: ${c.detail}` : ''}`);
  const mark = (res.ok || args.has('--mark-anyway')) && !args.has('--no-mark');
  if (mark) {
    const f = join(workDir(slug), 'widget.json');
    const w = readJson(f);
    writeJson(f, { ...w, installed_at: w.installed_at ?? new Date().toISOString(), installed_on: res.url, install_kind: res.kind ?? 'unknown' });
    console.log(`\nINSTALLED ${slug} (work/${slug}/widget.json). Next: hand off the owner's phone link (node ops/owner-link.mjs --slug ${slug}) and ask for their first job.`);
  } else {
    console.log(res.ok ? '\nAll good (not marked: --no-mark).' : `\nNOT marked installed. Fix the FAIL lines, or look at the page by hand and re-run with --mark-anyway.`);
  }
  process.exit(res.ok ? 0 : 1);
}
