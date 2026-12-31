# Links (short links)

Staff make short addresses on the site's own domain, such as `/nodejs`, that
either send the visitor to another address (redirect) or show another page
under our address (rewrite). They are managed in Settings > Links.

## What others do, and what we keep

| Product    | How a link is opened                                                                                     | Kept here                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| bit.ly     | Server redirect, 301 by default; clicks counted on the redirect.                                         | Count clicks, but off the redirect's path.                                      |
| Dub.co     | Edge middleware; link read from a Redis cache, database behind it; 302 by default; clicks sent async.    | Resolve at the edge from a cache; 302 by default; count clicks after answering. |
| Short.io   | 301, 302 or 307 per link; "cloaking" shows the page in a full-page iframe.                               | Status chosen per link.                                                         |
| Vercel     | `redirects` and `rewrites` in config; an external rewrite proxies the page, HTML is not changed.         | A rewrite proxies; we also fix the page's own addresses.                        |
| Cloudflare | Single and Bulk Redirects (exact match lists); a rewrite to another host needs a Worker that fetches it. | Use the Worker the site already runs.                                           |

Why 302 is the default: browsers keep a 301 for good, so a 301 link that is
later edited or paused still sends returning visitors to the old address.
The form says so when 301 is picked.
A link to a page of our own always answers 302: 301 is for other sites only.

## Where a link is answered

The website Worker runs only when no built file matches the address, so normal
pages that have a built file never reach it. Before its app shell fallback:

1. If the first path segment belongs to the app (the route tree, written by
   the build to `/__app-paths.json`) the link step is skipped: app pages never
   wait on it.
2. Otherwise the Worker asks the API `GET /v1/links/resolve?path=/nodejs`
   through Cloudflare's cache. The answer (and "no such link") is cached at
   the edge; the API purges that one URL from Cloudflare when a link is
   created, edited, paused or deleted, so a change shows at once. Without a
   purge token the API asks for a 60 second cache instead.
3. A redirect answers 301/302 with the destination. A rewrite is proxied (see
   below). A visit is counted after the answer is sent (`waitUntil`): the
   Worker reports it to `POST /v1/links/visits` with its key in the
   `x-veolms-links-key` header. The API's `SHORT_LINKS_VISIT_KEY` and the
   Worker secret `LINKS_VISIT_KEY` hold the same random value (32 characters
   or more; `openssl rand -hex 32`). With the key set on the API, a report
   without it answers 403 and is not counted. Without it every report is
   counted, so anyone can raise a count: set the Worker secret first
   (`wrangler secret put LINKS_VISIT_KEY --name <worker>`), then the API's.
   Link previews and crawlers (WhatsApp, Telegram, Slack and the like, by
   their user agent) get the redirect but are not counted. Redirects are sent
   with `cache-control: no-store`, so every opening reaches the Worker.
4. Unknown paths fall through to the app as before (a profile at
   `/<username>`, or the not-found page).

### Without the Worker (Docker)

The Docker install has no Worker. Its web server (`deploy/Caddyfile`) asks the
API `GET /v1/links/open/<path>` for an address that is no built file: a link
answers with its redirect and is counted there, anything else opens the app.
A rewrite link redirects to its destination instead of being proxied. The
address answers 404 when `SHORT_LINKS_VISIT_KEY` is set, as the Worker then
opens and counts links.

## Rewrite mode, and its limits

Showing another site's page under our address means its HTML and scripts run
on our origin. Proxied as is, that page could read the learner's storage and
call our API with their session. So a rewrite:

- is sent with `Content-Security-Policy: sandbox ...` (no `allow-same-origin`):
  the page runs as an opaque origin and cannot touch our cookies, storage or
  API session;
- forwards no cookies or auth headers, and drops `Set-Cookie` from the answer;
- proxies only the destination's own host, under `<link>/~/...`: root-relative
  and same-host addresses in the HTML and CSS are rewritten to that prefix,
  and a `<base>` is added so relative ones resolve there too. Other hosts
  (fonts CDNs, analytics) load directly. It is never a proxy for arbitrary
  hosts;
- caches the destination's answers at the edge for 60 seconds (pages) or
  5 minutes (files);
- gives the page an in-memory `localStorage` and `sessionStorage` for the
  visit and hides `navigator.serviceWorker`, since an opaque origin has
  neither and reading them throws (a theme toggle would stop the page's
  script).

A page we wrote ourselves can keep its real storage: switch on "Keep the
page's settings" on the link (Settings > Links). That link is sent with
`allow-same-origin` added, so the page's settings (theme, panel sizes) survive
a reload, and the change reaches visitors at once (the edge copy is purged).
Such a page shares our origin's storage and session, so use it only for pages
we serve ourselves. Off by default.

Works well: static pages (docs, syllabus pages, Astro/Next static exports).
Does not work: pages that sign in, need their own cookies or storage that lasts,
single-page apps that route by `location.pathname`, and addresses scripts
build at run time. Use a redirect for those.

## Paths

- Lowercased, trimmed, one to three segments of `a-z 0-9 . _ -`, no trailing
  slash. `/Node.JS/` is `/node.js`.
- Refused, with a free alternative suggested: a first segment the app uses
  (route tree from `@veolms/web-core`, plus the deployed site's
  `/__app-paths.json`), reserved prefixes (`api`, `v1`, `cdn`, `assets`,
  `static`, `_s`, `.well-known`, anything starting with `_` or `.`), an
  existing username (a profile lives at `/<username>`), and another link.
  Choosing a username equal to a link is refused too.
- Left empty, a free path of 5 random characters is chosen. One that reads as
  something rude is never handed out.

## Destinations

One of two:

- another site: `https://` only, a real host, no credentials in the URL, and
  not this site or its API (that would loop);
- a page of this site, entered as its path, such as
  `/courses/<slug>/overview`, with a query or #part if wanted. Its first
  segment must be one of the app's, and it can only be a redirect.

## Campaign links

A link to a page of this site can also carry who it is for and what it gives
(design: `docs/campaign-tracking.md`): a name, a channel, UTM tags, a coupon,
a celebration, a title and a message.

- A coupon, celebration, title or message is refused on another site's
  address. Putting a coupon on a link, or changing it, needs the right to
  manage that coupon; leaving it, or taking it off, needs nothing more.
- On redirect, the destination gets the link's `utm_*` and `vl=<link id>`.
  The Worker adds `vl` to every other link to a page of this site too, so
  their visitors are counted as well.
  Parameters the destination already has are left as written, and the
  visitor's own are added after the link's.
- With a channel set, tags left empty are filled in: `utm_source` is the
  channel; `utm_medium` is `video` (YouTube), `message` (WhatsApp), `email`,
  `organic` (search), `referral` (other) or `social`; `utm_campaign` comes
  from the name, else the path.
- A link to another site redirects exactly to its destination.
- Each link shows its visitors, paid orders, free orders and sales since it
  was made. The sales amount is only sent to people with `marketing.manage`.

## Who manages links

The `link.manage` permission, given to admins and instructors (checked with
the "platform" scope, so an instructor's role counts). Its migration gives it
id 87: `feat/workshops` uses 85 and 86.

## Short links to staff pages ("Copy short link")

Not the links above, and never listed in Settings > Links. A button on a staff
page (Coupons for now) copies `/s/<code>`: a five-character code for the page's
address with its search and filters.

- `POST /v1/short-links` `{ path }` makes the code; the same address gives the
  same code. Only pages listed in
  `apps/api/src/modules/page-links/page-links.service.ts` can be linked to, and
  only by an account that may open that page (`coupon.read` for Coupons).
- `GET /v1/short-links/:code` needs the same permission and returns the address
  only. It does not ask whether the account may open the one coupon named in it:
  the coupon's own API does. The address can hold typed search words, so it is
  never logged.
- `/s/:code` is a page of the app (`/s` is therefore taken from the links above):
  signed out, it asks to sign in, then goes on and replaces its own history entry.
- Table: `page_links`.
