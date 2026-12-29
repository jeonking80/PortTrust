# PortTrust 웹 이미지. 빌드 컨텍스트는 저장소 루트이며 scripts/web-up.sh가 사용한다.
# 이미지 버전은 scripts/versions.env의 값을 받는다.
ARG API_NODE_IMAGE=node:22.24.0-alpine
ARG NGINX_IMAGE=nginx:1.30.9-alpine

FROM ${API_NODE_IMAGE} AS build
WORKDIR /src
COPY shared/package.json shared/package-lock.json shared/
COPY frontend/package.json frontend/package-lock.json frontend/.npmrc frontend/
# npm_ca는 사내 프록시를 쓰는 PC에서만 전달되며 이미지에 남지 않는다.
RUN --mount=type=secret,id=npm_ca \
    [ ! -f /run/secrets/npm_ca ] || export NPM_CONFIG_CAFILE=/run/secrets/npm_ca; \
    npm ci --prefix shared --omit=dev --no-audit --no-fund && npm ci --prefix frontend --no-audit --no-fund
COPY shared/src shared/src
COPY frontend/index.html frontend/vite.config.ts frontend/tsconfig.json frontend/
COPY frontend/public frontend/public
COPY frontend/src frontend/src
RUN npm run --prefix frontend build

FROM ${NGINX_IMAGE}
COPY frontend/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /src/frontend/dist /usr/share/nginx/html
USER nginx
ENTRYPOINT ["nginx", "-g", "daemon off;"]
