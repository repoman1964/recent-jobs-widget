// One job an owner posted from their phone tool ({WIDGET_BASE}/p/{token}) -> a job in their widget.
// queue.mjs runs this for each claimed job_uploads row (status 'running'):
//   1. download its photos from R2 (_uploads/{slug}/{id}/n.jpg) into work/{slug}/uploads/{id}/
//   2. Claude looks at them with the owner's note: is this real work for the customer's trade (niches/{niche}/niche.mjs)? A title,
//      a summary in "we" voice and alt text per photo, from what's visible and what the owner said, never invented details
//   3. kept: add it to work/{slug}/jobs.json (newest first), make the 640px copies, sync R2 widgets/{slug}/ (widget/store.mjs),
//      mark it 'posted' and send a "Posted" alert; not the trade's work: mark it 'held' and alert instead
// Usage: node jobs/post.mjs --upload <id> [--force] [--local]
//   --force  post a held job anyway (the Telegram "Post it anyway" button sets job_uploads.force, and queue.mjs passes this):
//            Claude is told the owner confirmed the photos; it writes the text on every run, so a held job posts with real words
//   --local  photos from, and the jobs to, the local R2 store `wrangler dev` reads (testing; nothing live)
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { WORK, cliArgs, db, loadEnv, nicheWords, readJson, slugify, workDir } from '../lib.mjs';
import { getFile } from '../r2.mjs';
import { notify } from '../notify.mjs';
import { makeThumbs, readJobs, syncStore, thumbName, writeJobs } from '../widget/store.mjs';
import { RESERVED_JOB_SLUGS, WIDGET_BASE } from '../config.js';

const MODEL = 'claude-sonnet-5-5';
const PRICE = { input: 2 / 1e6, output: 10 / 1e6 };

/** The review prompt, in the niche's words (niches/{niche}/niche.mjs jobs). */
const systemFor = (w) => `You write the "Recent Jobs" entry for ${w.company}'s website. The owner just finished a job and posted these photos from their phone, maybe with a short note.

First decide keep: true if the photos show ${w.work}. false if none of them do (${w.notWork}). Give a short reason either way.

Always write the text below, even when keep is false: the business may post the job anyway, and then it goes up with this text. Customers read it on the business's website, so the title and summary describe ${w.job} and never talk about the photos (what they show or fail to show) or this review.
- title: 3-7 words naming the job, like ${w.titleExamples}. Plain words, sentence case. No neighborhood (the page shows it).
- summary: 1-2 sentences in the company's voice ("we") about the work. Use the owner's note for facts the photos can't show (${w.noteFacts}), and the photos for ${w.photoFacts}.
- alts: one sentence per photo, in order, describing what is visible, for screen readers.
- service: one of the listed service names when the job clearly is one, else null.

Never invent anything: no customer names, street addresses, prices, dates, ${w.invented} or before-states that neither the photos nor the note give. Leave out anything in the note that names or identifies a customer.`;

const outSchema = z.object({
  keep: z.boolean(),
  reason: z.string(),
  title: z.string(),
  summary: z.string(),
  alts: z.array(z.string()),
  service: z.string().nullable(),
});

/**
 * Held for review: the photos (so you see what Claude saw) and the reason on Telegram, with a "Post it anyway"
 * button. A tap goes to n8n's "Telegram buttons" workflow (the bot's webhook), which must re-queue the upload in THIS
 * database with force = true: the callback is "wpost:{id}" (CallCatcher's own is "post:{id}"). Without Telegram set up,
 * the plain alert names the command instead.
 */
async function heldAlert({ business, slug, area, up, reason, photos }) {
  const text = `Job HELD for review: ${business} (${slug})${area ? `, ${area.name}` : ''}\nWhy: ${reason}` +
    (up.note ? `\nOwner's note: ${up.note}` : '') +
    `\n\nPost it anyway: tap the button, or node jobs/post.mjs --upload ${up.id} --force`;
  const { TELEGRAM_BOT_TOKEN: bot, TELEGRAM_CHAT_ID: chat } = process.env;
  if (!bot || !chat) return notify(text);
  const api = (method) => `https://api.telegram.org/bot${bot}/${method}`;
  try {
    const form = new FormData();
    form.append('chat_id', chat);
    form.append('media', JSON.stringify(photos.map((_, i) => ({ type: 'photo', media: `attach://p${i}` }))));
    photos.forEach((p, i) => form.append(`p${i}`, new Blob([readFileSync(p)], { type: 'image/jpeg' }), `p${i}.jpg`));
    // One photo can't be a media group; send it on its own.
    const one = photos.length === 1;
    if (one) {
      form.delete('media');
      form.append('photo', form.get('p0'));
      form.delete('p0');
    }
    const r = await fetch(api(one ? 'sendPhoto' : 'sendMediaGroup'), { method: 'POST', body: form });
    if (!r.ok) console.warn(`held photos to Telegram: HTTP ${r.status}`);
    const m = await fetch(api('sendMessage'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat, text, disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [[{ text: 'Post it anyway', callback_data: `wpost:${up.id}` }]] },
      }),
    });
    if (!m.ok) throw new Error(`HTTP ${m.status}`);
  } catch (e) {
    console.warn(`held alert with button failed (${e.message}); sending the plain one`);
    await notify(text);
  }
}

loadEnv();
const args = cliArgs();
const id = args.val('--upload');
const local = args.has('--local');
if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
  console.error('Pass --upload <job_uploads id>.');
  process.exit(2);
}

const client = await db();
const finish = (status, fields = {}) =>
  client.query(
    `UPDATE job_uploads SET status = $2, job_slug = $3, error = $4, finished_at = now() WHERE id = $1`,
    [id, status, fields.job_slug ?? null, fields.error ?? null],
  );

async function main() {
  const up = (await client.query(
    `SELECT u.*, c.name, c.sold_at FROM job_uploads u JOIN customers c ON c.slug = u.slug WHERE u.id = $1`,
    [id],
  )).rows[0];
  if (!up) throw new Error(`no job_uploads row ${id}`);
  const slug = up.slug;
  const dir = workDir(slug);
  // The business, neighborhoods, services and trade come from widget.json (widget/setup.mjs).
  const widget = readJson(join(dir, 'widget.json'));
  const business = widget.business;
  const area = widget.areas.find((a) => a.slug === up.area);
  const services = widget.services.map((s) => s.name);
  // The trade decides what counts as real work and how the job is written up.
  const { jobs: words } = await nicheWords(widget.niche);

  // 1. Photos from R2 into a holding folder, named after the upload so a re-run overwrites its own files.
  const holdDir = join(dir, 'uploads', id);
  const imgDir = join(dir, 'jobs');
  mkdirSync(holdDir, { recursive: true });
  const files = [];
  // Before the sale this is a prospect trying the tool (a practice link): their post always goes up, since nobody is there
  // to tap "Post it anyway", and it is cleared at hand-off (widget/sold.mjs runs jobs/clear.mjs).
  const practice = !up.sold_at;
  for (const [i, key] of up.photo_keys.entries()) {
    const name = `owner-${id.slice(0, 8)}-${i + 1}.jpg`;
    await getFile(key, join(holdDir, name), { local });
    files.push(name);
  }

  // 2. Claude: keep or hold, and the words.
  const anthropic = new Anthropic();
  const content = [
    {
      type: 'text',
      text: [
        `Business: ${business}`,
        `Service names: ${services.join(' | ')}`,
        `Neighborhood: ${area?.name ?? 'not given'}`,
        `Service the owner picked: ${up.service ?? 'not given'}`,
        `Owner's note: ${up.note ? JSON.stringify(up.note) : 'none'}`,
        ...(args.force || practice ? ['The business confirmed these photos are from this job: set keep true and write the text from what you can see.'] : []),
        `${files.length} photo${files.length > 1 ? 's' : ''} follow, in order.`,
      ].join('\n'),
    },
    ...files.map((f) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: readFileSync(join(holdDir, f)).toString('base64') } })),
  ];
  const res = await anthropic.beta.messages.stream({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: betaZodOutputFormat(outSchema) },
    system: systemFor(words),
    messages: [{ role: 'user', content }],
  }).finalMessage();
  if (res.stop_reason === 'refusal') throw new Error('job review refused');
  const out = res.parsed_output;
  if (!out) throw new Error(`no parsed output (stop: ${res.stop_reason})`);
  const cost = +(res.usage.input_tokens * PRICE.input + res.usage.output_tokens * PRICE.output).toFixed(4);
  appendFileSync(join(WORK, 'usage.jsonl'), JSON.stringify({ slug, stage: 'owner-job', upload: id, at: new Date().toISOString(), model: MODEL, photos: files.length, keep: out.keep, cost }) + '\n');

  if (!out.keep && !args.force && !practice) {
    await finish('held', { error: out.reason || words.heldReason });
    console.log(`HELD  ${slug}  upload ${id}: ${out.reason}`);
    await heldAlert({ business, slug, area, up, reason: out.reason, photos: files.map((f) => join(holdDir, f)) });
    return;
  }

  // 3. Add it and sync R2.
  mkdirSync(imgDir, { recursive: true });
  for (const f of files) copyFileSync(join(holdDir, f), join(imgDir, f));
  const jobs = readJobs(slug);
  const title = (out.title || up.service || 'Recent job').trim();
  const base = slugify(title) || 'recent-job';
  const taken = new Set([...jobs.map((j) => j.slug), ...RESERVED_JOB_SLUGS]);
  let jobSlug = base;
  for (let n = 2; taken.has(jobSlug); n++) jobSlug = `${base}-${n}`;
  const service = up.service ?? (out.service && services.includes(out.service) ? out.service : null);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()); // YYYY-MM-DD
  const job = {
    slug: jobSlug,
    title,
    summary: (out.summary || words.fallbackSummary(service)).trim(),
    ...(service ? { service } : {}),
    ...(area ? { area: area.slug } : {}),
    date: today,
    photos: files.map((f, i) => ({ src: `jobs/${f}`, alt: (out.alts[i] || `${title}, photo ${i + 1}`).trim() })),
    source: 'owner',
  };
  writeJobs(slug, [job, ...jobs]);

  try {
    await makeThumbs(slug, files);
    await syncStore(slug, { local });
  } catch (e) {
    // Take it back out, so the next sync doesn't ship a job (or photos) nobody checked.
    writeJobs(slug, jobs);
    for (const f of files) {
      rmSync(join(imgDir, f), { force: true });
      rmSync(join(imgDir, thumbName(f)), { force: true });
    }
    throw e;
  }
  rmSync(holdDir, { recursive: true, force: true });

  // The job's own page: on their jobs domain once it is live, else on the widget host.
  const pages = widget.jobs_domain && widget.jobs_domain_live_at ? `https://${widget.jobs_domain}` : `${WIDGET_BASE}/${slug}`;
  const where = `${pages}/${jobSlug}`;
  await finish('posted', { job_slug: jobSlug });
  console.log(`POSTED ${where}  ($${cost})`);
  await notify(`${practice ? 'Practice job' : 'Job'} posted on ${business}: ${where}\n"${title}"${area ? ` in ${area.name}` : ''}, ${files.length} photo${files.length > 1 ? 's' : ''}.\nTake it down: node jobs/remove.mjs --slug ${slug} --job ${jobSlug}`);
}

try {
  await main();
} catch (e) {
  await finish('failed', { error: String(e.message ?? e).slice(0, 4000) }).catch(() => {});
  console.error(`FAILED upload ${id}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
