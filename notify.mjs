// Tell a person something happened (a site went live, a build failed, a lander is up).
// Sends to every channel configured, else only prints. Never throws: a failed alert must not fail a build.
//   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID   Telegram message
//   NOTIFY_WEBHOOK_URL                      POST {"text": "..."} (Slack/Discord-style incoming webhooks, n8n, ...)
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib.mjs';

export async function notify(text) {
  loadEnv();
  console.log(`NOTIFY  ${text.replace(/\n/g, ' | ')}`);
  const sends = [];
  const { TELEGRAM_BOT_TOKEN: bot, TELEGRAM_CHAT_ID: chat, NOTIFY_WEBHOOK_URL: hook } = process.env;
  if (bot && chat) {
    sends.push(fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    }).then((r) => { if (!r.ok) throw new Error(`Telegram HTTP ${r.status}`); }));
  }
  if (hook) {
    sends.push(fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }) })
      .then((r) => { if (!r.ok) throw new Error(`NOTIFY_WEBHOOK_URL HTTP ${r.status}`); }));
  }
  for (const r of await Promise.allSettled(sends)) if (r.status === 'rejected') console.warn(`notify failed: ${r.reason.message}`);
}

// node notify.mjs "test message"   - check the configured channels.
// fileURLToPath: the project path has spaces, which the raw file:// URL percent-encodes.
if (fileURLToPath(import.meta.url) === process.argv[1]) await notify(process.argv.slice(2).join(' ') || 'callcatcher notify test');
