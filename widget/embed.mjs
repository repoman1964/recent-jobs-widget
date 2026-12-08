// The two pieces of code that go on a customer's site. Pure strings, so they are easy to test and
// the runbook (docs/install.md) and verify.mjs agree on exactly what is installed.
//   scriptSnippet  the normal install: a placeholder div and one script tag (the widget draws into the page, so Google sees it there)
//   iframeSnippet  the fallback for builders that only allow an iframe (Wix "Embed a site", some GoDaddy and Squarespace setups)
// Usage: node widget/embed.mjs --slug <slug> [--iframe]     prints the snippet to paste

import { pathToFileURL } from 'node:url';
import { cliArgs } from '../lib.mjs';
import { MESSAGE_KEY, MOUNT_ID, WIDGET_BASE } from '../config.js';

export const BASE = WIDGET_BASE;

export const scriptSnippet = (slug) => `<div id="${MOUNT_ID}"></div>\n<script src="${BASE}/${slug}.js" async></script>`;

export const iframeSnippet = (slug) =>
  `<iframe id="cc-jobs-${slug}" src="${BASE}/${slug}/embed" title="Recent jobs" width="100%" height="640" style="border:0;display:block" loading="lazy"></iframe>\n` +
  `<script>addEventListener("message",function(e){var d=e.data;if(d&&d.${MESSAGE_KEY}==="height"&&d.slug==="${slug}"){var f=document.getElementById("cc-jobs-${slug}");if(f)f.style.height=d.height+"px"}})</script>`;

/** Does this page's HTML carry our install? Which kind, or null. (A tag manager may add it later: verify.mjs also checks the rendered page.) */
export function installKind(html, slug) {
  if (html.includes(`${BASE}/${slug}.js`)) return 'script';
  if (html.includes(`${BASE}/${slug}/embed`)) return 'iframe';
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = cliArgs();
  const [slug] = args.slugs;
  if (!slug) { console.error('Pass --slug <slug>.'); process.exit(2); }
  console.log(args.has('--iframe') ? iframeSnippet(slug) : scriptSnippet(slug));
}
