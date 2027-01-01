# The VeoLMS sign-in service (what a self-hosted academy calls)

A self-hosted academy signs its **first administrator** in with Google through a
service run by VeoLMS (default `https://id.veolms.org`, set with `VEOLMS_ID_URL`).
The academy's setup page at `/setup` starts it; the installer does not call it.
The academy side is tested in `apps/api/test/flows/84-first-admin-google`, which
plays this service with a fake. The service's code is in the cloud repository;
it is **not live yet** at `id.veolms.org`.

## What it must do

Three endpoints. All JSON, HTTPS only.

### `GET /v1/self-host/status`

`200` when the service is up. The academy's API checks it with a 2 second timeout,
and the setup page hides the Google button when it is not `200`.

### `GET /v1/self-host/google?return=<url>&state=<state>`

Where the creator's browser goes. The service signs the person in with Google
(VeoLMS's own Google OAuth app, scopes `openid email profile`), then redirects the
browser to:

```
<return>?state=<state>&ticket=<ticket>
```

- After the callback the browser returns to the academy's `/setup` page.
- `return` is the academy's `https://<domain>/v1/auth/setup/google/callback`. Only
  redirect to an `https` URL whose host is a plain domain (no IP, no `localhost`).
- `state` is opaque to the service: hand it back unchanged.
- `ticket` is random, single use, and valid for 5 minutes. Remember the Google
  account it stands for and the **host of `return`** it was made for.

### `POST /v1/self-host/verify`

Called by the academy's server (not the browser):

```json
{ "ticket": "…", "state": "…", "domain": "learn.example.com" }
```

Answer `200` with the Google account, once:

```json
{ "email": "ada@example.com", "name": "Ada Lovelace", "emailVerified": true }
```

Answer `401` for anything else. It must refuse when the ticket is unknown, expired,
already used, or was made for a different `domain`, and when Google did not report
the email as verified. `emailVerified` must be `true`; the academy refuses
anything else.

## Why it is safe

- The browser only carries a ticket, never the Google identity. The academy asks
  the service for the identity from its own server, so a forged ticket proves nothing.
- The academy signs `state` with its setup key and refuses one it did not make or
  that is older than 15 minutes, so a ticket can't be pushed at an academy that
  never asked.
- Tickets are single use and bound to the academy's domain.
- A second ticket can't make a second account (`ADMIN_EXISTS`). Setup started on the
  setup page stays open after the owner exists, until storage is done or skipped.

## Not covered here

Learners signing in with Google through VeoLMS, and the VeoLMS email service, are
separate pieces and not available yet.
