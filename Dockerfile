# agent-pack: the roster API and the web app, in one Railway service.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production

# Workspace manifests first, so dependency installs cache across code changes.
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/cast/package.json packages/cast/
COPY packages/cli/package.json packages/cli/
COPY packages/files/package.json packages/files/
COPY packages/packs/package.json packages/packs/
COPY packages/render/package.json packages/render/
COPY packages/schema/package.json packages/schema/
COPY packages/store/package.json packages/store/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# Dev dependencies stay: the server runs TypeScript through tsx, and migrations need the prisma CLI.
RUN npm ci --include=dev --no-audit --no-fund

COPY . .
RUN npm run build

# The server listens on localhost unless told otherwise.
ENV HOST=::
EXPOSE 8790
# Migrate, then serve. Needs DATABASE_URL; Railway sets PORT.
CMD ["sh", "-c", "npm run migrate:deploy -w @agent-pack/store && exec npm start -w @agent-pack/server"]
