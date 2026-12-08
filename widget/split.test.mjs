// The pieces that replaced CallCatcher imports when the widget got its own repo (docs/split-plan.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { NICHES, nicheWords, niche } from '../lib.mjs';
import { jobsSchema } from '../jobs-schema.mjs';
import { ownerInfo } from '../ops/owner-link.mjs';
import { ownerUrl, WIDGET_BASE } from '../config.js';

test('every niche folder has valid words and a service lineup', async () => {
  assert.deepEqual(Object.keys(NICHES).sort(), ['cleaning', 'pressure-washing']);
  for (const name of Object.keys(NICHES)) {
    const w = await nicheWords(name);
    assert.match(w.postNote, /^e\.g\. /);
    assert.equal(typeof w.jobs.fallbackSummary(null), 'string');
  }
  assert.throws(() => niche('roofing'), /unknown niche/);
});

test('the pressure-washing example photos are here for the mockup; cleaning has none (mockup refuses it)', () => {
  assert.equal(readdirSync(niche('pressure-washing').images).filter((f) => f.endsWith('.webp')).length, 6);
});

test('jobs schema: widget photo paths pass, duplicates and street addresses fail', () => {
  const j = { slug: 'a', title: 'T', summary: 'S', date: '2026-12-01', photos: [{ src: 'jobs/x.jpg', alt: 'x' }], source: 'owner' };
  assert.equal(jobsSchema.parse([j]).length, 1);
  assert.throws(() => jobsSchema.parse([j, j]), /duplicate job slugs/);
  assert.throws(() => jobsSchema.parse([{ ...j, place: '12 Main St' }]));
});

test('owner info: practice link goes to their job pages with the buy link; after the sale to their own site', async () => {
  const w = { business: 'Acme', niche: 'pressure-washing', site_url: 'https://acme.example', areas: [{ slug: 'tucker-ga', name: 'Tucker' }], services: [{ name: 'House Washing' }] };
  process.env.STRIPE_WIDGET_LINK = 'https://buy.stripe.com/test_x';
  const trial = await ownerInfo('acme-1a2b', { sold_at: null }, w);
  assert.equal(trial.trial, true);
  assert.equal(trial.site_url, `${WIDGET_BASE}/acme-1a2b/`);
  assert.match(trial.buy_url, /client_reference_id=acme-1a2b/);
  assert.match(trial.post_note, /Driveway/);
  const sold = await ownerInfo('acme-1a2b', { sold_at: new Date() }, w);
  assert.equal(sold.trial, false);
  assert.equal(sold.site_url, 'https://acme.example');
  assert.equal(sold.buy_url, undefined);
  assert.equal(ownerUrl('tok'), `${WIDGET_BASE}/p/tok`);
});
