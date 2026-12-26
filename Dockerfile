FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY dist dist
COPY src src
COPY scripts/build-client.mjs scripts/
RUN npm run build
FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY backend backend
COPY --from=build /app/dist dist
COPY server.mjs sarvam.mjs ./
COPY src/http-error.mjs src/costing.js src/
COPY fixtures/sarvam-demo.mp3 fixtures/
USER node
CMD ["node","server.mjs"]
