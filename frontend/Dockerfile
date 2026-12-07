FROM node:22-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Hot reload (docker-compose.dev.yml)
FROM base AS dev
COPY . .
EXPOSE 5190
CMD ["npm", "run", "dev"]

FROM base AS build
COPY . .
RUN npm run build

# Production: static files + /api proxy
FROM nginx:1.27-alpine AS prod
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
