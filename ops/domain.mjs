// Put a customer's job pages on a subdomain of their own site (jobs.theirbusiness.com) with Cloudflare for SaaS
// (config.js SAAS_ZONE). The owner adds one CNAME (jobs.theirsite.com -> config.js SAAS_FALLBACK); Cloudflare issues the
// certificate; the Worker serves it, mapping the hostname to the slug through _domains/{hostname}.json in the bucket.
// Recorded on customers.jobs_domain / jobs_domain_live_at and in work/{slug}/widget.json; re-run
// `node widget/publish.mjs --slug <slug>` once --status sees it live, so the widget's links use it.
//
// Usage:
//   node ops/domain.mjs --setup                                         once per zone: fallback origin record + SaaS fallback origin
//   node ops/domain.mjs --slug <slug> --hostname jobs.theirsite.com     add the custom hostname and the mapping; prints the CNAME
//   node ops/domain.mjs --hostname jobs.theirsite.com --status          certificate status; once it loads over HTTPS, marks it live
//   node ops/domain.mjs --hostname jobs.theirsite.com --remove          delete the custom hostname and the mapping
//
// Auth: CLOUDFLARE_SAAS_TOKEN in .env (Zone: SSL and Certificates Edit, DNS Edit). Cloudflare for SaaS must be enabled once
// in the dashboard: {zone} -> SSL/TLS -> Custom Hostnames.
// NOTE: the zone and its fallback origin are CallCatcher's today; which zone the standalone widget uses is an open decision
// (docs/split-plan.md).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cliArgs, db, loadEnv, readJson, workDir, writeJson } from '../lib.mjs';
import { deleteKey, putFiles } from '../r2.mjs';
import { SAAS_FALLBACK as FALLBACK, SAAS_ZONE } from '../config.js';

loadEnv();
const args = cliArgs();
const token = process.env.CLOUDFLARE_SAAS_TOKEN;
if (!token) {
  console.error(`CLOUDFLARE_SAAS_TOKEN not set in .env (Zone: SSL and Certificates Edit, DNS Edit on ${SAAS_ZONE}).`);
  process.exit(2);
}

async function api(path, opts = {}) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...opts,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...opts.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!body.success) throw new Error(`${opts.method ?? 'GET'} ${path} failed (${res.status}): ${JSON.stringify(body.errors ?? body)}`);
  return body.result;
}

const zones = await api(`/zones?name=${SAAS_ZONE}`);
if (!zones.length) throw new Error(`Zone ${SAAS_ZONE} not visible to CLOUDFLARE_SAAS_TOKEN.`);
const zone = zones[0].id;

const hostname = args.val('--hostname')?.trim().toLowerCase().replace(/\.$/, '');
if (hostname !== undefined && !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(hostname)) {
  console.error(`Not a hostname: ${hostname}`);
  process.exit(2);
}
const findHost = async (h) => (await api(`/zones/${zone}/custom_hostnames?hostname=${encodeURIComponent(h)}`))[0] ?? null;

if (args.has('--setup')) {
  // The fallback origin only has to be a proxied record: the Worker answers every request, so the
  // placeholder address is never contacted.
  const existing = await api(`/zones/${zone}/dns_records?name=${FALLBACK}`);
  if (existing.some((r) => r.proxied)) console.log(`DNS   ${FALLBACK} already present (proxied)`);
  else {
    await api(`/zones/${zone}/dns_records`, {
      method: 'POST',
      body: JSON.stringify({ type: 'A', name: FALLBACK, content: '192.0.2.1', ttl: 1, proxied: true, comment: 'Cloudflare for SaaS fallback origin (placeholder IP; the Worker answers)' }),
    });
    console.log(`DNS   ${FALLBACK} created (proxied placeholder)`);
  }
  await api(`/zones/${zone}/custom_hostnames/fallback_origin`, { method: 'PUT', body: JSON.stringify({ origin: FALLBACK }) });
  console.log(`SAAS  fallback origin -> ${FALLBACK}`);
  process.exit(0);
}

if (!hostname) {
  console.error('Pass --setup, or --hostname <host> with --slug <slug> (add), --status, or --remove.');
  process.exit(2);
}

if (args.has('--remove')) {
  const h = await findHost(hostname);
  if (h) await api(`/zones/${zone}/custom_hostnames/${h.id}`, { method: 'DELETE' });
  await deleteKey(`_domains/${hostname}.json`);
  const client = await db();
  try {
    const r = await client.query('UPDATE customers SET jobs_domain = NULL, jobs_domain_live_at = NULL WHERE jobs_domain = $1 RETURNING slug', [hostname]);
    const f = r.rows[0] && join(workDir(r.rows[0].slug), 'widget.json');
    if (f && existsSync(f)) { const { jobs_domain, jobs_domain_live_at, ...w } = readJson(f); writeJson(f, w); }
  } finally {
    await client.end();
  }
  console.log(`REMOVED  ${hostname}${h ? '' : ' (no custom hostname was registered)'}; mapping deleted`);
  process.exit(0);
}

if (args.has('--status')) {
  const h = await findHost(hostname);
  if (!h) {
    console.log(`NONE  ${hostname} is not a custom hostname. Add it with --slug <slug> --hostname ${hostname}`);
    process.exit(1);
  }
  console.log(`HOST  ${hostname}: ${h.status}; certificate: ${h.ssl?.status}`);
  for (const e of [...(h.verification_errors ?? []), ...(h.ssl?.validation_errors ?? []).map((v) => v.message)]) console.log(`      - ${e}`);
  let live = false;
  try {
    const res = await fetch(`https://${hostname}/`, { redirect: 'manual' });
    live = res.status === 200;
    console.log(`HTTPS https://${hostname}/ -> ${res.status}`);
  } catch (e) {
    console.log(`HTTPS https://${hostname}/ -> ${e.cause?.code ?? e.message}`);
  }
  if (!live) {
    console.log(`Not live yet. The owner's DNS needs: CNAME ${hostname} -> ${FALLBACK}. Re-run --status in a few minutes.`);
    process.exit(1);
  }
  const client = await db();
  try {
    const r = await client.query('UPDATE customers SET jobs_domain_live_at = coalesce(jobs_domain_live_at, now()) WHERE jobs_domain = $1 RETURNING slug', [hostname]);
    console.log(`LIVE  https://${hostname}${r.rowCount ? ` -> customers.jobs_domain_live_at (${r.rows[0].slug})` : ' (no customers row has this jobs_domain)'}`);
    if (r.rows[0]) {
      const f = join(workDir(r.rows[0].slug), 'widget.json');
      if (existsSync(f)) {
        const w = readJson(f);
        if (!w.jobs_domain_live_at) writeJson(f, { ...w, jobs_domain_live_at: new Date().toISOString() });
        console.log(`      Now: node widget/publish.mjs --slug ${r.rows[0].slug}  (so the widget links to https://${hostname})`);
      }
    }
  } finally {
    await client.end();
  }
  process.exit(0);
}

// Add: custom hostname (HTTP validation, so the owner's CNAME is all it needs) + mapping + customers.jobs_domain.
const [slug] = args.slugs;
if (!slug) {
  console.error('Pass --slug <slug> with --hostname to add a domain.');
  process.exit(2);
}
const client = await db();
try {
  const row = (await client.query('SELECT slug, jobs_domain FROM customers WHERE slug = $1', [slug])).rows[0];
  if (!row) throw new Error(`No customers row for ${slug}.`);
  if (row.jobs_domain && row.jobs_domain !== hostname) console.log(`WARN  ${slug} was on ${row.jobs_domain}; remove that with --hostname ${row.jobs_domain} --remove`);

  const h = (await findHost(hostname)) ?? (await api(`/zones/${zone}/custom_hostnames`, {
    method: 'POST',
    body: JSON.stringify({ hostname, ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } } }),
  }));
  console.log(`HOST  ${hostname} (${h.status}; certificate ${h.ssl?.status})`);

  const tmp = mkdtempSync(join(tmpdir(), 'rjw-domain-'));
  try {
    const f = join(tmp, 'map.json');
    writeFileSync(f, JSON.stringify({ slug, at: new Date().toISOString() }));
    await putFiles({ [`_domains/${hostname}.json`]: f });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`MAP   ${hostname} -> ${slug}`);

  await client.query('UPDATE customers SET jobs_domain = $1, jobs_domain_live_at = NULL WHERE slug = $2', [hostname, slug]);
  const wf = join(workDir(slug), 'widget.json');
  const { jobs_domain_live_at, ...w } = readJson(wf);
  writeJson(wf, { ...w, jobs_domain: hostname });
  console.log(`\nOwner's DNS: add a CNAME record
    Name:   ${hostname}
    Target: ${FALLBACK}
Then: node ops/domain.mjs --hostname ${hostname} --status`);
} finally {
  await client.end();
}
