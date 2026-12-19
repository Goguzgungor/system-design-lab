# syntax=docker/dockerfile:1
# Production image of the app: `next build` + `next start`, with the Claude Code CLI for the interviewer
# and evaluations.
# Run it through compose.yaml (`docker compose up -d --build`); see "Run it in Docker" in README.md.

ARG NODE_VERSION=24.13.0

FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Question pages are prerendered from content/ here, so a content edit needs a rebuild.
RUN npm run build && npm prune --omit=dev

FROM node:${NODE_VERSION}-bookworm-slim AS run
# Same CLI version as on the Mac when this was written; it knows --safe-mode and --system-prompt-snapshot.
ARG CLAUDE_CODE_VERSION=2.1.347
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    DATA_DIR=/app/data \
    CONTENT_DIR=/app/content \
    CLAUDE_CONFIG_DIR=/home/node/.claude \
    DISABLE_AUTOUPDATER=1
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json /app/next.config.ts /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/content ./content
RUN mkdir -p /app/data /home/node/.claude && chown node:node /app/data /home/node/.claude
USER node
EXPOSE 3000
# 0.0.0.0 inside the container only; compose publishes the port on 127.0.0.1, so the API's
# localhost-only Host check still holds and nothing is reachable from the LAN.
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
