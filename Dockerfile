FROM node:22-bookworm-slim

ARG MEDIARR_VERSION=2.39.0
ARG MEDIARR_REPOSITORY=XxSmack003xX/MEDIARR

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=7575 \
    DATA_DIR=/data \
    DOCKER_SOCKET=/var/run/docker.sock \
    MEDIARR_RUNTIME=docker \
    MEDIARR_VERSION=${MEDIARR_VERSION} \
    MEDIARR_UPDATE_REPO=${MEDIARR_REPOSITORY}

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates gosu passwd fonts-dejavu-core fonts-freefont-ttf fonts-droid-fallback \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json server.js store.js music.js music-tags.js music-meta.js music-lyrics.js player-extras.js system-monitor.js video-links.js notify-media.js media-index.js media-health.js plex-maintenance.js link-convert.js watch-history.js arr-maintenance.js kept-movies.js download-guard.js netflix-titles.js ftp-server.js arr-indexers.js speed-test.js update-helper.js docker-recreate.js README.md Caddyfile.example ./
COPY public ./public
COPY docker-entrypoint.sh /usr/local/bin/mediarr-entrypoint

# /data holds mediarr.db, the settings/account JSON files and backups. /app/public stays
# writable so Bootstrap/hls.js can be cached locally on first use.
RUN mkdir -p /data \
    && chown -R node:node /data /app/public \
    && chmod 0755 /usr/local/bin/mediarr-entrypoint

EXPOSE 7575
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7575)+'/api/setup-needed').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/mediarr-entrypoint"]
CMD ["node", "server.js"]
