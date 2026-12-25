# Sysprose's OMG SysML v2 API & Services server (Express) — the optional networked REST +
# OSLC surface. The browser app itself needs no server; this container is only for
# teams that want a shared HTTP API. Run:  docker build -t sysprose-api . &&
# docker run -p 127.0.0.1:5178:5178 -e SYSML_API_TOKEN=<secret> sysprose-api  → OpenAPI at :5178/openapi.json, OSLC at /oslc/*.
# Without `127.0.0.1:` the port is open to the network, and without a token whoever reaches it can read, change and delete.
FROM node:22-slim
WORKDIR /app

# Install dependencies against the lockfile first (better layer caching).
COPY package.json package-lock.json ./
RUN npm ci

# App sources (node_modules, dist, tests excluded via .dockerignore).
COPY . .

ENV PORT=5178
# Bind all interfaces inside the container (the published port is the boundary);
# operators front this with auth/a reverse proxy.
ENV HOST=0.0.0.0
EXPOSE 5178

# Drop privileges — the node:22-slim image ships a non-root `node` user.
USER node

# `npm run serve` = tsx src/server/index.ts (resolves @-aliases + the bundled library).
CMD ["npm", "run", "serve"]
