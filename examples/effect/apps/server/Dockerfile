# The server. Build it from the app's root:
#   docker build --file apps/server/Dockerfile .
# It makes and changes its tables when it starts. docs/SPEC.md lists the settings it needs.
FROM node:26-slim AS base
RUN npm install --global pnpm@10.33.4
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter ./apps/server

ENV NODE_ENV=production PORT=3001
EXPOSE 3001
USER node
WORKDIR /app/apps/server
CMD ["node", "--import", "tsx", "src/index.ts"]
