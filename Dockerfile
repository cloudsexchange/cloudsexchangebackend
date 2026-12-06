# Standalone Solana indexer image for Railway.
#
# Only the worker workspace is installed. The image never pulls the Next.js,
# Privy, or Reown dependency tree that this process does not run, and there is
# no second install or web build step.

FROM node:22-bookworm-slim AS deps

WORKDIR /app
ENV NODE_ENV=production \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# npm ci validates every workspace in the lockfile, so copy each manifest.
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY services/worker/package.json services/worker/
COPY services/solana-indexer/package.json services/solana-indexer/

RUN npm ci --omit=dev --workspace @clouds/solana-indexer

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/core/src packages/core/src
COPY services/worker/package.json services/worker/
COPY services/worker/src services/worker/src
COPY services/solana-indexer/package.json services/solana-indexer/
COPY services/solana-indexer/tsconfig.json services/solana-indexer/
COPY services/solana-indexer/src services/solana-indexer/src

EXPOSE 8080
CMD ["npm", "run", "worker:solana"]
