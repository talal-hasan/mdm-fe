# ── Stage 1: build ────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

# Install deps first so this layer only invalidates when package files change
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npx ng build --configuration production

# ── Stage 2: serve ────────────────────────────────────────────────────────
FROM nginx:1.27-alpine

RUN apk add --no-cache openssl gettext

# Angular CLI outputs to dist/<project-name>/browser — confirm this matches
# your angular.json project name if you ever rename it.
COPY --from=build /app/dist/mdm-fe/browser /usr/share/nginx/html
COPY nginx.conf.template /etc/nginx/nginx.conf.template
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

EXPOSE 80 443
ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]