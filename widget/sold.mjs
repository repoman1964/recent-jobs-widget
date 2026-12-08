// A customer has paid. Run this once Stripe shows the $497 payment with their slug as the client reference:
//   1. customers.sold_at = now()  (the practice link stops being a practice link: no 3-post cap, no buy button)
//   2. clears the practice posts they made before paying (jobs/clear.mjs), so only real jobs go up on their site
//   3. rewrites their owner link file (ops/owner-link.mjs): trial false
//   4. publishes their config with --live (widget/publish.mjs): the job pages become indexable
// Then install the widget (docs/install.md). Safe to re-run.
// Usage: node widget/sold.mjs --slug <slug> [--local]
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, cliArgs, db, loadEnv } from '../lib.mjs';

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  const args = cliArgs();
  const [slug] = args.slugs;
  if (!slug) { console.error('Pass --slug <slug>.'); process.exit(2); }
  const local = args.has('--local') ? ['--local'] : [];

  const client = await db();
  try {
    const row = (await client.query('SELECT sold_at FROM customers WHERE slug = $1', [slug])).rows[0];
    if (!row) { console.error(`No customers row for ${slug}.`); process.exit(1); }
    await client.query('UPDATE customers SET sold_at = coalesce(sold_at, now()) WHERE slug = $1', [slug]);
    console.log(`SOLD  ${slug}  customers.sold_at ${row.sold_at ? 'already set' : 'set'}`);
  } finally {
    await client.end();
  }

  const step = (label, script, extra = []) => {
    const r = spawnSync(process.execPath, [script, '--slug', slug, ...extra, ...local], { cwd: ROOT, stdio: 'inherit', env: process.env });
    if (r.status !== 0) { console.error(`${label} failed (exit ${r.status}). The sale is recorded; fix it and run: node ${script} --slug ${slug}${extra.length ? ` ${extra.join(' ')}` : ''}`); process.exit(1); }
  };
  step('clearing practice posts', 'jobs/clear.mjs');
  step('owner link', 'ops/owner-link.mjs');
  step('publish', 'widget/publish.mjs', ['--live']);
  console.log(`\nNext: install it (docs/install.md), then node widget/verify.mjs --slug ${slug}.`);
}
