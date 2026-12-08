import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig } from './publish.mjs';
import { widgetScript } from '../worker/widget-client.js';

const widget = { slug: 'acme-1a2b', business: 'Acme "Wash" Co', phone: '(404) 555-0100', phone_e164: '+14045550100', site_url: 'https://acme.com', areas: [{ slug: 'tucker-ga', name: 'Tucker' }], place_id: 'x' };
const brand = { accent: '#c2410c', on_accent: '#fff', font_body: 'Georgia, serif', notes: ['private'], logo_file: 'brand/logo.png', bg: null };

test('config carries brand fields and the display phone, nothing private', () => {
  const c = buildConfig(widget, brand);
  assert.deepEqual(c.areas, { 'tucker-ga': 'Tucker' });
  assert.deepEqual(c.brand, { accent: '#c2410c', on_accent: '#fff', font_body: 'Georgia, serif' });
  assert.equal(JSON.stringify(c).includes('+1404'), false);
  assert.equal(c.pages_url, 'https://w.callcatcher.site/acme-1a2b');
  assert.equal(c.indexable, false);
});

test('pages_url moves to their jobs domain only once it is live', () => {
  assert.equal(buildConfig({ ...widget, jobs_domain: 'jobs.acme.com' }, brand).pages_url, 'https://w.callcatcher.site/acme-1a2b');
  assert.equal(buildConfig({ ...widget, jobs_domain: 'jobs.acme.com', jobs_domain_live_at: 'x' }, brand, { live: true }).pages_url, 'https://jobs.acme.com');
});

test('the script parses, with quotes and line separators in the business name', () => {
  const c = { ...buildConfig(widget, brand), slug: 'acme', base: 'https://w.callcatcher.site' };
  c.business += String.fromCharCode(0x2028);
  const js = widgetScript(c);
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes(String.fromCharCode(0x2028)));
});
