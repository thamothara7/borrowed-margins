FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY public public
COPY shared shared
COPY client client
COPY scripts/build-client.mjs scripts/
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY backend backend
COPY shared shared
COPY --from=build /app/dist dist
COPY fixtures/sarvam-demo.mp3 fixtures/
USER node
CMD ["node", "backend/server.mjs"]
