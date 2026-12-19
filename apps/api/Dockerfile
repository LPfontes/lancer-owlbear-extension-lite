FROM node:24-slim

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src

ENV NODE_ENV=production
ENV PORT=8787
ENV LCP_DB_PATH=/app/data/lcp.sqlite
ENV LCP_STORAGE_DIR=/app/data/lcp-files

EXPOSE 8787

CMD ["node", "--experimental-strip-types", "src/node.ts"]
