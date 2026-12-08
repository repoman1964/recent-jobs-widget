import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iframeSnippet, installKind, scriptSnippet } from './embed.mjs';
import { embedPage } from '../worker/widget-pages.js';

test('snippets and detection agree', () => {
  assert.equal(installKind(`<html>${scriptSnippet('acme-1a2b')}</html>`, 'acme-1a2b'), 'script');
  assert.equal(installKind(`<html>${iframeSnippet('acme-1a2b')}</html>`, 'acme-1a2b'), 'iframe');
  assert.equal(installKind(scriptSnippet('acme-1a2b'), 'other-0000'), null);
  assert.ok(!iframeSnippet('acme-1a2b').includes('</script><script'));
});

test('embed page opens links in the parent and reports its height', () => {
  const h = embedPage('acme-1a2b', 'https://w.callcatcher.site');
  assert.ok(h.includes('<base target="_top">') && h.includes('https://w.callcatcher.site/acme-1a2b.js') && h.includes("postMessage({callcatcher:'height'") && h.includes('noindex'));
});
