# Self-host VeoLMS with Docker

Everything needed to run your own VeoLMS academy on one server.

**Full guide:** https://veolms.org/docs/self-host

```bash
git clone https://github.com/veolms/veolms.git
cd veolms/deploy
./install.sh
```

The installer asks nothing. It checks the server, picks an address (an
`sslip.io` name from the public IP, else `localhost`), writes `.env` with fresh
secrets, builds and starts the containers, and prints
`https://<domain>/setup#key=<setup key>`. Open it to finish in your browser:
setup key, academy name and owner, storage, done.

To use your own domain, point it at the server and run
`./veolms domain learn.example.com`. For an unattended install, add
`--accept-terms --admin-name "Ada" --admin-email ada@example.com`.

## Files

| File           | What it is                                                                    |
| -------------- | ----------------------------------------------------------------------------- |
| `get.sh`       | The one-command install: downloads this folder and runs `install.sh`.         |
| `install.sh`   | First-time setup. Safe to run again; it keeps `.env` and data.                |
| `veolms`       | Everyday commands: `status`, `logs`, `backup`, `update`… Run `./veolms help`. |
| `compose.yaml` | The services: `caddy`, `api`, `postgres`, `migrate`, `web-build`.             |
| `Dockerfile`   | One image for the API, migrations and the website build.                      |
| `Caddyfile`    | HTTPS, the website files and `/v1` → API. HTTP/3 is off on purpose.           |
| `.env`         | Your settings and secrets. Created by `install.sh`, never committed.          |

## Requirements

- Ubuntu 24.04 (or any Linux with Docker Engine 24+ and Compose v2)
- 4 GB memory, 2 CPUs, 40 GB disk
- Ports 80 and 443 open; for your own domain, an A record pointing at the server

## Trying it locally

```bash
export HTTP_PORT=8080 HTTPS_PORT=8443 PUBLIC_URL=https://localhost:8443
./install.sh --domain localhost --name "Test Academy"
```

## Notes for maintainers

- `PAYMENTS_REQUIRED=false` lets production start without Razorpay keys. Our
  own servers keep the default (`true`).
- Until email is set, `EMAIL_TRANSPORT=console` writes emails (with sign-in
  codes) to the API log; `./veolms codes` reads them.
- The website is prerendered against the running API, so `web-build` waits
  for the API to be healthy. It rebuilds only when the release, domain or
  media address (`CDN_URL`) changes, and keeps the old website if a build fails; `./veolms rebuild-web` forces a build after courses are published.
- Protected video delivery (`/cdn`) is not part of this stack yet. Course
  video needs VeoLMS Media until a self-hosted delivery service is added.
- `./veolms settings storage` connects VeoLMS Media: video streaming and file
  storage, or only one of them. It prints a link, the owner approves it in the
  browser and pastes a 6-digit code. It then saves the settings of what was
  chosen, restarts the API, tests them, and rebuilds the website if it was
  published for another `CDN_URL`. Choosing your own bucket there asks whether to keep video streaming
  with VeoLMS Media, and confirms before it disconnects anything.
  Set `VEO_MEDIA_CONNECT_URL` to try it against another Veo Media.
  It needs `veolms-setup.mjs`, which the one-command install includes and a
  `git clone` does not: there, fill in the settings in `.env` by hand,
  then run `./veolms restart`, and `./veolms rebuild-web` if `CDN_URL` changed.

## Without Docker

An academy that runs from source (`pnpm start:api`, pm2 or systemd) connects
VeoLMS Media (both services or one) with `pnpm connect:media`; see
[docs/operations.md](../docs/operations.md#connecting-veolms-media-without-docker).
