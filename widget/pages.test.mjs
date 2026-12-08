import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageLabel, indexPage, jobPage, sitemap } from '../worker/widget-pages.js';

const cfg = { business: 'Acme <Wash> Co', phone: '(404) 555-0100', site_url: 'https://acme.com', areas: { 'tucker-ga': 'Tucker' }, brand: { accent: '#c2410c' }, pages_url: 'https://jobs.acme.com', indexable: false, logo_url: '/logo.png' };
const jobs = [
  { slug: 'a', title: 'Driveway "wash"', summary: 'We <b>washed</b> it.', area: 'tucker-ga', date: '2026-12-02', photos: [{ src: 'jobs/p1.jpg', alt: 'x' }, { src: 'jobs/p2.jpg', alt: 'y', role: 'after' }], source: 'owner' },
  { slug: 'b', title: 'Deck', summary: 's', photos: [{ src: 'jobs/p3.jpg', alt: 'z' }], source: 'owner' },
];
const now = new Date('2026-12-04T12:00:00Z');

test('ageLabel follows the widget rule', () => {
  assert.equal(ageLabel('2026-12-04', now), 'Today');
  assert.equal(ageLabel('2026-12-02', now), '2 days ago');
  assert.equal(ageLabel('2026-11-20', now), '2 weeks ago');
  assert.equal(ageLabel('2026-09-01', now), null);
  assert.equal(ageLabel(undefined, now), null);
});

test('job page: escaped, canonical on the jobs domain, noindex until live, more jobs strip', () => {
  const h = jobPage(cfg, jobs[0], jobs, { prefix: '', now });
  assert.ok(h.includes('Driveway &quot;wash&quot;') && !h.includes('<b>washed'));
  assert.ok(h.includes('<link rel="canonical" href="https://jobs.acme.com/a">'));
  assert.ok(h.includes('noindex'));
  assert.ok(h.includes('tel:+14045550100') && h.includes('href="https://acme.com"'));
  assert.ok(h.includes('More recent jobs') && h.includes('href="/b"') && h.includes('/jobs/p3-640.jpg'));
  assert.ok(h.includes('<span class="tag">After</span>') && h.includes('Tucker'));
  assert.ok(jobPage({ ...cfg, indexable: true }, jobs[0], jobs, { prefix: '' }).includes('index,follow'));
});

test('fallback host prefixes links with the slug', () => {
  const h = indexPage(cfg, jobs, { prefix: '/acme-1a2b', now });
  assert.ok(h.includes('href="/acme-1a2b/a"') && h.includes('/acme-1a2b/jobs/p1-640.jpg') && h.includes('src="/acme-1a2b/logo.png"') === false);
});

test('empty index and sitemap', () => {
  assert.ok(indexPage(cfg, [], { prefix: '', now }).includes('Our newest jobs go up here'));
  const x = sitemap(cfg, jobs);
  assert.ok(x.includes('<loc>https://jobs.acme.com/</loc>') && x.includes('<loc>https://jobs.acme.com/b</loc>'));
});
