import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewPage, sampleJobs } from './mockup.mjs';

const widget = { areas: [{ slug: 'tucker-ga', name: 'Tucker' }, { slug: 'decatur-ga', name: 'Decatur' }] };
const ex = (n) => ({ slug: `j${n}`, title: `Job ${n}`, summary: 's', place: 'Fictional Hills', source: 'owner', date: '2026-01-01', photos: [{ src: `/images/jobs/job-${n}-before.webp`, alt: 'a', role: 'before' }] });

test('sample jobs use the customer areas, fresh dates and jpg paths, never the fictional place', () => {
  const jobs = sampleJobs([ex(1), ex(2), { ...ex(3), photos: [] }], widget, new Date('2026-12-04T12:00:00Z'));
  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs.map((j) => j.date), ['2026-12-02', '2026-11-29']);
  assert.deepEqual(jobs.map((j) => j.area), ['tucker-ga', 'decatur-ga']);
  assert.equal(jobs[0].photos[0].src, 'jobs/job-1-before.jpg');
  assert.ok(jobs.every((j) => !('place' in j)));
});

test('a niche with no example jobs gives none (the script then refuses)', () => {
  assert.deepEqual(sampleJobs([], widget), []);
});

test('preview page: noindex, escaped, both buttons, and a note that it is a mockup', () => {
  const h = previewPage({ business: 'A & B <Co>', siteUrl: 'https://ab.com', practiceUrl: 'https://w.callcatcher.site/p/tok', buyUrl: 'https://buy.stripe.com/x' });
  assert.ok(h.includes('noindex') && h.includes('A &amp; B &lt;Co&gt;') && h.includes('Try the Recent Jobs tool') && h.includes('Add it to my site') && h.includes('A mockup'));
  assert.ok(!previewPage({ business: 'x', siteUrl: 'https://x.com', practiceUrl: null, buyUrl: null }).includes('class="b p"'));
});
