// What one widget customer costs to run each month. The AI part is measured (work/usage.jsonl,
// the owner-job lines jobs/post.mjs writes: one Claude call per posted job). The rest is Cloudflare, priced from the rates below,
// which are what Cloudflare published when this was written (2026-12-04): confirm them on the billing page after the first few
// installs, then edit RATES. The one-time sale is $497 (Stripe); no monthly fee is charged yet.
// Usage: node widget/costs.mjs [--jobs 10] [--views 3000] [--customers 50]
//   --jobs       jobs the owner posts per month (default 10)
//   --views      homepage views per month on the customer's site (default 3000)
//   --customers  how many widget customers in total, for the custom-hostname allowance (default 50)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WORK, cliArgs } from '../lib.mjs';

export const RATES = {
  r2_storage_gb_month: 0.015, // after the first 10 GB free
  r2_class_b_per_million: 0.36, // reads, after 10M free
  worker_per_million: 0.3, // after 10M included in the $5 plan
  hostname_per_month: 0.1, // custom hostnames after the first 100
  hostnames_free: 100,
};
export const PER_JOB = { photos: 3, photo_mb: 0.4, thumb_mb: 0.06 }; // a post is up to 6 photos; 3 is typical
export const REQUESTS_PER_VIEW = 8; // script, jobs.json, the visible thumbnails (the rest are lazy)

/** Measured AI cost per posted job from usage.jsonl lines, or null when there are none. */
export function measuredAi(lines) {
  const costs = lines.filter((l) => l.stage === 'owner-job' && typeof l.cost === 'number').map((l) => l.cost);
  if (!costs.length) return null;
  return { n: costs.length, avg: costs.reduce((a, b) => a + b, 0) / costs.length, min: Math.min(...costs), max: Math.max(...costs) };
}

/** Monthly cost of one customer at the marginal rates (nothing assumed free), so it is an upper bound. */
export function estimate({ jobs = 10, views = 3000, customers = 50, aiPerJob }) {
  const gb = (jobs * 12 * PER_JOB.photos * (PER_JOB.photo_mb + PER_JOB.thumb_mb)) / 1024; // a year of jobs kept
  const requests = views * REQUESTS_PER_VIEW;
  const parts = {
    'AI photo review': jobs * aiPerJob,
    'R2 storage (a year of jobs)': gb * RATES.r2_storage_gb_month,
    'R2 reads': (requests / 1e6) * RATES.r2_class_b_per_million,
    'Worker requests': (requests / 1e6) * RATES.worker_per_million,
    'Custom hostname (jobs.theirsite.com)': customers > RATES.hostnames_free ? RATES.hostname_per_month : 0,
  };
  return { parts, total: Object.values(parts).reduce((a, b) => a + b, 0), gb, requests };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = cliArgs();
  const file = join(WORK, 'usage.jsonl');
  const lines = existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } })
    : [];
  const ai = measuredAi(lines);
  const aiPerJob = ai?.avg ?? 0.009;
  const p = { jobs: Number(args.val('--jobs') ?? 10), views: Number(args.val('--views') ?? 3000), customers: Number(args.val('--customers') ?? 50), aiPerJob };
  const e = estimate(p);
  console.log(ai
    ? `AI review, measured: ${ai.n} posted jobs in work/usage.jsonl, avg $${ai.avg.toFixed(4)} (range $${ai.min.toFixed(4)} to $${ai.max.toFixed(4)})`
    : 'AI review: no owner-job lines in work/usage.jsonl yet; using $0.009 per job (the top of the earlier range)');
  console.log(`\nOne customer per month: ${p.jobs} jobs posted, ${p.views} homepage views, ${p.customers} widget customers in all\n`);
  for (const [k, v] of Object.entries(e.parts)) console.log(`  ${k.padEnd(40)} $${v.toFixed(4)}`);
  console.log(`  ${'-'.repeat(48)}\n  ${'Total (upper bound, nothing assumed free)'.padEnd(40)} $${e.total.toFixed(4)}`);
  console.log(`\nA year of this is $${(e.total * 12).toFixed(2)}, ${((e.total * 12 / 497) * 100).toFixed(1)}% of the $497 sale.`);
  console.log("Rates are Cloudflare's as published when written (see RATES in this file): confirm on the billing page.");
}
