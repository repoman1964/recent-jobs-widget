> Hostnames below (`w.callcatcher.site`, `customers.callcatcher.site`) are the current values in `config.js`. If the widget moves to its own domain, update them here too.

# Recent Jobs widget: install runbook

We install the widget ourselves. The owner never touches code. Plan: [recent-jobs-widget-plan.md](recent-jobs-widget-plan.md).
Builder menus move around; treat the click paths below as a guide and check them at install time. Last written 2026-12-04, before any real install, so fix this file after the first one of each builder.

## Paid first

The $497 payment comes through the same Stripe flow as a site (their slug is the client reference). When Stripe shows it:

```bash
node widget/sold.mjs --slug <slug>
```

That marks the sale, clears the practice posts they made before paying, turns their phone link into a full link (no 3-post cap) and republishes their config with the job pages indexable. Then install. The $497 link is `STRIPE_WIDGET_LINK` in `.env`; until it exists the preview page has no buy button.

## 0. Before you touch their site

Run these from the repo root, with the customer already set up (`widget/setup.mjs`):

```bash
node widget/brand.mjs --slug <slug>            # colors, fonts, logo from their site (look at brand.json; brand.override.json fixes anything off)
node widget/publish.mjs --slug <slug> --live   # puts their config in R2; --live lets Google index the job pages (sold.mjs already does this once paid)
node widget/embed.mjs --slug <slug>            # prints the snippet to paste
node widget/embed.mjs --slug <slug> --iframe   # the iframe fallback
```

The Worker must be deployed once (`npm run deploy`) so `w.callcatcher.site/{slug}.js` answers. Open that URL in a browser first: it should show JavaScript, not "Not found".

The snippet is two lines, a placeholder and one script tag:

```html
<div id="callcatcher-jobs"></div>
<script src="https://w.callcatcher.site/{slug}.js" async></script>
```

It draws a "Recent Jobs" section in their colors and fonts, inside a Shadow DOM, so their CSS can't break it. Put it right under the top banner (the hero), the way the screenshot opener showed it.

## 1. Getting access

Best first: **a separate login for us**, so they never share a password and can remove us afterwards.

| Builder | What to ask the owner for |
|---|---|
| WordPress | A new user for us with the Administrator role (Users > Add New). Remove it when we are done. |
| Wix | Invite us as a collaborator with site editing rights (Site settings > Roles & permissions > Invite people). Or they paste the snippet themselves, with our screenshot of where it goes. |
| Squarespace | Invite as a Contributor / Administrator (Settings > Permissions). Contributors can't always add code: ask for Administrator. |
| GoDaddy | They add us as a delegate (Account > Delegate Access), or paste it themselves. |
| Webflow | Invite to the workspace or project as an editor. Publishing needs the right to publish. |
| Plain HTML or "my nephew built it" | Whoever hosts it: FTP or hosting login, or ask them to paste the snippet where we point. Quite often easier for them to paste it. |

If they would rather do it themselves, send the snippet, the screenshot with the spot marked, and the one-line instruction for their builder below.

Never ask them to read us a password over text. If they do, change nothing until they have made us a proper login or agreed to the hand-over in person.

## 2. Where the snippet goes, by builder

### WordPress (most common)
1. Edit the page that is their homepage. Below the hero block, add a **Custom HTML** block and paste the two lines. Update.
2. Page builders (Elementor, Divi, WPBakery): use their **HTML** or **Code** element, in a new full-width section under the hero.
3. If a block strips the script tag (a user without the "unfiltered HTML" right), log in as an Administrator, or install the free plugin **WPCode** and add a snippet that inserts the two lines "after the hero" with the page set to the homepage.
4. Caching plugins (WP Rocket, LiteSpeed): clear the cache, or the old page keeps showing.

### Wix
Wix runs custom code inside an iframe, so use the **iframe version**.
1. Editor > Add > Embed Code > **Embed a Site** (not "Custom element"). Address: `https://w.callcatcher.site/{slug}/embed`.
2. Stretch it to full width under the hero and give it a height of about 700px on desktop. The widget grows past that if needed, so set the box a little tall and check it.
3. Their Wix plan has to allow custom embeds (a premium plan with a connected domain). If not, tell the owner it needs the upgrade before we can add it.

### Squarespace
1. Edit the homepage, add a section under the hero, add a **Code Block**, make sure "Display Source" is off, paste the two lines.
2. Code blocks need a plan that allows them (usually Business or higher; check). If the plan doesn't allow code, the owner has to upgrade, or we can't install it on that site.
3. Squarespace caches: the preview can lag a minute.

### GoDaddy Websites + Marketing
1. Edit the site, Add Section, choose the **HTML / Embed code** type (under Custom or Add more), paste the two lines.
2. If the section only takes an iframe, use the iframe version.
3. Publish. GoDaddy's older editors don't allow scripts: use the iframe, or tell the owner honestly it won't work.

### Webflow
1. Add an **Embed** element (Add > Components > Embed) under the hero and paste the two lines. Publish the site (the Designer preview doesn't run it).

### Plain HTML
1. Open the page's HTML, paste the two lines just after the hero section's closing tag, upload. Same for static-site tools (Hugo, Jekyll) and templates.

### Anything else (Shopify, Duda, Weebly, Showit, HighLevel...)
Try the HTML or Custom Code block first (script version). If it only allows an iframe, use the iframe version. If neither works, say so to the owner and don't leave a half-installed page.

## 3. The jobs subdomain (`jobs.theirbusiness.com`)

Each job gets its own page, and Google credits it to **their** domain. That needs one DNS record at their DNS host. The welcome form asks who manages their DNS; if it says "I don't know", it is whoever they pay for the domain name (GoDaddy, Namecheap, Google/Squarespace Domains, Wix, Cloudflare), or their web person.

1. Register it on our side:
   ```bash
   node ops/domain.mjs --slug <slug> --hostname jobs.theirbusiness.com
   ```
   It prints the record to add.
2. They (or we, with a DNS login) add **one CNAME**:
   - Name / Host: `jobs`
   - Target / Value: `customers.callcatcher.site`
   - TTL: automatic or 1 hour.
   - On Cloudflare, set the record to **DNS only** (grey cloud).
   - Don't add `https://` or a trailing dot unless the host insists on the dot.
3. Wait a few minutes, then:
   ```bash
   node ops/domain.mjs --hostname jobs.theirbusiness.com --status
   node widget/publish.mjs --slug <slug> --live       # so the widget links to the new domain
   ```
   `--status` says LIVE once the certificate is issued and the page loads. It can take up to an hour.
4. Until it is live, the job pages work on `https://w.callcatcher.site/{slug}/`. Not having the subdomain doesn't block the install.
5. Use a subdomain, never their bare domain: an apex CNAME fails at most DNS hosts and would break their email.

If they won't or can't add the record, skip it. The widget and the fallback pages still work; they just are not credited to their own domain.

## 4. Verify, then hand off

```bash
node widget/verify.mjs --slug <slug>              # add --page <url> if it went on a page other than their homepage
```

It checks the script is served, the snippet is on the page, the widget really renders (headless browser), and, when a jobs domain was set up, that it loads over HTTPS. When all pass it marks the customer installed (`installed_at` in `work/{slug}/widget.json`). A page behind a bot check can't be checked by machine: look at it yourself and use `--mark-anyway`.

Then look at it on a phone and on a laptop, once, with your own eyes. Check:
- It sits under the hero, not floating over something.
- The colors and font look like their site.
- Before the first job it shows "Our newest jobs go up here as we finish them." That is correct, not a bug.

Hand-off, same as site customers:
1. `node ops/owner-link.mjs --slug <slug>` to get their phone link, and text it to them.
2. Ask them to post their first job today. That is the moment the section comes alive.
3. When the first job shows up, send the owner the link to it as proof.

## 5. When something is off

| Symptom | Likely cause | Fix |
|---|---|---|
| Nothing shows, no placeholder | Snippet in the wrong place, or the builder stripped the script | Check the page source for `callcatcher-jobs`; use the iframe version |
| Shows in the preview, not live | Not published, or a cache | Publish; clear the caching plugin and any CDN |
| Wrong colors or font | Brand capture guessed | Edit `work/{slug}/brand.override.json`, re-run `widget/publish.mjs` (picked up within 5 minutes) |
| Shows twice | Pasted in two places | The widget only mounts once per page; remove the extra placeholder |
| Photos or jobs missing | Nothing posted yet, or the post is held | Check `job_uploads` for `held` (Telegram alert) |
| Jobs domain stuck | CNAME wrong, proxied, or DNS not saved | `node ops/domain.mjs --hostname ... --status` prints what Cloudflare sees |
| Their site blocks scripts from other domains (a strict Content-Security-Policy) | Their security setup | Needs `https://w.callcatcher.site` allowed under script-src and connect-src, or use the iframe |

## 6. Taking it out

Remove the snippet from their page, then `node ops/domain.mjs --hostname jobs.theirbusiness.com --remove`. Ask them to delete the CNAME record. To stop the widget and its pages answering at all, `node ops/takedown.mjs --slug <slug>` (same day, no deploy; the Worker then answers 410 for the slug, its pages and the phone tool). It refuses a paying customer unless you pass `--force`.
