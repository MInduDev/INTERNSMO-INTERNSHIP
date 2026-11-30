FROM node:22-bookworm-slim AS base

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

FROM base AS build

COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src

RUN DATABASE_URL="postgresql://build:build-only-placeholder@127.0.0.1:5432/medcore?schema=public" DIRECT_URL="postgresql://build:build-only-placeholder@127.0.0.1:5432/medcore?schema=public" npm ci --no-audit --no-fund
RUN DATABASE_URL="postgresql://build:build-only-placeholder@127.0.0.1:5432/medcore?schema=public" DIRECT_URL="postgresql://build:build-only-placeholder@127.0.0.1:5432/medcore?schema=public" npm run build
RUN npm prune --omit=dev --no-audit --no-fund

FROM base AS runtime

ENV NODE_ENV=production

COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/prisma.config.ts ./prisma.config.ts
COPY --from=build --chown=node:node /app/tsconfig.json /app/tsconfig.build.json /app/nest-cli.json ./

USER node

EXPOSE 3001

CMD ["npm", "run", "start:prod"]
