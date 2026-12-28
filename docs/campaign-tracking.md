# Campaign tracking

Tells the academy where visitors and orders come from (WhatsApp, email,
YouTube, other places or directly), down to the link and the WhatsApp
template, and lets a link apply a coupon by itself and celebrate it.

It joins what was there: short links (`docs/short-links.md`), the tracked
links of emails and WhatsApp messages, coupons, and Marketing > Analytics.

## Words

| Word    | Means                                                                  |
| ------- | ---------------------------------------------------------------------- |
| Click   | A short link or a message's button was opened. Counted at the redirect |
| Visit   | A page of ours really loaded in a browser after that (`site_visits`)   |
| Visitor | One browser, by the random id in its cookie                            |
| Source  | The one visit an order is credited to (`order_sources`)                |

## The rule for an order

An order is credited to the buyer's **last visit in the 30 days before it that
did not come directly**. Coming back by typing the address changes nothing.
With no such visit it is "Direct or unknown".

- One order has one source, so the channels add up to all orders.
- It is decided when the order is made and copied onto `order_sources`. A
  cleared cookie or a deleted link cannot change it: it keeps the link's id
  and its label (name, else address), which the report shows once the link is
  gone.
- An unpaid order the buyer comes back to is continued, not made again, so its
  source is looked up again then: a reminder that brought them back gets the
  credit. Once paid it never changes.
- It counts in reports once the order is paid, by the day it was paid. A
  refunded order drops out; what was refunded of an order is taken off.
- Sales are added up in rupees only: an order settled or paid in another
  currency counts as an order and adds no amount.
- Paid orders and free ones (free course, coupon for all of it) are counted
  apart.
- A paid order with no source, made since counting began, counts as "Direct or
  unknown". Orders from before that are left out; the page says since when it
  counts.

The figures on a campaign's own page and the two channel cards ("ordered within
7 days of a click") are another question, whether a message helped, and stay.
The same order can be in several of those.

## From a click to an order

1. **The address carries the source.** A short link to our own page adds its
   `utm_*` and `vl=<link id>`. A tracked email link or WhatsApp button that
   opens our own page adds `utm_*` and `vm=<w|e>.<signed token>`. Nothing is
   added to addresses of other sites. The visitor's own parameters are kept; the
   link's win.
2. **The page reports the visit** (`POST /v1/visits`) once per arrival, from an
   effect in the root, since pages are static files. It then takes `vl` and `vm`
   out of the address, so a copied address does not carry someone's message;
   `utm_*` stay for other analytics. The page never waits for the answer.
   - Reported: any arrival with `vl`, `vm` or `utm_*`, or from another site;
     and, for someone signed out, a direct one, once per tab.
   - Never a visit: moves inside the site, a reload, a return from a payment or
     sign-in page.
   - The visit is stamped when its request arrives, so two saved in one batch
     keep their order.
3. **The API names the channel**, in this order: the signed message, the link's
   channel, `utm_source`/`utm_medium`, the referrer; with none of these,
   "other" for a visit through a link or with any UTM tag, else direct. `vm` is
   signed; `vl` is looked up; `utm_*` are anyone's words, so they are only
   labels.
4. **The visitor is remembered** by `veo_visit`: a random id, signed, HttpOnly,
   host-only, SameSite=Lax, 30 days. Set by the API, as Safari cuts cookies set
   by scripts to 7 days.
5. **Signing in ties the visits to the account** (`POST /v1/visits/claim`), so
   an order from another device is credited too. A visit from a message is tied
   to the person it was sent to at once, so a friend who opens a forwarded
   message signed out counts for that person until the friend's own later visit.
   Signing out forgets the browser's id.
6. **The order copies its source** inside the order's transaction, behind a
   savepoint: when that fails it is logged and the order goes on.

Apps' own browsers do not share cookies with Chrome or Safari. The address
carries everything, and signing in joins the two.

## Not counted

Link previews (WhatsApp, Telegram, Slack and the like), mail scanners that say
who they are, `HEAD` requests, and pages opened in the background and never
seen. A visit needs a page that ran and was visible.

## Coupons and the celebration

A link holds a coupon by id, never a copy, so switching a coupon off works at
once. Prices are always worked out by the server at checkout; a link is only a
suggestion of a code.

- The answer to `POST /v1/visits` has the offer, with whether its coupon works
  for this person now.
- The browser keeps the code (up to 7 days, never past the coupon's end). Any
  course page it is good for applies it, signed in or not, and it stays through
  sign-in. "Remove" forgets it.
- It never replaces a coupon the buyer applied themselves.
- The celebration plays once per link and browser, only when the coupon works
  or the link has none, for 3 seconds at most, and never takes a tap or the
  focus. It is drawn only over the page area, never the sidebar or the card
  itself, and stops when Pay is pressed. With reduced motion there is only the
  message.
- An ended or used coupon says so calmly, and the page works as always.
- `veo_offer` (signed cookie) names the code the API gave out, so applying it
  does not use up the 30 tries a minute that a shared mobile address has.

On the page of a course the coupon is for, the offer stands in the bar a live
class has at the top of a page, with what that course gets ("₹550 off"). It says
"applied" once the coupon is on the price. The floating card is left for a
message without a coupon, a coupon that does not work, and staff. The bar never
says when the coupon ends.

A link to the courses page (`/courses`) is one link for every course:

- The offer stands in the same bar, with the link's own title, message and
  effect. The
  confetti bursts from the left and right of the courses. Closed, the bar stays
  away for that visit; the prices stay. Staff managing courses get the card.
- Each course the coupon covers shows its price with the coupon, how much that
  saves, and today's price struck through. Free courses and courses the coupon
  leaves out keep their usual price.
- The server works those prices out with checkout's own functions and sends
  them with the offer (`coupon.coursePrices`), so the list never promises
  another price than checkout charges.
- `GET /v1/visits/offers/:linkId` gives the offer as it stands now, for a later
  page load, and every five minutes while the list is open. It counts no visit.
  A coupon staff changed on the link is followed; one that ends goes at once.
- A coupon with different rates per course is called by its highest one, as in
  "Up to 55% off", here and wherever staff pick a coupon. Bundles do not count.
- The rupee price and the one abroad each stand for themselves. A price that
  changed since the offer was worked out shows without the coupon until then.

Codes can be guessed: a coupon on a link is public. Limits belong on the coupon.

A link to a page of our own is always a temporary redirect (302), whatever was
chosen for it; 301 is for other sites only. Browsers keep a permanent one for
good, so a later change or pause would not reach them.

## Privacy

Kept per visit: the random id, the account once signed in, channel, tags, page,
the referring site's name, the time. Not kept: address, browser, location, full
referrer. Visits are deleted after 13 months; an order's source stays with it.

## Who may do what

| What                                      | Permission                               |
| ----------------------------------------- | ---------------------------------------- |
| Make and change links                     | `link.manage`                            |
| Put a coupon on a link                    | also being allowed to manage that coupon |
| See a link's sales, Marketing > Analytics | `marketing.manage`                       |

## Running several academies

Core adds no academy column. The cloud build must cover `site_visits` and
`order_sources` with a tenancy migration, and list the primary key of
`order_sources` as reviewed.
