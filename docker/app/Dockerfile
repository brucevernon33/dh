# The production images. Select one with `--target api|worker|web|market`.
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1 CI=1
WORKDIR /repo

FROM base AS source
RUN npm install --global pnpm@12.16.1
COPY . .
RUN pnpm install --frozen-lockfile

FROM source AS build-services
RUN pnpm turbo run build --filter=@dh/api --filter=@dh/worker \
  && pnpm --filter=@dh/api deploy --prod --legacy /out/api \
  && pnpm --filter=@dh/worker deploy --prod --legacy /out/worker

FROM source AS build-web
RUN NEXT_STANDALONE=1 pnpm turbo run build --filter=@dh/web --env-mode=loose

FROM source AS build-market
RUN pnpm --filter=@dh/market build \
  && pnpm --filter=@dh/market deploy --prod --legacy /out/market \
  && rm -rf /out/market/.medusa && cp -r apps/market/.medusa /out/market/.medusa

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
USER node

# This image also has the commands for the migrations, the seed and the first superadmin.
FROM runtime AS api
COPY --from=build-services /out/api ./
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build-services /out/worker ./
CMD ["node", "dist/main.js"]

FROM runtime AS web
ENV PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build-web /repo/apps/web/.next/standalone ./
COPY --from=build-web /repo/apps/web/.next/static ./apps/web/.next/static
CMD ["node", "apps/web/server.js"]

FROM runtime AS market
ENV MARKET_HOST=0.0.0.0
COPY --from=build-market /out/market ./
WORKDIR /app/.medusa/server
CMD ["node", "../../scripts/medusa.js", "start"]
