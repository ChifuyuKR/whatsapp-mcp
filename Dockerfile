FROM node:24-bookworm-slim
# git : requis par npm si une dépendance est tirée d'un dépôt
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
RUN mkdir /data && chown node:node /data
ENV TZ=Europe/Paris NODE_ENV=production
USER node
CMD ["node", "src/index.js"]
