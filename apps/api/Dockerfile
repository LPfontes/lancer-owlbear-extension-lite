FROM node:24-slim

WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY packages/engine/package.json packages/engine/tsconfig.json ./packages/engine/
COPY db ./db

RUN npm install --workspace=@lancer-lite/api --omit=dev

COPY apps/api/src ./apps/api/src

ENV NODE_ENV=production
ENV PORT=8787
ENV LCP_DB_PATH=/data/lcp.sqlite
ENV LCP_STORAGE_DIR=/data/lcp-files

VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "--experimental-strip-types", "apps/api/src/node.ts"]
