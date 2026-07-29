# ─── Base stage ─────────────────────────────────────────────────────────
FROM node:20-alpine AS base

# Create a non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app

# ─── Dependencies stage ────────────────────────────────────────────────
FROM base AS deps

COPY package.json package-lock.json* ./
RUN npm ci --include=dev

# ─── Development stage (hot-reload with next dev) ────────────────────────
FROM deps AS dev

ENV NODE_ENV=development

# --chown on COPY instead of a recursive chown afterwards: `chown -R /app`
# walked the ~660-package node_modules from the deps stage, which takes minutes
# on Docker Desktop and looks like a hung build. node_modules stays root-owned
# and world-readable, which is all `next dev` needs.
COPY --chown=appuser:appgroup . .

# compose mounts a named volume at /app/.next. Docker seeds a fresh volume from
# the image — including ownership — so the mountpoint has to exist here and be
# owned by appuser. Without this the volume is created root-owned and `next dev`
# dies with EACCES the first time it clears its cache.
RUN mkdir -p /app/.next && chown appuser:appgroup /app /app/.next

EXPOSE 3000

USER appuser

CMD ["npm", "run", "dev"]

# ─── Build stage ────────────────────────────────────────────────────────
FROM deps AS build

ENV NEXT_TELEMETRY_DISABLED=1

# Build-time args for Next.js public env vars (inlined at build time)
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_MAPBOX_TOKEN
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_MAPBOX_TOKEN=$NEXT_PUBLIC_MAPBOX_TOKEN

COPY . .

RUN npm run build

# ─── Production stage (standalone) ──────────────────────────────────────
FROM base AS production

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Copy the standalone build output (includes minimal node_modules)
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public

RUN chown -R appuser:appgroup /app

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget -q -O /dev/null http://localhost:3000/ || exit 1

USER appuser

CMD ["node", "server.js"]
