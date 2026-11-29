# MedNurse: one container serves the API and the built web app.
# Build and run with:  docker compose up --build

# --- Stage 1: install everything and build the client --------------------------
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Set to 1 to open real tel: links instead of the mocked call screen (baked into the client).
ARG VITE_USE_TEL=0
ENV VITE_USE_TEL=$VITE_USE_TEL
RUN npm run build

# --- Stage 2: production image ------------------------------------------------
FROM node:24-slim
ENV NODE_ENV=production \
    PORT=3001 \
    DB_FILE=/data/mednurse.db
WORKDIR /app

# Only runtime dependencies (Express). The server runs its TypeScript directly
# with Node's built-in type stripping, so no compile step is needed.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server/src ./server/src
COPY shared/src ./shared/src
COPY --from=build /app/client/dist ./client/dist

# The database lives in /data, which docker-compose mounts as a named volume,
# so data survives restarts and image rebuilds.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/index.ts"]
