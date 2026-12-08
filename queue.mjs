// Works the job_uploads queue, one job at a time: a job an owner posted from their phone tool (the Worker keeps it in R2,
// the webhook inserts the row), and this runs `jobs/post.mjs --upload <id>`, which posts it to their widget (or holds it)
// and sends its own alert. Split out of CallCatcher's build-site/worker.mjs, which also works site builds and landers.
// Polls the database instead of listening, so nothing needs to reach it.
// NOTE: polling keeps a Neon compute awake (CallCatcher ran out of its free hours this way in Nov 2026). The default poll
// here is 60s, and --once works from a timer; a doorbell like CallCatcher's tabled one is the real fix (docs/split-plan.md).
// Usage: node queue.mjs             keep polling (QUEUE_POLL seconds when idle, default 60)
//        node queue.mjs --once      work at most one job, then exit (for cron or a timer)
//        node queue.mjs --dry-run   claim and fail jobs without posting (plumbing test)
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, cliArgs, db, loadEnv, workDir } from './lib.mjs';
import { notify } from './notify.mjs';

loadEnv();
const args = cliArgs();
const once = args.has('--once'), dryRun = args.has('--dry-run');
const TIMEOUT = Number(process.env.QUEUE_JOB_TIMEOUT || 600) * 1000;
const POLL = Number(process.env.QUEUE_POLL || 60) * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = (msg) => console.log(`${stamp()}  ${msg}`);

async function withDb(fn) {
  const client = await db();
  try { return await fn(client); } finally { await client.end(); }
}

// A job left 'running' is from a crash or a reboot; post.mjs re-downloads and overwrites its own files, so a re-run is safe.
const requeued = await withDb((c) => c.query("UPDATE job_uploads SET status = 'queued' WHERE status = 'running' RETURNING id"));
if (requeued.rowCount) log(`requeued ${requeued.rowCount} owner job upload(s) left running by an earlier run`);

function claim(c) {
  return c.query(
    `WITH next AS (
       SELECT id FROM job_uploads WHERE status = 'queued' ORDER BY received_at FOR UPDATE SKIP LOCKED LIMIT 1)
     UPDATE job_uploads u SET status = 'running', started_at = now(), finished_at = NULL, attempts = attempts + 1
       FROM next WHERE u.id = next.id
     RETURNING u.id, u.slug, u.attempts, u.force`,
  ).then((r) => r.rows[0]);
}

/** jobs/post.mjs for one upload, output to work/{slug}/run.log (and this console). Resolves { code, tail, logPath }. */
function run(slug, script) {
  mkdirSync(workDir(slug), { recursive: true });
  const logPath = join(workDir(slug), 'run.log');
  const file = createWriteStream(logPath, { flags: 'a' });
  file.write(`\n===== ${stamp()} queue ${script.join(' ')}\n`);
  let tail = '';
  return new Promise((resolve) => {
    const child = spawn(process.execPath, script, { cwd: ROOT, env: process.env });
    const onData = (chunk) => {
      file.write(chunk);
      process.stdout.write(chunk);
      tail = (tail + chunk).slice(-4000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => { tail += `\n[queue] killed after ${TIMEOUT / 1000}s`; child.kill('SIGTERM'); }, TIMEOUT);
    child.on('close', (code) => {
      clearTimeout(timer);
      file.end();
      resolve({ code: code ?? 1, tail, logPath });
    });
  });
}

/** One upload: jobs/post.mjs marks it posted, held or failed and sends the alert itself. */
async function work(up) {
  log(`upload ${up.id}: owner job for ${up.slug}, attempt ${up.attempts}${up.force ? ' (post anyway)' : ''}`);
  if (dryRun) {
    await withDb((c) => c.query("UPDATE job_uploads SET status = 'failed', finished_at = now(), error = 'dry run: not posted' WHERE id = $1", [up.id]));
    return;
  }
  // force: you tapped "Post it anyway" on a held job (n8n "Telegram buttons").
  const { code, tail, logPath } = await run(up.slug, ['jobs/post.mjs', '--upload', up.id, ...(up.force ? ['--force'] : [])]);
  if (code === 0) return log(`upload ${up.id}: done`);
  // post.mjs marks the row failed itself; this covers a crash before it could.
  const error = `jobs/post.mjs exit ${code}\n${tail.trim().split('\n').slice(-15).join('\n')}`;
  await withDb((c) => c.query("UPDATE job_uploads SET status = 'failed', finished_at = now(), error = COALESCE(error, $2) WHERE id = $1", [up.id, error.slice(0, 4000)]));
  log(`upload ${up.id}: FAILED; log ${logPath}`);
  await notify(`Widget job FAILED for ${up.slug}: ${error.split('\n')[0]}\nLog: work/${up.slug}/run.log. Retry: node jobs/post.mjs --upload ${up.id}`);
}

log(`queue started${dryRun ? ' (dry run)' : ''}${once ? ' (once)' : ''}, polling every ${POLL / 1000}s`);
let stop = false;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (stop) process.exit(130); stop = true; log('stopping after the current job (again to force)'); });

while (!stop) {
  let up;
  try {
    up = await withDb(claim);
  } catch (e) {
    log(`queue read failed: ${e.message}`);
    if (once) process.exit(1);
    await sleep(POLL);
    continue;
  }
  try {
    if (up) await work(up);
  } catch (e) { // never let one job kill the loop; the row stays 'running' and is requeued on restart
    log(`upload ${up.id}: queue error: ${e.message}`);
  }
  if (once) break;
  if (!up) await sleep(POLL);
}
