FROM node:24-slim AS builder
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g pnpm@11.9.0 && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && rm -rf node_modules && pnpm install --prod --frozen-lockfile

FROM node:24-slim
LABEL org.opencontainers.image.source=https://github.com/vinnyvinnyvinny/local-search \
      org.opencontainers.image.licenses=MIT
WORKDIR /app
COPY LICENSE THIRD-PARTY-NOTICES.txt ./
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json

ENV PORT=9878
ENV HOST=0.0.0.0
ENV SEARCH_DATA_DIR=/data
ENV EMBED_URL=http://local-embed:9877

# Run as the unprivileged "node" user (uid 1000).
RUN mkdir -p /data && chown -R node:node /data
USER node

VOLUME ["/data"]
EXPOSE 9878

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# SQLite is built into Node, which still calls it experimental each time it starts.
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server.js"]
