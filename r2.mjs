// The widget's R2 bucket (config.js BUCKET): widgets/{slug}/ per customer, plus _owners/, _uploads/, _domains/, _takedown/.
// The Worker reads it per request. Any machine with Cloudflare auth can write it (npx wrangler login, or CLOUDFLARE_API_TOKEN).
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './lib.mjs';
import { BUCKET } from './config.js';

export const SITES_BUCKET = BUCKET;
const WRANGLER = join(ROOT, 'node_modules/.bin/wrangler');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.woff': 'font/woff',
};
// Revalidated on every load at the edge; the Worker sets the real cache-control per response.
const cacheFor = () => 'public, max-age=0, must-revalidate';

/** wrangler, from worker/ (the Worker's config, so --local is the same store `wrangler dev` reads). */
function wrangler(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [WRANGLER, ...args], { cwd: join(ROOT, 'worker'), env: process.env });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out)
      : reject(new Error(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${(err || out).trim().split('\n').slice(-8).join('\n')}\nAuth: npx wrangler login, or CLOUDFLARE_API_TOKEN in .env.`))));
  });
}
// Pinned, because `r2 bulk put --local` otherwise writes to ~/.wrangler instead of the store `wrangler dev` reads.
const LOCAL_STATE = join(ROOT, 'worker/.wrangler/state');
const where = (local) => (local ? ['--local', '--persist-to', LOCAL_STATE] : ['--remote']);

/** Upload files ({key: path}), one bulk call per content type. */
export async function putFiles(files, { local = false } = {}) {
  const groups = new Map();
  for (const [key, file] of Object.entries(files)) {
    const type = TYPES[extname(key).toLowerCase()] ?? 'application/octet-stream';
    const cache = cacheFor(key);
    const g = `${type}\n${cache}`;
    if (!groups.has(g)) groups.set(g, { type, cache, items: [] });
    groups.get(g).items.push({ key, file });
  }
  const tmp = mkdtempSync(join(tmpdir(), 'rjw-r2-'));
  try {
    let i = 0;
    for (const { type, cache, items } of groups.values()) {
      const list = join(tmp, `${i++}.json`);
      writeFileSync(list, JSON.stringify(items));
      await wrangler(['r2', 'bulk', 'put', SITES_BUCKET, '--filename', list, '--content-type', type, '--cache-control', cache, '--force', ...where(local)]);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Delete one key from the widget bucket. */
export async function deleteKey(key, { local = false } = {}) {
  await wrangler(['r2', 'object', 'delete', `${SITES_BUCKET}/${key}`, ...where(local)]);
}

/** Download one key from the widget bucket to a local file (an owner's job photo). */
export async function getFile(key, file, { local = false } = {}) {
  await wrangler(['r2', 'object', 'get', `${SITES_BUCKET}/${key}`, '--file', file, ...where(local)]);
}
