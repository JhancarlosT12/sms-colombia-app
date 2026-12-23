FROM node:20-alpine

WORKDIR /app

# Copiar código fuente (sin dependencias externas)
COPY package.json ./
COPY src ./src
COPY public ./public

# Carpeta persistente para store.json (montar volumen aquí en Railway/Render/Docker)
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV DATA_DIR=/app/data

EXPOSE 3030

CMD ["node", "src/server.js"]
