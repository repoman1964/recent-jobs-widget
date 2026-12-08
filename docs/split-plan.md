# Splitting the Recent Jobs widget out of CallCatcher

Started 2026-12-08. Decision (user, 2026-12-08): the widget becomes **fully standalone**. It gets its own repo, its own Worker, its own copy of the posting flow and its own tables. Nothing is shared with CallCatcher at runtime. The repo lives locally in `PROJECTS/RECENT_JOBS_WIDGET` for now, with no GitHub remote yet.

Source: CallCatcher branch `recent-jobs-widget` (phases 1-8, `edad28b`), plus the phone-link to-do from `017ce5e` on `widget-and-doorbell`.

## Status

| Step | State |
|---|---|
| 1. Code copied and rewired to run on its own | **Done.** 27 tests pass (the original 23 plus 4 new ones). The Worker bundles. All routes were checked under `wrangler dev` against local R2. |
| 2. Open decisions below | Waiting on the user |
| 3. Infrastructure: bucket, database, Worker routes, webhook, Telegram button, Stripe | Not started (depends on 2) |
| 4. First end-to-end run: setup, brand, publish, owner link, a real post through the AI review | Not started (depends on 3) |
| 5. Take the widget out of CallCatcher | Not started. Do this only after 4 works. See the last section. |

Nothing is deployed. Nothing in CallCatcher was changed.

## Where things went

| CallCatcher (`build-site/`) | Here | What changed |
|---|---|---|
| `widget/*.mjs` + tests | `widget/` | Imports point at the local copies. `setup.mjs` and `sold.mjs` use `customers` instead of `builds` rows with `product = 'widget'`. `mockup.mjs` reads the photos from `niches/{n}/images/` and uploads the preview to `widgets/{slug}/preview.*` (it used to be `{slug}.callcatcher.site/widget`). |
| `push/worker.js` (the widget parts) | `worker/worker.js` | Only widget routes are left. The owner's phone tool moved from `post.callcatcher.site/{token}` to `{WIDGET_HOST}/p/{token}`, so the Worker needs one host. The R2 binding is `STORE`. Job forwarding uses its own secret (`JOB_WEBHOOK_SECRET`, header `x-widget-secret`). A takedown also blocks new posts. |
| `push/widget-client.js`, `widget-pages.js`, `post-page.js` | `worker/` | Post page: token paths changed, and the wording now fits a business that already has a website ("Add it to my website", not "Get your website"; a practice post goes to their Recent Jobs page). |
| `push/owner-link.mjs`, `domain.mjs`, `takedown.mjs` | `ops/` | Widget-only. `owner.json` now carries `post_note`, so the Worker needs no niche data. A practice link's "Open it" goes to their job pages on the widget host, not their homepage, because the widget isn't installed there yet. The jobs domain is stored on `customers.jobs_domain`. A takedown of a paying customer needs `--force`. |
| `jobs/post.mjs`, `remove.mjs`, `clear.mjs` | `jobs/` | Only the widget path is left: no site rebuild or deploy. The Telegram button sends `wpost:{id}`. Job slugs can't take reserved names like `embed` or `preview`. The "Posted" alert links to the job's own page. |
| `worker.mjs` (the `job_uploads` queue only) | `queue.mjs` | Default poll is 60 s, not 10 s (see the Neon note below). |
| `lib.mjs` | `lib.mjs` | Only what the widget uses. `nichePrompts` became `nicheWords`, reading `niches/{n}/niche.mjs`. |
| `push/r2.mjs` | `r2.mjs` | Bucket name comes from `config.js`; whole-site sync removed. |
| `notify.mjs` | `notify.mjs` | Unchanged. |
| `templates/site/src/content-schema.ts` (`jobsSchema`) | `jobs-schema.mjs` | The same zod rules, no Astro. |
| `niches/{n}/prompts.mjs` (`jobs`), `pages.mjs` (`postNote`), `starter-pack.json`, example jobs + photos | `niches/{n}/` | Only the widget parts. |
| `generator/data/atlanta-areas.json` | `data/` | Copied. |
| `db/schema.sql` (`builds`, `job_uploads`, `do_not_contact`) | `db/schema.sql` | Uses its own `customers` table. Same slug rule, so a business has the same slug in both. |
| `docs/widget-install.md`, `docs/recent-jobs-widget-plan.md` | `docs/install.md`, `docs/plan.md` | Install paths updated. The plan is kept as written. |

Every hostname, the bucket name and the embed id are in `config.js`. Three places can't read it and repeat the embed id `callcatcher-jobs`: code that runs inside the page in `widget/mockup.mjs`, `worker/widget-client.js`, and the iframe message in `worker/widget-pages.js`.

## Open decisions

These are the user's call. The code works with the values in `config.js` either way.

1. **Domain and brand.** It still runs on `w.callcatcher.site`, and customers' pages carry `id="callcatcher-jobs"`.
   - Keeping the domain is the least work: add a route `w.callcatcher.site/*` to this Worker. It is more specific than CallCatcher's `*/*`, so it wins.
   - A domain of its own makes the widget truly independent, but needs a new Cloudflare zone.
   - Either way, the embed id must stay as it is for any install already out there. There are none yet, so this is the cheap moment to rename it.
2. **Customers' jobs domains (`jobs.theirsite.com`).** These are Cloudflare for SaaS custom hostnames on the `callcatcher.site` zone, and that zone's `*/*` route sends them to CallCatcher's Worker. Three options:
   - (a) The widget gets its own zone with SaaS enabled (`ops/domain.mjs --setup` on it). This is the cleanest.
   - (b) Stay on CallCatcher's zone and have CallCatcher's Worker hand `_domains` hits marked as widget to this Worker through a service binding. That keeps a runtime link.
   - (c) No jobs domains for now: pages stay on the widget host.
3. **R2 bucket.** The default is a new bucket, `recent-jobs-widget` (`npx wrangler r2 bucket create recent-jobs-widget`).
4. **Database.** A new Neon project would get its own free compute hours. A new database inside CallCatcher's Neon project would share them. Whichever it is, apply `db/schema.sql` there.
5. **Do-not-contact list.** CallCatcher and the widget text the same kind of prospects, often from the same phone. A STOP sent to one must reach the other. Options: one shared list (the only runtime link left), or `widget/setup.mjs` also checking CallCatcher's list by API. This one matters for compliance, so it shouldn't stay unsettled.
6. **Queue trigger.** `queue.mjs` polls the database like CallCatcher's worker did, which is what used up Neon's free hours in November. Options:
   - Run it from a timer with `--once`.
   - Port the tabled queue doorbell.
   - Have the Worker write the `job_uploads` row itself and ring the queue directly, which also removes the n8n webhook.
7. **n8n.** Three workflows need widget versions or branches: the job webhook (inserts `job_uploads`), "Telegram buttons" (handles `wpost:{id}`) and "Stripe payments" (sets `customers.paid_at` for the $497 link).
8. **Where `queue.mjs` runs.** It could go on the same VPS as CallCatcher's worker as a second systemd service, or somewhere else.

## Taking the widget out of CallCatcher (step 5, after the first end-to-end run here)

Nothing has been merged to CallCatcher's `main`, so it may be enough to leave `recent-jobs-widget` unmerged, keep `multi-niche-templates` going without it, and delete the branch once this repo is live. If widget code does land in CallCatcher first, this is what to remove:

- `build-site/widget/`, `push/widget-client.js` and `push/widget-pages.js`
- The widget branches in `jobs/post.mjs`, `remove.mjs`, `clear.mjs`, `push/owner-link.mjs`, `push/domain.mjs` and `push/worker.js` (the `w.callcatcher.site` host and `mapped.widget`)
- `widgetPaymentLink` in `lib.mjs`
- `docs/widget-install.md`

Keep in CallCatcher:

- `e164` / `fetchListing` moving into `lib.mjs`, since `intake.mjs` uses them too
- The `builds.product` column (harmless)
