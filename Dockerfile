FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY dist dist
COPY src src
RUN npm run build
FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/dist dist
COPY server.mjs ./
USER node
CMD ["node","server.mjs"]
