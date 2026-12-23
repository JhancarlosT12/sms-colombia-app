FROM node:20-alpine

WORKDIR /app

# Copiar código fuente (sin dependencias externas)
COPY package.json ./
COPY src ./src
COPY public ./public

# Carpeta persistente para store.json (montar volumen aquí en Railway/Render/Docker)
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3030
ENV DATA_DIR=/app/data

EXPOSE 3030

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["node", "src/server.js"]
