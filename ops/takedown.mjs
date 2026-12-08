// Take a customer's widget down the same day (a STOP, a removal request): the Worker answers 410 for the slug's script, pages,
// files and phone tool (it checks _takedown/{slug} in R2), and the customers row is marked cancelled. Refuses a paying customer
// unless --force. Undo: node ops/takedown.mjs --slug X --restore
// Usage: node ops/takedown.mjs --slug <slug> [--restore] [--force] [--local]
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliArgs, db, loadEnv, requireSlugs } from '../lib.mjs';
import { deleteKey, putFiles } from '../r2.mjs';

loadEnv();
const args = cliArgs();
const local = args.has('--local');
const client = await db();
try {
  for (const slug of requireSlugs(args)) {
    const { rows } = await client.query('SELECT paid_at, status FROM customers WHERE slug = $1', [slug]);
    if (!rows[0]) { console.log(`SKIP  ${slug}  (no such customer)`); continue; }
    if (args.has('--restore')) {
      await deleteKey(`_takedown/${slug}`, { local });
      await client.query("UPDATE customers SET status = 'active' WHERE slug = $1 AND status = 'cancelled'", [slug]);
      console.log(`RESTORED  ${slug}`);
      continue;
    }
    if (rows[0].paid_at && !args.has('--force')) { console.log(`SKIP  ${slug}  (paid: pass --force to take a paying customer's widget down)`); continue; }
    const tmp = mkdtempSync(join(tmpdir(), 'rjw-down-'));
    try {
      const f = join(tmp, 'marker.txt');
      writeFileSync(f, `taken down ${new Date().toISOString()}\n`);
      await putFiles({ [`_takedown/${slug}`]: f }, { local });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    await client.query("UPDATE customers SET status = 'cancelled' WHERE slug = $1", [slug]);
    console.log(`DOWN  ${slug}  (now answers 410)`);
  }
} finally {
  await client.end();
}
