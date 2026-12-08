import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expired, photoFiles, prefix, thumbName } from './store.mjs';

const job = (slug, date, src = `jobs/${slug}.jpg`) => ({ slug, title: slug, summary: 's', date, photos: [{ src, alt: 'a' }], source: 'owner' });

test('thumbName and photoFiles', () => {
  assert.equal(thumbName('owner-ab12-1.jpg'), 'owner-ab12-1-640.jpg');
  assert.deepEqual(photoFiles(job('x', '2026-12-01', 'jobs/owner-ab12-1.jpg')), ['owner-ab12-1.jpg', 'owner-ab12-1-640.jpg']);
  assert.equal(prefix('acme'), 'widgets/acme');
});

test('expired: older than 60 days only, undated never', () => {
  const jobs = [job('new', '2026-12-01'), job('edge', '2026-10-05'), job('old', '2026-10-04'), { ...job('seed', undefined) }];
  assert.deepEqual(expired(jobs, '2026-12-04').map((j) => j.slug), ['old']);
  assert.deepEqual(expired(jobs, '2026-12-04', 10).map((j) => j.slug), ['edge', 'old']);
});
