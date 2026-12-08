// What one customer's jobs.json holds. Copied from CallCatcher's site template (build-site/templates/site/src/content-schema.ts,
// `job` and `jobsSchema`) so the two stay readable by each other; the widget no longer imports the Astro template.
// Location is a neighborhood or city, never a street address.
import { z } from 'zod';

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase-hyphenated slug');

export const jobSchema = z.object({
  slug,
  title: text, // "Driveway and walkway wash"
  summary: text,
  service: text.optional(), // one of the customer's service names
  area: slug.optional(), // one of widget.json areas[].slug
  place: text.refine((s) => !/^\d+\s/.test(s), 'place is a neighborhood or city, not a street address').optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD').optional(),
  // role 'before' + 'after' on two photos of one job shows them side by side with Before/After labels.
  photos: z.array(z.object({ src: text, alt: text, role: z.enum(['before', 'after']).optional(), credit: z.string().optional(), credit_url: z.string().optional() })).min(1),
  source: z.enum(['gbp', 'owner']),
});

export const jobsSchema = z.array(jobSchema).superRefine((jobs, ctx) => {
  const slugs = jobs.map((j) => j.slug);
  const dupes = slugs.filter((s, i) => slugs.indexOf(s) !== i);
  if (dupes.length) ctx.addIssue({ code: 'custom', message: `duplicate job slugs: ${dupes.join(', ')}` });
});
