# Recent Jobs Widget: build plan

> Copied from CallCatcher (`docs/recent-jobs-widget-plan.md` at commit 017ce5e, branch `widget-and-doorbell`) when the widget got its own repo on 2026-12-08. Paths below are CallCatcher's (`build-site/...`, `push/...`, `builds`); `docs/split-plan.md` maps them to this repo.

Drafted 2026-12-04. Status: Phase 1 built 2026-12-04 (`builds.product` column applied to Neon, `build-site/widget/setup.mjs`, `push/owner-link.mjs` reads `widget.json`); dry run passes, a real signup and owner link are untested. Phase 2 built 2026-12-04 (`build-site/widget/brand.mjs`; tested on 6 live prospect sites: 4 captured, 2 behind bot checks and skipped by design). Phase 3 built 2026-12-04 (`build-site/widget/store.mjs`; `jobs/post.mjs`, `remove.mjs` and `clear.mjs` branch on `builds.product`; store round trip tested against local R2, a full post through the AI review is untested). Phase 4 built 2026-12-04 (`push/widget-client.js`, Worker host `w.callcatcher.site`, `widget/publish.mjs`; tested locally in the browser pane, not yet deployed; the Shadow DOM indexing check below is still open). Phase 5 built 2026-12-04 (`push/widget-pages.js`, Worker serves `/{slug}/` pages on w.callcatcher.site and on a mapped jobs domain, `push/domain.mjs` marks widget domains; Worker logic tested with a fake bucket, not deployed; no live jobs domain set up yet). Phase 6 built 2026-12-04 (`build-site/widget/mockup.mjs`; tested on two live roofing sites as stand-ins, one inserted and one stitched; the upload and preview page path is untested because it needs a real widget row and owner link). Phase 7 built 2026-12-04 (`docs/widget-install.md`, `widget/embed.mjs`, `widget/verify.mjs`, an iframe page at `w.callcatcher.site/{slug}/embed`; verify tested against a local page only, builder click paths are from memory and unchecked until a first real install). Phase 8 built 2026-12-04 (`widget/sold.mjs`, `widget/costs.mjs`, `widgetPaymentLink` in `lib.mjs`). All eight phases are built on the branch; nothing is deployed and no real customer has gone through it. Still to do by hand: create the $497 Stripe Payment Link and set `STRIPE_WIDGET_LINK`, deploy the Worker, check the n8n "Stripe payments" workflow handles a widget slug, first real install.

## What we're selling

Recent Jobs as an add-on for a business that already has a website. The owner posts a job from their phone (the same tool and AI review as CallCatcher sites). It shows up in two places:

1. **The Recent Jobs widget:** a carousel on their own homepage, themed to match their site (their accent color, fonts, corner style). Neutral by default.
2. **Job pages:** each job gets its own page at `jobs.theirbusiness.com`, styled the same way, with their logo, phone number and a quote button back to their site.

We do the install: we paste the snippet into their site and set up the subdomain. The owner only posts jobs.

**Price (working):** $497 one time. Possibly followed by 3 free months, then a small monthly fee, decided once operating costs are measured (Phase 8).

**Opener:** a screenshot of their real homepage with the widget already in it, sent in the first text.

Out of scope for now: a WordPress plugin, posting to Google Business Profile, and checking which site builders prospects use.

## What carries over unchanged

- The owner's phone tool (`post.callcatcher.site/{token}`, `push/post-page.js`, `push/owner-link.mjs`)
- Uploads to R2 and the `job_uploads` queue, the server worker (`worker.mjs`) and the AI photo review (`jobs/post.mjs`, wording from `niches/{niche}/prompts.mjs`)
- The held flow (Telegram "Post it anyway"), take-down (`jobs/remove.mjs`, `push/takedown.mjs`) and 60-day expiry
- Cloudflare for SaaS custom hostnames (`push/domain.mjs`): the same setup now serves `jobs.theirbusiness.com`
- Practice links before the sale (trial mode in the post page)

## What's new

| Piece | Where |
| --- | --- |
| Product type on each customer: `site` or `widget` | Neon `builds` (or a new `widget_customers` table) |
| Setup file: services, areas, niche, site URL, phone | `work/{slug}/widget.json` |
| Brand file: colors, fonts, logo, corner radius, button style | `work/{slug}/brand.json` |
| Live jobs store (no site rebuild) | R2 `widgets/{slug}/jobs.json` + photos |
| The widget script and its embed | Worker route, e.g. `w.callcatcher.site/{slug}.js` |
| Job pages rendered by the Worker | `jobs.theirbusiness.com/{job}` (fallback `{slug}.callcatcher.site/work/{job}`) |
| Screenshot mockup tool | `widget/mockup.mjs` (Playwright) |
| Install runbook and install check | `docs/widget-install.md`, `widget/verify.mjs` |

## Phases

### Phase 1: Customer record and setup file
- Mark each customer as `site` or `widget` so every step knows which path to take.
- Build `widget.json` from their Google listing (the same lookup `intake.mjs` does) plus their site URL: business name, phone, niche, services (from the niche's starter pack, trimmed to what they offer), and neighborhoods (from the metro area facts, nearest to their address).
- Re-running `owner-link.mjs` works for widget customers too: it reads services and areas from `widget.json` instead of `site.json`.
- **Check first:** the Neon project was over its quota on 2026-11-25 (write-backs failing). Clear that before adding anything.

### Phase 2: Brand capture (`brand.json`)
- Load their homepage in Playwright (desktop and mobile) and read the computed styles: body font and heading font, text, background and link colors, the main button's background, text color and border radius, plus the logo (header image, else the og:image or favicon).
- Claude looks at the screenshot and the extracted values to pick the accent color and confirm the text on it is readable (it checks contrast).
- Output: `brand.json` with a fixed set of fields. Every field has a neutral default, and you can override any of them by hand.
- Fonts: we use their font only when it's a web font we can load. Otherwise we fall back to a system font stack. We never ship a paid font file.

### Phase 3: Jobs store and the posting path
- `jobs/post.mjs` branches on the product type. A `site` customer goes through rebuild and deploy, as today. A `widget` customer instead writes the job and its resized photos to R2 under `widgets/{slug}/`. Nothing gets built.
- It uses the same AI review, held flow, notifications and usage log.
- `jobs/remove.mjs` and the 60-day expiry work against the R2 store.
- Built: photos are stored at most 1600px plus a 640px copy (`{name}-640.jpg`) for the widget cards; a photo's `src` is `jobs/{file}.jpg`, relative to `widgets/{slug}/`. `expireJobs()` in `widget/store.mjs` removes jobs older than 60 days, but nothing calls it on a schedule yet (a site's jobs have no automatic expiry in code today either; decide how it runs in Phase 5 or 8).
- The jobs JSON uses the same schema as site jobs (`jobsSchema` in `templates/site/src/content-schema.ts`), so the two products never drift apart.

### Phase 4: The Recent Jobs widget
- The embed is one script tag plus a placeholder div. The Worker serves `{slug}.js` with their brand and jobs location built in.
- It renders inside a Shadow DOM, so their CSS can't break the widget and ours can't leak onto their page. Styling comes from `brand.json` through CSS variables.
- It matches the CallCatcher site's Recent Jobs section: the carousel, the "3 days ago" badges, before/after pairs, the neighborhood, and each card linking to its job page.
- Empty state: "Our newest jobs go up here as we finish them." We never show made-up jobs.
- Requirements: small (one file, no framework), lazy-loads images, accessible (keyboard, alt text), works on mobile.
- Fallback for builders that only allow iframes: the same widget as an iframe page. It displays the same, but Google credits the content to us, not their site.
- **SEO check needed:** the widget's main selling point is fresh local content on their page. Before building on it, confirm Google indexes content added by the script inside the Shadow DOM, using Search Console's URL Inspection on a test page. If it doesn't, render into the normal page instead (with tightly scoped class names).

### Phase 5: Job pages and the subdomain
- The Worker renders each job page from the R2 jobs file and `brand.json`. Each page has their logo and name, the photos (including before/after pairs), the summary, the neighborhood, their phone number, a quote button linking to their site's contact page, and a "More recent jobs" strip.
- Also served: a `/` index of all jobs, a sitemap, canonical URLs and LocalBusiness schema.
- We set up `jobs.theirbusiness.com` through `push/domain.mjs`: one DNS record at their DNS host. Until it's live, the pages use the callcatcher.site fallback.

### Phase 6: The screenshot opener
Tested 2026-12-04 on 10 Atlanta prospect sites (throwaway script): all 9 live sites gave a usable desktop shot.

- **How it works:** a headless browser loads their public homepage. The widget is added to that local copy only, and we take a screenshot. Their real site is never touched, and we never host a copy of their site.
- `widget/mockup.mjs --slug` does five things:
  - loads the page and scrolls it so lazy content loads
  - hides their floating elements (chat bubbles, sticky quote bars, builder badges)
  - places the widget right after the hero, choosing the spot by where things appear on screen, not their order in the code
  - captures one tall **desktop** shot (1366 wide) from the top of their homepage down through the widget
  - when the inserted widget lands in the wrong place (Wix and other CSS-grid layouts), falls back to stitching: screenshot their page, cut it below the hero, and splice the widget image in
- **Desktop only.** No mobile mockups; they're too fiddly to check quickly (decided 2026-12-04).
- **Real photos only.** No mockup is built without real job photos, never grey placeholder boxes (decided 2026-12-04). The script refuses to run unless the niche has a set of mockup photos. The cards carry a "Sample" label.
- **Fonts and colors:** the font comes from their paragraph text, not the body tag (GoDaddy sites leave the body on the browser default). The accent color needs the Phase 2 contrast check (Precision's lime was hard to read as text on white).
- Every mockup gets a quick look before it's sent. In the test, roughly 1 in 4 needed a tweak, usually moving the cut point (Hydro's cut went through its hero photo).
- Delivery: a private preview page (`{slug}.callcatcher.site/widget`, noindex) with the screenshot, a "Try the Recent Jobs tool" button (the practice link) and the buy button. The first text links to it.
- This fits the build-first texting flow: run brand capture, then the mockup, then send the text.

### Phase 7: Install (done by us)
- Runbook (`docs/widget-install.md`) for the builders we'll meet, covering how the owner gives us access, where the code goes, and where the iframe fallback goes:
  - WordPress
  - Wix
  - Squarespace
  - GoDaddy
  - Webflow
  - plain HTML
- Also in the runbook: adding the subdomain's DNS record at their DNS host. The welcome form already asks who manages their DNS.
- `widget/verify.mjs`: fetches their live homepage, confirms the snippet loads and the widget renders (Playwright), confirms `jobs.theirbusiness.com` serves over HTTPS, then marks the customer as installed.
- Hand-off: the owner gets their phone-tool link and is asked to post their first job, the same as site customers.

### Phase 8: Billing and operating costs
- Stripe: $497 one time. If we add a subscription, a single Checkout can take the one-time charge and start the subscription with a 90-day trial.
- Measured costs:
  - **AI review:** about $0.004–0.009 per posted job (`work/usage.jsonl`), so 10 posts a month is under $0.10.
  - **Cloudflare for SaaS hostnames:** the first 100 are free, then about $0.10 per hostname per month.
  - **R2 storage and Worker requests:** pennies per customer, within the plan we already pay for.
- Estimate: under $0.25 per customer per month. Confirm with Cloudflare's billing page after the first few installs.
- **Built (2026-12-04):** `node widget/costs.mjs [--jobs N --views N --customers N]` prints the monthly cost from the measured AI cost plus Cloudflare rates kept in `RATES` (as published when written, not re-checked). At 10 jobs and 3,000 homepage views a month the upper bound is about $0.09 per customer (AI review $0.07 of it, from 4 measured posts averaging $0.0071). A heavy customer (40 jobs, 100,000 views, past the 100 free hostnames) is about $0.92. A year at the typical rate is about 0.2% of the $497.
- **Payment link:** `STRIPE_WIDGET_LINK` in `build-site/.env` is the one-time $497 Stripe Payment Link (create it in Stripe; slug goes on as `client_reference_id`). While it is unset the widget never falls back to the $500 site link: the buy button is left out and the mockup script warns.
- **After payment:** `node widget/sold.mjs --slug <slug>` marks the sale (`builds.sold_built_at`), clears the practice posts, rewrites the owner link as a full link and republishes with `--live`.
- **Not built, undecided:** the optional monthly fee (open question 2). Stripe Checkout with a one-time charge plus a 90-day-trial subscription would do it; nothing was set up so no one is billed for something not agreed.
- **Unchecked:** the n8n "Stripe payments" workflow (matches `client_reference_id` to the build, moves the card to "Website Sold", alerts). It wasn't readable from here (not enabled for MCP), so whether it copes with a widget slug and avoids starting a site build is unverified.

## To-do: protect the owner's phone link (decided 2026-12-05: important, not blocking)

The link (`post.callcatcher.site/{token}`) is unguessable, so the risk is a leaked link: someone posting stock or other people's trade photos that pass the AI review. Today only we are alerted, the owner can't remove a job, and sold customers have no daily cap. Suggestions, most useful first:

1. Text the owner on every post, with a "wasn't you? remove" link.
2. Let the owner remove their own jobs from the phone tool.
3. One-tap "new link" (rotate the token) for the owner, not only `owner-link.mjs --rotate`.
4. Daily caps per link for sold customers (for example 5 posts a day, 8 photos a post).
5. Approval by tap for the first 3 to 5 posts, or the first post from a new device.
6. Optional PIN or text code on a new device.
7. Duplicate and reuse checks (image hash); flag old photo dates.
8. Privacy checks in the AI review: faces, license plates, house numbers.
9. Log IP and device per post; alert on a new place.

First batch to build: 1 to 4. The owner texts need a text-sending path that hasn't been checked.

## Order and rough size

| Phase | Depends on | Size |
| --- | --- | --- |
| 1 Setup file | Neon quota fixed | Small |
| 2 Brand capture | 1 | Medium |
| 3 Jobs store | 1 | Small–medium |
| 4 Widget | 2, 3 | Medium |
| 6 Mockup opener | 2, 4 | Small–medium |
| 5 Job pages + subdomain | 2, 3 | Medium |
| 7 Install runbook + verify | 4, 5 | Small |
| 8 Billing | Price decided | Small |

The mockup (6) comes before job pages (5) because it's what lets us start selling. Job pages only have to exist by the first install.

## Open questions

1. **Mockup photos for other niches:** pressure washing and cleaning already have stock photos. Any other niche (roofing, lawn care and so on) needs a photo set before it can get mockups.
2. **Monthly fee:** none, or ~$10/month after 3 free months? It can wait for Phase 8.
3. **Placement:** where the widget goes on their homepage. Default: right after the hero. Should the owner approve placement before we install?
4. **One customer, two products:** can a widget customer upgrade to a full CallCatcher site later (same slug, same jobs)? Designing the jobs store per slug keeps that possible.
