# ─── Base stage ─────────────────────────────────────────────────────────
FROM node:20-alpine AS base

# Create a non-root user for running the app
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app

# ─── Dependencies stage ────────────────────────────────────────────────
FROM base AS deps

COPY package.json package-lock.json* ./
RUN npm ci --include=dev

# ─── Development stage (hot-reload with nodemon) ────────────────────────
FROM deps AS dev

ENV NODE_ENV=development

# --chown on COPY rather than a recursive chown after it: `chown -R /app`
# walks node_modules from the deps stage, which is slow enough on Docker
# Desktop to look like a hung build.
COPY --chown=appuser:appgroup . .

# compose mounts a named volume at /app/uploads. Docker seeds a fresh volume
# from the image, ownership included — so the mountpoint must exist here and be
# owned by appuser. Without it the volume is created root-owned and every
# storefront upload dies with EACCES on mkdir.
RUN mkdir -p /app/uploads && chown appuser:appgroup /app /app/uploads

EXPOSE 5000

USER appuser

CMD ["npm", "run", "dev"]

# ─── Build / prune for production ───────────────────────────────────────
FROM deps AS build

RUN npm prune --omit=dev

# ─── Production stage ──────────────────────────────────────────────────
FROM base AS production

ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules

# Copy only what the server actually runs — `COPY . .` shipped tests/ and
# .env.example into the production image.
COPY --chown=appuser:appgroup package.json ./
COPY --chown=appuser:appgroup src ./src
COPY --chown=appuser:appgroup migrations ./migrations
# Operator tooling: the only way back in for a merchant who has lost
# their password, since there is no self-service reset.
COPY --chown=appuser:appgroup scripts ./scripts

# Same reasoning as the dev stage: the uploads volume inherits this ownership.
RUN mkdir -p /app/uploads && chown appuser:appgroup /app /app/uploads

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget -q -O /dev/null http://localhost:5000/api/health || exit 1

USER appuser

CMD ["node", "src/app.js"]
