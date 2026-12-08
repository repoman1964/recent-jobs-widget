// Sign up a business that already has a website. Looks up their Google listing, writes work/{slug}/widget.json (name,
// phone, niche, site URL, services, neighborhoods) and upserts their `customers` row (db/schema.sql). Plan: docs/plan.md.
// Usage: node widget/setup.mjs --place <Google place_id> --url https://theirsite.com [--niche pressure-washing]
//          [--services "House Washing,Driveway & Concrete Cleaning"] [--phone 404-555-0100] [--file listing.json] [--dry-run]
//   --services  keep only these services (names or slugs); default: the niche's whole starter lineup
//   --file      use a saved DataForSEO listing instead of fetching one
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AREA_FACTS, DEFAULT_NICHE, cliArgs, db, e164, fetchListing, loadEnv, niche, readJson, slugify, workDir, writeJson } from '../lib.mjs';

/** Great-circle distance in km. */
export function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** "https://www.Example.com/contact?x=1" -> "https://www.example.com"; throws on anything that is not http(s). */
export function siteOrigin(raw) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw new Error(`"${raw}" is not a web address`); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error(`"${raw}" is not a web address`);
  return u.origin;
}

/** The six areas nearest the business, its own city first when the fact sheet has it (the same rule site builds use). */
export function pickAreas(listing, areas) {
  const here = { lat: listing.latitude ?? listing.lat, lng: listing.longitude ?? listing.lng };
  const city = (listing.address_info?.city ?? '').toLowerCase();
  const byDist = here.lat == null ? [...areas] : [...areas].sort((a, b) => km(here, a) - km(here, b));
  const own = areas.find((a) => a.city.toLowerCase() === city) ?? byDist[0];
  return [own, ...byDist.filter((a) => a !== own).slice(0, 5)].map((a) => ({ slug: `${slugify(a.city)}-ga`, name: a.city }));
}

/** The niche's starter services, trimmed to `only` (names or slugs) when given. */
export function pickServices(pack, only) {
  const all = pack.categories.flatMap((c) => c.services.map((s) => ({ slug: s.slug, name: s.name })));
  if (!only?.length) return all;
  const want = only.map((s) => s.trim().toLowerCase());
  const kept = all.filter((s) => want.includes(s.slug) || want.includes(s.name.toLowerCase()));
  const unknown = want.filter((w) => !kept.some((s) => s.slug === w || s.name.toLowerCase() === w));
  if (unknown.length) throw new Error(`not in the ${pack.trade} lineup: ${unknown.join(', ')}. Options: ${all.map((s) => s.name).join('; ')}`);
  return kept;
}

/** The display phone, "(404) 555-0100". */
const pretty = (e) => `(${e.slice(2, 5)}) ${e.slice(5, 8)}-${e.slice(8)}`;

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  const args = cliArgs();
  const place = args.val('--place');
  const url = args.val('--url');
  if (!place || !url) { console.error('Pass --place <Google place_id> and --url <their website>.'); process.exit(2); }

  const nicheName = args.val('--niche') ?? DEFAULT_NICHE;
  const n = niche(nicheName);
  const pack = readJson(n.pack);
  const siteUrl = siteOrigin(url);
  const only = args.val('--services')?.split(',').filter(Boolean);
  const services = pickServices(pack, only);

  const client = await db();
  try {
    const listing = args.val('--file') ? JSON.parse(readFileSync(args.val('--file'), 'utf8')) : await fetchListing(place);
    listing.place_id ??= place;
    if (listing.place_id !== place) throw new Error(`listing place_id ${listing.place_id} does not match --place ${place}`);
    const phone = e164(args.val('--phone') ?? listing.phone);
    if (!phone) throw new Error(`no usable US phone number (got ${args.val('--phone') ?? listing.phone ?? 'none'}). Pass --phone.`);

    const blocked = await client.query('SELECT reason FROM do_not_contact WHERE phone = $1 OR place_id = $2 LIMIT 1', [phone, place]);
    if (blocked.rowCount) { console.error(`BLOCKED: ${listing.title ?? place} is on do_not_contact (${blocked.rows[0].reason}). Not set up.`); process.exit(3); }

    const facts = readJson(AREA_FACTS.atlanta);
    const widget = {
      product: 'widget',
      business: listing.title.trim(),
      niche: n.name,
      site_url: siteUrl,
      phone: pretty(phone),
      phone_e164: phone,
      address: listing.address ?? null,
      city: listing.address_info?.city ?? null,
      metro: 'atlanta',
      services,
      areas: pickAreas(listing, facts.areas),
    };
    if (args.has('--dry-run')) {
      console.log(`DRY RUN: would set up ${widget.business} (${place}) as a widget customer\n${JSON.stringify(widget, null, 2)}`);
      process.exit(0);
    }
    const { rows } = await client.query(
      `INSERT INTO customers (place_id, listing, metro, contact_phone)
       VALUES ($1, $2, 'atlanta', $3)
       ON CONFLICT (place_id) DO UPDATE SET listing = EXCLUDED.listing, contact_phone = EXCLUDED.contact_phone
       RETURNING slug`, [place, JSON.stringify(listing), phone]);
    const slug = rows[0].slug;
    const file = join(workDir(slug), 'widget.json');
    const kept = existsSync(file) ? readJson(file) : {};
    writeJson(file, { slug, ...widget, ...(kept.brand_captured_at && { brand_captured_at: kept.brand_captured_at }) });
    console.log(`WIDGET ${widget.business}  slug ${slug}  ${services.length} services, ${widget.areas.length} areas\n  ${file}`);
  } finally {
    await client.end();
  }
}
