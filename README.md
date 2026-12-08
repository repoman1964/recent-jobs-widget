# Recent Jobs widget

A "Recent Jobs" section for local service businesses that already have a website. The owner snaps photos after a job on their phone. An AI review checks the photos and writes the entry. The section on their homepage updates itself in their colors, and each job gets its own page on `jobs.theirsite.com`. $497 one time; we install it.

Split out of CallCatcher on 2026-12-08. **Read `docs/split-plan.md` first:** it says what is done, what came from where, and the open decisions before anything can be deployed.

## Layout

| Path | What |
|---|---|
| `config.js` | Hosts, bucket, embed id: every outside name in one place |
| `widget/` | Per-customer steps: `setup` → `brand` → `publish` → `mockup` (sales opener) → `sold` → `verify`; also `embed` (snippets), `store` (jobs in R2), `costs` |
| `jobs/` | `post` (one owner upload → AI review → job), `remove`, `clear` |
| `ops/` | `owner-link` (the phone tool link), `domain` (jobs.theirsite.com), `takedown` |
| `queue.mjs` | Works the `job_uploads` queue (runs `jobs/post.mjs`) |
| `worker/` | Cloudflare Worker: embed script, job pages, iframe page, preview page, the phone tool |
| `niches/` | Per trade: the AI review's words, the service lineup, sample photos for the mockup |
| `db/schema.sql` | `customers`, `job_uploads`, `do_not_contact` |
| `docs/` | `split-plan.md`, `plan.md` (the original build plan), `install.md` (install runbook) |

## Run

```
npm install
cp .env.example .env      # fill in
npm test                  # 27 tests, no network
npm run dev               # the Worker on wrangler dev, local R2 (worker/.wrangler/state)
```

Per customer: `node widget/setup.mjs --place <place_id> --url <their site> --niche pressure-washing`, then `node widget/brand.mjs --slug <slug>`, `node widget/publish.mjs --slug <slug>`, `node ops/owner-link.mjs --slug <slug>`, `node widget/mockup.mjs --slug <slug>`. After payment: `node widget/sold.mjs --slug <slug>`, then `docs/install.md`.
