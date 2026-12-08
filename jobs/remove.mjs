// Take a job out of a customer's widget (a wrong photo, or the owner asked): out of work/{slug}/jobs.json, and its photos out
// of R2 widgets/{slug}/ (widget/store.mjs).
// Usage: node jobs/remove.mjs --slug <slug> --job <job slug> [--local]   --local: `wrangler dev`'s local R2 (testing)
import { cliArgs } from '../lib.mjs';
import { readJobs, removeJobs } from '../widget/store.mjs';

const args = cliArgs();
const [slug] = args.slugs;
const jobSlug = args.val('--job');
if (!slug || !jobSlug) {
  console.error('Pass --slug <customer slug> --job <job slug> (the end of the job page URL).');
  process.exit(2);
}
const jobs = readJobs(slug);
if (!jobs.some((j) => j.slug === jobSlug)) {
  console.error(`No job "${jobSlug}" in work/${slug}/jobs.json. Jobs: ${jobs.map((j) => j.slug).join(', ') || 'none'}`);
  process.exit(1);
}
await removeJobs(slug, [jobSlug], { local: args.has('--local') });
console.log(`REMOVED ${jobSlug} from widgets/${slug}`);
