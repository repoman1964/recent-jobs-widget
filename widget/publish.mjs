// Put a customer's widget config in R2 (widgets/{slug}/config.json), which is what the Worker builds {WIDGET_BASE}/{slug}.js
// from (config.js). Run it after setup.mjs and brand.mjs, and again whenever brand.json
// (or brand.override.json) changes: the script picks it up within 5 minutes.
// Also uploads their logo (brand/logo.*) for the job pages. The job pages are noindex until you pass --live (a paying customer).
// pages_url is their jobs domain once ops/domain.mjs --status marked it live (widget.json jobs_domain_live_at), else {WIDGET_BASE}/{slug}.
// Usage: node widget/publish.mjs --slug <slug> [--live] [--local] [--dry-run]
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliArgs, readJson, workDir } from '../lib.mjs';
import { putFiles } from '../r2.mjs';
import { WIDGET_BASE } from '../config.js';

const BRAND_FIELDS = ['accent', 'on_accent', 'accent_text', 'text', 'bg', 'radius_px', 'font_body', 'font_heading', 'fonts_google_url'];

/** widget.json + brand.json -> what the browser script needs (and nothing private: no phone, place id or capture notes). */
export function buildConfig(widget, brand, { live = false, logo = null } = {}) {
  const jobsHost = widget.jobs_domain && widget.jobs_domain_live_at ? widget.jobs_domain : null;
  return {
    business: widget.business,
    phone: widget.phone,
    site_url: widget.site_url,
    areas: Object.fromEntries(widget.areas.map((a) => [a.slug, a.name])),
    pages_url: jobsHost ? `https://${jobsHost}` : `${WIDGET_BASE}/${widget.slug}`,
    quote_url: widget.quote_url ?? null, // where "Get a free quote" goes; their home page when not set
    indexable: live,
    logo, // file name under widgets/{slug}/, or null
    brand: Object.fromEntries(BRAND_FIELDS.filter((k) => brand[k] != null).map((k) => [k, brand[k]])),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = cliArgs();
  const [slug] = args.slugs;
  if (!slug) { console.error('Pass --slug <slug>.'); process.exit(2); }
  const dir = workDir(slug);
  if (!existsSync(join(dir, 'widget.json'))) { console.error(`No work/${slug}/widget.json: run widget/setup.mjs first.`); process.exit(1); }
  if (!existsSync(join(dir, 'brand.json'))) { console.error(`No work/${slug}/brand.json: run widget/brand.mjs --slug ${slug} first.`); process.exit(1); }
  const brand = readJson(join(dir, 'brand.json'));
  const logoFile = brand.logo_file && existsSync(join(dir, brand.logo_file)) ? join(dir, brand.logo_file) : null;
  const logoName = logoFile ? `logo${extname(logoFile).toLowerCase()}` : null;
  const config = buildConfig(readJson(join(dir, 'widget.json')), brand, { live: args.has('--live'), logo: logoName });
  if (args.has('--dry-run')) { console.log(JSON.stringify(config, null, 2)); process.exit(0); }
  const tmp = mkdtempSync(join(tmpdir(), 'rjw-widget-'));
  try {
    const f = join(tmp, 'config.json');
    writeFileSync(f, JSON.stringify(config));
    await putFiles({ [`widgets/${slug}/config.json`]: f, ...(logoFile && { [`widgets/${slug}/${logoName}`]: logoFile }) }, { local: args.has('--local') });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`PUBLISHED ${slug}: ${WIDGET_BASE}/${slug}.js, pages at ${config.pages_url}/ (${config.indexable ? 'indexable' : 'noindex'}${logoName ? '' : ', no logo'})`);
}
