// 별도로 설치하지 않고 backend와 gate-3의 고정 버전 패키지를 함께 쓴다. backend 폴더에서 실행한다.
const path = require('node:path');
const backend = path.resolve(__dirname, '../backend/node_modules');
const browser = path.resolve(__dirname, '../scripts/gate-3/node_modules');

module.exports = {
  rootDir: __dirname,
  testEnvironment: 'node',
  modulePaths: [backend, browser],
  transform: {
    '\\.ts$': [path.join(backend, 'ts-jest'), { tsconfig: path.join(__dirname, 'tsconfig.json') }],
    '/@noble/.+\\.js$': path.join(__dirname, 'support/esm.js'),
  },
  transformIgnorePatterns: ['/node_modules/(?!@noble/)'],
  testTimeout: 120_000,
};
