# VeoLMS application image: one image runs the API, the database migrations
# and the website build. Compose (deploy/compose.yaml) chooses the command.
#
# Build from the repository root:
#   docker build -f deploy/Dockerfile -t veolms:local .
FROM node:24-bookworm-slim

ENV HUSKY=0 \
    CI=true \
    NODE_ENV=production \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

WORKDIR /app

# ffmpeg makes the thumbnails of lesson videos.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates ffmpeg tini \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable \
 && corepack prepare pnpm@11.18.0 --activate

COPY . .
# The checked-in .env.production points at our own servers. A self-hosted
# build gets its addresses from the environment instead.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store     NODE_ENV=development pnpm install --frozen-lockfile  && rm -f .env.production

# Release builds (CI) pass the version; the website build uses it to know when
# to rebuild after an update. Local builds use the .release file install.sh writes.
ARG VEOLMS_RELEASE=""
RUN if [ -n "$VEOLMS_RELEASE" ]; then echo "$VEOLMS_RELEASE" > /app/.release; fi
LABEL org.opencontainers.image.title="VeoLMS" \
      org.opencontainers.image.description="VeoLMS API, database migrations and website build" \
      org.opencontainers.image.source="https://github.com/veolms/veolms" \
      org.opencontainers.image.licenses="AGPL-3.0"

# The API runs as the unprivileged "node" user.
RUN mkdir -p /app/apps/api/.data /app/web-out \
 && chown -R node:node /app/apps/api/.data /app/web-out
USER node

EXPOSE 4000
ENTRYPOINT ["/usr/bin/tini", "--"]
WORKDIR /app/apps/api
CMD ["node", "src/index.ts"]
