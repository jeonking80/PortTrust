// fabric-gateway가 쓰는 @noble 패키지는 ESM만 제공한다. Jest가 읽을 수 있게 CommonJS로 바꾼다.
const { transformSync } = require('../../backend/node_modules/esbuild');

module.exports = { process: (source) => ({ code: transformSync(source, { format: 'cjs', target: 'node22' }).code }) };
