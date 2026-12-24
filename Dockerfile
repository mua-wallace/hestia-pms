# Hestia PMS: a production image (README, "Hosting").
#
#   docker build \
#     --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co \
#     --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
#     -t hestia-pms .
#   docker run -p 3000:3000 --env-file <server secrets> hestia-pms
#
# NEXT_PUBLIC_* are written into the browser code while building: build
# arguments, or a `.env` file in the build context (Elestio writes the
# pipeline's variables there). `next build` reads it; it stays in the build
# stage, never in the final image. SUPABASE_SERVICE_ROLE_KEY and
# PMS_PUBLIC_URL are read at run time: give them to the container.
#
# One container: it also runs the clock and the webhook worker
# (src/instrumentation.ts), so don't scale it to several replicas without
# reason (the outbox is safe with several; the clock is idempotent).

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ENV NEXT_TELEMETRY_DISABLED=1
# An empty argument is unset rather than "", so a value in .env still applies.
RUN for name in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; do \
      eval "value=\${$name:-}"; [ -n "$value" ] || unset "$name"; \
    done; \
    node -e 'try { process.loadEnvFile(".env") } catch {} \
      const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"].filter((n) => !process.env[n]); \
      if (missing.length) { console.error("Not set: " + missing.join(", ") + ". Give them as build arguments or in .env (README, Hosting)."); process.exit(1) }' \
    && npm run build \
    && npm prune --omit=dev --no-audit --no-fund \
    && rm -f .env

FROM ${NODE_IMAGE} AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json /app/next.config.ts ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
# Static files served as-is (sample room photos, CREDITS.md).
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/sign-in').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["npm", "start"]
