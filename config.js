// Every name the widget shares with the outside world, in one place: hosts, the R2 bucket, the id customers' pages carry.
// Plain JS with no imports, so the Cloudflare Worker (worker/worker.js) and the Node scripts read the same values.
//
// These are still CallCatcher's names. Which domain and bucket the standalone widget runs on is an open decision
// (docs/split-plan.md, "Open decisions"); change them here and nowhere else.

// The widget's host: the embed script ({slug}.js), the job pages until a customer's jobs domain is live ({slug}/...),
// the iframe page ({slug}/embed), the private sales preview ({slug}/preview) and the owner's phone tool (p/{token}).
export const WIDGET_HOST = 'w.callcatcher.site';
export const WIDGET_BASE = `https://${WIDGET_HOST}`;

// The owner's Recent Jobs tool: {WIDGET_BASE}/p/{token}. On the widget host, so the standalone Worker needs one route.
export const POST_PATH = 'p';
export const ownerUrl = (token) => `${WIDGET_BASE}/${POST_PATH}/${token}`;

// Cloudflare for SaaS: a customer's jobs.theirsite.com points (CNAME) at this fallback origin. ops/domain.mjs.
export const SAAS_ZONE = 'callcatcher.site';
export const SAAS_FALLBACK = `customers.${SAAS_ZONE}`;

// The R2 bucket: widgets/{slug}/ (config, jobs, photos, preview), _owners/, _uploads/, _domains/, _takedown/.
export const BUCKET = 'recent-jobs-widget';

// The element id on a customer's page and the iframe message key. Changing these breaks every install already out there.
// Code that runs inside a page can't import this file and repeats them: widget/mockup.mjs (page functions),
// worker/widget-client.js and worker/widget-pages.js (embedPage).
export const MOUNT_ID = 'callcatcher-jobs';
export const MESSAGE_KEY = 'callcatcher';

// Job slugs a job can't take: they are paths of the widget's own pages.
export const RESERVED_JOB_SLUGS = ['embed', 'preview', 'preview.jpg', 'sitemap.xml', 'jobs', 'jobs.json'];
