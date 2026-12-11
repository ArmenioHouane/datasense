# API DataSense — sem dependências de runtime (Node 24: SQLite e TypeScript nativos)
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DB_PATH=/data/datasense.db
COPY package.json ./
COPY src ./src
RUN addgroup -S ds && adduser -S ds -G ds && mkdir -p /data && chown ds:ds /data
USER ds
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "src/main.ts"]
