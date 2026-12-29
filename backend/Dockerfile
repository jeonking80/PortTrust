# PortTrust API 이미지. 빌드 컨텍스트는 저장소 루트이며 scripts/api-up.sh가 사용한다.
# API_NODE_IMAGE는 scripts/versions.env의 값을 받는다.
ARG API_NODE_IMAGE=node:22.24.0-alpine

FROM ${API_NODE_IMAGE} AS build
WORKDIR /src
COPY shared/package.json shared/package-lock.json shared/
COPY backend/package.json backend/package-lock.json backend/.npmrc backend/
# npm_ca는 사내 프록시를 쓰는 PC에서만 전달되며 이미지에 남지 않는다.
RUN --mount=type=secret,id=npm_ca \
    [ ! -f /run/secrets/npm_ca ] || export NPM_CONFIG_CAFILE=/run/secrets/npm_ca; \
    npm ci --prefix shared --omit=dev --no-audit --no-fund && npm ci --prefix backend --no-audit --no-fund
COPY shared/src shared/src
COPY backend/src backend/src
RUN npm run --prefix backend build && npm prune --prefix backend --omit=dev --no-audit --no-fund

FROM ${API_NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/backend/package.json ./
COPY --from=build /src/backend/node_modules node_modules
COPY --from=build /src/backend/dist dist
# 개인키 파일은 만든 사람만 읽을 수 있으므로 컨테이너도 같은 UID로 실행한다.
ARG APP_UID=1000
RUN mkdir -p /data /evidence/terminal /evidence/carrier && chown -R ${APP_UID} /data /evidence
USER ${APP_UID}
CMD ["node", "dist/server.js"]
