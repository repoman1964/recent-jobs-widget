// Shared paths and helpers for the Recent Jobs widget.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)));
export const WORK = join(ROOT, 'work'); // per-customer files: widget.json, brand.json, jobs.json, jobs/, mockup/
export const PRICE = '$497';

// Area fact sheets per metro (the neighborhoods a customer serves are picked from these).
export const AREA_FACTS = { atlanta: join(ROOT, 'data/atlanta-areas.json') };

// One folder per trade under niches/: niche.mjs (the AI review's words and the phone tool's note example),
// starter-pack.json (the service lineup), and optionally example/jobs.json + images/ (real photos for the sales mockup).
export const NICHES_DIR = join(ROOT, 'niches');
export const DEFAULT_NICHE = 'cleaning';
export const NICHES = Object.fromEntries(
  readdirSync(NICHES_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => {
    const dir = join(NICHES_DIR, d.name);
    return [d.name, { name: d.name, dir, pack: join(dir, 'starter-pack.json'), images: join(dir, 'images'), example: join(dir, 'example/jobs.json') }];
  }),
);
/** The niche registry entry for a name; throws with the known niches when there is no such folder. */
export function niche(name) {
  if (!NICHES[name]) throw new Error(`unknown niche "${name}". Niches (folders in niches/): ${Object.keys(NICHES).join(', ')}`);
  return NICHES[name];
}

const str = z.string().min(1);
const fn = z.custom((v) => typeof v === 'function', 'a function');
export const nicheSchema = z.object({
  jobs: z.object({
    company: str, work: str, notWork: str, job: str, titleExamples: str, noteFacts: str, photoFacts: str, invented: str,
    heldReason: str, fallbackSummary: fn,
  }).strict(),
  postNote: str,
}).strict();
const nicheCache = new Map();
/** niches/{name}/niche.mjs, checked against nicheSchema, so a niche missing a piece fails before any model call. Cached. */
export async function nicheWords(name) {
  if (!nicheCache.has(name)) {
    const file = join(niche(name).dir, 'niche.mjs');
    if (!existsSync(file)) throw new Error(`niche "${name}" has no niche.mjs`);
    const parsed = nicheSchema.safeParse((await import(pathToFileURL(file).href)).default);
    if (!parsed.success) throw new Error(`niches/${name}/niche.mjs: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    nicheCache.set(name, parsed.data);
  }
  return nicheCache.get(name);
}

export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
export const writeJson = (p, v) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
};
export const workDir = (slug) => join(WORK, slug);

/** KEY=VALUE from .env; real environment wins. */
export function loadEnv() {
  const f = join(ROOT, '.env');
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

/**
 * The Stripe Payment Link for a widget customer ($497 one time), slug as client_reference_id. STRIPE_WIDGET_LINK in .env is
 * that link (a one-time $497 price, "Recent Jobs widget"). Null when it is not set: callers leave the buy button out and say why.
 */
export function widgetPaymentLink(slug) {
  const base = process.env.STRIPE_WIDGET_LINK;
  if (!base) return null;
  const url = new URL(base);
  url.searchParams.set('client_reference_id', slug);
  return url.toString();
}

/** CLI flags: --slug a,b  --force  plus any bare --flag. */
export function cliArgs() {
  const a = process.argv.slice(2);
  const val = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  return {
    slugs: val('--slug')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
    force: a.includes('--force'),
    has: (k) => a.includes(k),
    val,
  };
}

/** --slug is required for every per-customer step. */
export function requireSlugs(args) {
  if (!args.slugs.length) {
    console.error('Pass --slug <slug>[,<slug>...] (the slug on the customers row).');
    process.exit(2);
  }
  return args.slugs;
}

/** Postgres client from DATABASE_URL. */
export async function db() {
  loadEnv();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL not set (.env).');
  const { default: pg } = await import('pg');
  // Neon URLs say sslmode=require; pg already treats that as verify-full, so say so and skip its warning.
  const connectionString = process.env.DATABASE_URL.replace(/sslmode=(prefer|require|verify-ca)\b/, 'sslmode=verify-full');
  const client = new pg.Client({ connectionString });
  await client.connect();
  return client;
}

/** "404-555-0100" -> "+14045550100"; null when it is not a 10-digit US number. */
export function e164(raw) {
  const d = String(raw ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(d) ? `+1${d}` : null;
}

/** One Google Business listing from DataForSEO by place_id. */
export async function fetchListing(placeId) {
  const { DFS_LOGIN, DFS_PASSWORD } = process.env;
  if (!DFS_LOGIN || !DFS_PASSWORD) throw new Error('DFS_LOGIN / DFS_PASSWORD not set (.env), or pass --file.');
  const res = await fetch('https://api.dataforseo.com/v3/business_data/google/my_business_info/live', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${DFS_LOGIN}:${DFS_PASSWORD}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([{ keyword: `place_id:${placeId}`, language_code: 'en' }]),
  });
  if (!res.ok) throw new Error(`DataForSEO HTTP ${res.status}`);
  const j = await res.json();
  const item = j.tasks?.[0]?.result?.[0]?.items?.[0];
  if (!item) throw new Error(`DataForSEO returned no listing for ${placeId}: ${j.tasks?.[0]?.status_message ?? 'no detail'}`);
  return item;
}

/** "Telly’s Tidying Team, LLC" -> "tellys-tidying-team" (DNS-label safe, <= 40 chars). */
export function slugify(name) {
  const s = name
    .normalize('NFKD').replace(/[̀-ͯ​]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/(-(llc|inc|co|corp|ltd|l-l-c))+$/, '');
  if (s.length <= 40) return s || 'business';
  return s.slice(0, 41).replace(/-[^-]*$/, ''); // cut at a word boundary
}
