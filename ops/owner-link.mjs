// The owner's Recent Jobs link: {WIDGET_BASE}/p/{token}, where they post a finished job from their phone
// (worker/post-page.js). Mints the token once per customer (customers.owner_token) and writes _owners/{token}.json to the
// bucket, which the Worker reads to know whose widget a post is for and which neighborhoods and services to offer.
// Re-running refreshes that file (after an edit to widget.json's areas or services) and prints the same link.
// Before the sale it is a practice link (trial: true; the Worker caps it at 3 posts and shows the buy button).
// widget/sold.mjs re-runs it after payment.
// Usage: node ops/owner-link.mjs --slug slug[,slug] [--rotate] [--local]
//   --rotate  a new token (the old link stops working), for a link that got out
//   --local   write to the local R2 store `wrangler dev` reads, not the live bucket (testing)
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliArgs, db, nicheWords, readJson, requireSlugs, widgetPaymentLink, workDir } from '../lib.mjs';
import { deleteKey, putFiles } from '../r2.mjs';
import { WIDGET_BASE, ownerUrl } from '../config.js';

/**
 * What the owner page needs about one customer (work/{slug}/widget.json, from widget/setup.mjs). "Open it" after a post goes
 * to their own website once they have paid (the widget is installed there), and to their job pages on the widget host while
 * it is a practice link.
 */
export async function ownerInfo(slug, row, w) {
  const trial = !row.sold_at;
  return {
    slug,
    business: w.business,
    niche: w.niche,
    post_note: (await nicheWords(w.niche)).postNote, // the note box's example, in the customer's trade
    site_url: trial ? `${WIDGET_BASE}/${slug}/` : w.site_url,
    areas: w.areas.map((a) => ({ slug: a.slug, name: a.name })),
    services: w.services.map((s) => s.name),
    trial,
    ...(trial && widgetPaymentLink(slug) && { buy_url: widgetPaymentLink(slug) }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = cliArgs();
  const slugs = requireSlugs(args);
  const rotate = args.has('--rotate'), local = args.has('--local');
  const client = await db();
  let failed = 0;
  try {
    for (const slug of slugs) {
      const row = (await client.query('SELECT owner_token, sold_at FROM customers WHERE slug = $1', [slug])).rows[0];
      if (!row) {
        console.log(`SKIP  ${slug}  (no customers row)`);
        failed++;
        continue;
      }
      const setup = join(workDir(slug), 'widget.json');
      if (!existsSync(setup)) {
        console.log(`SKIP  ${slug}  (no work/${slug}/widget.json: run widget/setup.mjs first)`);
        failed++;
        continue;
      }
      const old = row.owner_token;
      const token = old && !rotate ? old : randomBytes(18).toString('base64url');
      const tmp = mkdtempSync(join(tmpdir(), 'rjw-owner-'));
      try {
        const f = join(tmp, 'owner.json');
        writeFileSync(f, JSON.stringify(await ownerInfo(slug, row, readJson(setup))));
        await putFiles({ [`_owners/${token}.json`]: f }, { local });
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      if (token !== old) {
        await client.query('UPDATE customers SET owner_token = $2 WHERE slug = $1', [slug, token]);
        if (old) await deleteKey(`_owners/${old}.json`, { local });
      }
      console.log(`OWNER ${slug}  ${ownerUrl(token)}${token !== old ? (old ? '  (rotated: the old link no longer works)' : '  (new)') : ''}`);
    }
  } finally {
    await client.end();
  }
  process.exitCode = failed ? 1 : 0;
}
