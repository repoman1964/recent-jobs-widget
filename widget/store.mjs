// Where a customer's jobs live: R2 under widgets/{slug}/, which the Worker (worker/worker.js) reads:
//   widgets/{slug}/jobs.json            the jobs, jobs-schema.mjs (the same shape as a CallCatcher site's), newest first
//   widgets/{slug}/jobs/{file}.jpg      each photo, at most 1600px
//   widgets/{slug}/jobs/{file}-640.jpg  a 640px copy for the widget's cards
// A photo's `src` in jobs.json is "jobs/{file}.jpg", relative to widgets/{slug}/.
// work/{slug}/jobs.json and work/{slug}/jobs/ are the local copy, and syncStore() makes R2 match it.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { readJson, workDir, writeJson } from '../lib.mjs';
import { jobsSchema } from '../jobs-schema.mjs';
import { deleteKey, putFiles } from '../r2.mjs';

export const EXPIRY_DAYS = 60;
export const THUMB = 640;

export const prefix = (slug) => `widgets/${slug}`;
export const thumbName = (file) => file.replace(/\.jpe?g$/i, '') + `-${THUMB}.jpg`;

/** Jobs older than `days` by their date (a job without one never expires), as of `today` (YYYY-MM-DD). */
export function expired(jobs, today, days = EXPIRY_DAYS) {
  const cutoff = new Date(`${today}T00:00:00Z`).getTime() - days * 86_400_000;
  return jobs.filter((j) => j.date && new Date(`${j.date}T00:00:00Z`).getTime() < cutoff);
}

/** The file names a job's photos use on disk (the 1600px one and its thumbnail). */
export const photoFiles = (job) => job.photos.flatMap((p) => { const f = basename(p.src); return [f, thumbName(f)]; });

/** Write the 640px copy next to each photo in dir/jobs/ (skips any that exist). */
export async function makeThumbs(slug, files) {
  const dir = join(workDir(slug), 'jobs');
  for (const f of files) {
    const out = join(dir, thumbName(f));
    if (!existsSync(out)) await sharp(join(dir, f)).rotate().resize({ width: THUMB, withoutEnlargement: true }).jpeg({ quality: 80 }).toFile(out);
  }
}

export const readJobs = (slug) => {
  const f = join(workDir(slug), 'jobs.json');
  return existsSync(f) ? readJson(f) : [];
};

/** Validate (jobs-schema.mjs), then save the local jobs.json. */
export function writeJobs(slug, jobs) {
  mkdirSync(workDir(slug), { recursive: true });
  writeJson(join(workDir(slug), 'jobs.json'), jobsSchema.parse(jobs));
}

/**
 * Make R2's widgets/{slug}/ match the local copy: upload jobs.json and every photo it uses, and delete the R2 photos of
 * jobs in `gone` (jobs just removed or expired). Photos go up before jobs.json, so the Worker never lists a missing one.
 */
export async function syncStore(slug, { local = false, gone = [] } = {}) {
  const dir = join(workDir(slug), 'jobs');
  const jobs = readJobs(slug);
  const files = {};
  for (const f of new Set(jobs.flatMap(photoFiles))) {
    if (!existsSync(join(dir, f))) throw new Error(`jobs.json lists ${f} but work/${slug}/jobs/ has no such file`);
    files[`${prefix(slug)}/jobs/${f}`] = join(dir, f);
  }
  if (Object.keys(files).length) await putFiles(files, { local });
  await putFiles({ [`${prefix(slug)}/jobs.json`]: join(workDir(slug), 'jobs.json') }, { local });
  const keep = new Set(jobs.flatMap(photoFiles));
  for (const f of new Set(gone.flatMap(photoFiles))) {
    if (keep.has(f)) continue;
    await deleteKey(`${prefix(slug)}/jobs/${f}`, { local }).catch((e) => console.warn(`R2 ${f}: ${String(e.message).split('\n')[0]}`));
    rmSync(join(dir, f), { force: true });
  }
}

/** Take jobs out (by job slug) and sync. Returns the jobs removed. */
export async function removeJobs(slug, jobSlugs, { local = false } = {}) {
  const jobs = readJobs(slug);
  const gone = jobs.filter((j) => jobSlugs.includes(j.slug));
  if (!gone.length) return [];
  writeJobs(slug, jobs.filter((j) => !gone.includes(j)));
  await syncStore(slug, { local, gone });
  return gone;
}

/** Remove the jobs past the expiry window. Returns the jobs removed. */
export async function expireJobs(slug, today, { local = false, days = EXPIRY_DAYS } = {}) {
  return removeJobs(slug, expired(readJobs(slug), today, days).map((j) => j.slug), { local });
}

export const hasStoreFiles = (slug) => existsSync(join(workDir(slug), 'jobs')) && readdirSync(join(workDir(slug), 'jobs')).length > 0;
