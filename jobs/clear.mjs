// Clear every Recent Jobs post from a customer's widget: the practice posts they made before paying. Takes every job out
// (work/{slug}/jobs.json and R2 widgets/{slug}/), deletes the owner's uploads from R2 (_uploads/{slug}/...) and marks their
// job_uploads rows 'cleared'. widget/sold.mjs runs it at hand-off. The owner's link keeps working.
// Usage: node jobs/clear.mjs --slug <slug> [--dry-run] [--local] [--keep-jobs]
//   --dry-run    say what would be cleared, change nothing
//   --keep-jobs  clear only the owner uploads (R2 + job_uploads), leave the jobs up. Resets the practice-post count
//                (the Worker counts _uploads/{slug}/ folders)
//   --local      `wrangler dev`'s local R2 (testing)
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { cliArgs, db, workDir } from '../lib.mjs';
import { deleteKey } from '../r2.mjs';
import { readJobs, removeJobs } from '../widget/store.mjs';

const args = cliArgs();
const [slug] = args.slugs;
const dry = args.has('--dry-run'), local = args.has('--local'), keepJobs = args.has('--keep-jobs');
if (!slug) {
  console.error('Pass --slug <customer slug>.');
  process.exit(2);
}
const jobs = readJobs(slug);

const client = await db();
try {
  const row = (await client.query('SELECT slug FROM customers WHERE slug = $1', [slug])).rows[0];
  if (!row) { console.error(`No customer with slug ${slug}.`); process.exit(1); }
  const uploads = (await client.query("SELECT id, status, photo_keys FROM job_uploads WHERE slug = $1 AND status <> 'cleared'", [slug])).rows;
  const busy = uploads.filter((u) => u.status === 'queued' || u.status === 'running');
  if (busy.length) { console.error(`${busy.length} post(s) for ${slug} are still being worked (queued or running). Wait for them, then clear.`); process.exit(1); }

  const keys = uploads.flatMap((u) => [...u.photo_keys, `_uploads/${slug}/${u.id}/job.json`]);
  console.log(`${slug}: ${jobs.length} job(s) in the widget${keepJobs ? ' (kept)' : ''}, ${uploads.length} owner upload(s) (${keys.length} files in R2)`);
  if (dry) { console.log('Dry run: nothing changed.'); process.exit(0); }

  if (!keepJobs) {
    await removeJobs(slug, jobs.map((j) => j.slug), { local });
    rmSync(join(workDir(slug), 'uploads'), { recursive: true, force: true });
  }
  for (const key of keys) await deleteKey(key, { local }).catch((e) => console.warn(`R2 ${key}: ${String(e.message).split('\n')[0]}`));
  await client.query("UPDATE job_uploads SET status = 'cleared' WHERE slug = $1 AND status <> 'cleared'", [slug]);
  console.log(`CLEARED ${slug}`);
} finally {
  await client.end();
}
