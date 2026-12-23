# VeoLMS setup helper

On-server AI setup and interactive feature settings for self-hosted [VeoLMS](https://veolms.org).
Bundled into `deploy/veolms-setup.mjs` at release time and started by `deploy/helper.sh` (`./veolms ai`, `./veolms settings`).

An academy that runs without Docker connects VeoLMS Media (video streaming, file storage or both) with `pnpm connect:media` from the repository root (`src/source.ts`).

Guide: https://veolms.org/docs/self-host/ai · How it works: [ARCHITECTURE.md](ARCHITECTURE.md)

## Develop

```bash
pnpm --filter veolms-deploy test        # unit tests, no network
pnpm --filter veolms-deploy typecheck
pnpm --filter veolms-deploy bundle      # dist/veolms-setup.mjs
pnpm --filter veolms-deploy start -- --help
```

For a test server, `VEOLMS_INSTALL_COMMAND` replaces
`curl -fsSL https://veolms.org/install | sh -s --`, and `VEO_MEDIA_CONNECT_URL`
replaces `https://media.veolms.org` when connecting VeoLMS Media.
