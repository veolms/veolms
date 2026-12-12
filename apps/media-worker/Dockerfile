# VeoLMS media worker (Mode B: any machine that can reach the database and
# storage). Build from the repository root:
#   docker build -f apps/media-worker/Dockerfile -t veolms/media-worker .
# Run:
#   docker run -d --restart unless-stopped --env-file worker.env \
#     --stop-timeout 90 veolms/media-worker
#
# Node 24 runs the TypeScript sources directly (type stripping), so there is
# no build step: the image holds the workspace sources and the production
# dependencies of @veolms/media-worker and the packages it uses.

FROM node:24-slim AS deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH HUSKY=0 CI=true
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --prod --filter "@veolms/media-worker..."

FROM node:24-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=deps /repo /repo
# Scratch space for downloads and encodes; mount a volume here for big jobs.
ENV MEDIA_WORKER_TMP_DIR=/scratch
RUN mkdir -p /scratch && chown node:node /scratch
USER node
WORKDIR /repo/apps/media-worker
# tini forwards SIGTERM so the worker can drain and give jobs back.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/index.ts"]
