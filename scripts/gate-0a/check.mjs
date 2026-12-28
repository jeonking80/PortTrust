// Gate 0a: fabric-gateway로 쓰기 거래 1건을 보증·커밋하고 양측 Peer에서 같은 결과를 확인한다.
// Stage 0b·2에서 쓸 qscc 응답과 오류 문구도 함께 실측한다.
import assert from 'node:assert/strict';
import { createPrivateKey } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { common, peer } from '@hyperledger/fabric-protos';

const CRYPTO = process.env.CRYPTO_DIR;
const CHANNEL = process.env.CHANNEL ?? 'gate0a';
const CHAINCODE = process.env.CHAINCODE ?? 'basic';
const COMMIT_HASH = common.BlockMetadataIndex.COMMIT_HASH;
const TX_FILTER = common.BlockMetadataIndex.TRANSACTIONS_FILTER;
const text = (b) => Buffer.from(b).toString('utf8');
const hex = (b) => Buffer.from(b).toString('hex');
const ok = (m) => console.log(`[확인] ${m}`);

async function open(org, mspId, endpoint) {
  const base = path.join(CRYPTO, 'peerOrganizations', `${org}.example.com`);
  const host = `peer0.${org}.example.com`;
  const first = async (dir) => readFile(path.join(dir, (await readdir(dir))[0]));
  const msp = path.join(base, 'users', `User1@${org}.example.com`, 'msp');
  const client = new grpc.Client(
    endpoint,
    grpc.credentials.createSsl(await readFile(path.join(base, 'peers', host, 'tls', 'ca.crt'))),
    { 'grpc.ssl_target_name_override': host },
  );
  const gateway = connect({
    client,
    identity: { mspId, credentials: await first(path.join(msp, 'signcerts')) },
    signer: signers.newPrivateKeySigner(createPrivateKey(await first(path.join(msp, 'keystore')))),
    hash: hash.sha256,
    evaluateOptions: () => ({ deadline: Date.now() + 10_000 }),
    endorseOptions: () => ({ deadline: Date.now() + 30_000 }),
    submitOptions: () => ({ deadline: Date.now() + 10_000 }),
    commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
  });
  const network = gateway.getNetwork(CHANNEL);
  // 다른 조직 Peer로 우회하지 않도록 자기 조직으로 고정한다(기획서 3.7.1).
  const evaluate = (contract) => (fn, ...args) =>
    contract.evaluate(fn, { arguments: args, endorsingOrganizations: [mspId] });
  return {
    mspId,
    contract: network.getContract(CHAINCODE),
    read: evaluate(network.getContract(CHAINCODE)),
    qscc: evaluate(network.getContract('qscc')),
    close: () => { gateway.close(); client.close(); },
  };
}

const errorText = (e) => [e.message, ...(e.details ?? []).map((d) => d.message)];

const orgs = [
  await open('org1', 'Org1MSP', process.env.ORG1_ENDPOINT ?? 'peer0.org1.example.com:7051'),
  await open('org2', 'Org2MSP', process.env.ORG2_ENDPOINT ?? 'peer0.org2.example.com:9051'),
];
try {
  // 1. 쓰기 거래 1건: 보증 → 제출 → 커밋
  const id = `gate0a-${Date.now()}`;
  const proposal = orgs[0].contract.newProposal('CreateAsset', { arguments: [id, 'blue', '5', 'terminal', '100'] });
  const txId = proposal.getTransactionId();
  const submitted = await (await proposal.endorse()).submit();
  const status = await submitted.getStatus();
  assert.equal(status.code, peer.TxValidationCode.VALID);
  ok(`커밋 VALID(0): tx ${txId}, 블록 ${status.blockNumber}`);

  // 2. 양측 Peer 조회. 상대 Peer는 커밋이 조금 늦을 수 있어 최대 15초 기다린다.
  for (const o of orgs) {
    for (const until = Date.now() + 15_000; ;) {
      const { height } = common.BlockchainInfo.deserializeBinary(await o.qscc('GetChainInfo', CHANNEL)).toObject();
      if (BigInt(height) > status.blockNumber) break;
      assert.ok(Date.now() < until, `${o.mspId} 블록 동기화 시간 초과`);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  const assets = await Promise.all(orgs.map(async (o) => text(await o.read('ReadAsset', id))));
  assert.equal(assets[0], assets[1]);
  assert.equal(JSON.parse(assets[0]).ID, id);
  ok(`양측 Peer 조회 일치: ${assets[0]}`);

  // 3. 양측 블록 비교
  const blocks = await Promise.all(orgs.map(async (o) =>
    common.Block.deserializeBinary(await o.qscc('GetBlockByNumber', CHANNEL, String(status.blockNumber)))));
  const meta = blocks.map((b) => b.getMetadata().getMetadataList_asU8());
  assert.equal(hex(blocks[0].getHeader().getDataHash_asU8()), hex(blocks[1].getHeader().getDataHash_asU8()));
  // 메타데이터에는 common.Metadata로 감싼 값이 들어 있어 풀어야 32바이트 해시가 나온다.
  const commitHashes = meta.map((m) => hex(common.Metadata.deserializeBinary(m[COMMIT_HASH]).getValue_asU8()));
  assert.match(commitHashes[0], /^[0-9a-f]{64}$/);
  assert.equal(commitHashes[0], commitHashes[1]);
  assert.equal(hex(meta[0][TX_FILTER]), hex(meta[1][TX_FILTER]));
  ok(`양측 COMMIT_HASH(인덱스 ${COMMIT_HASH}) 일치: ${commitHashes[0]}`);

  const processed = await Promise.all(orgs.map(async (o) =>
    peer.ProcessedTransaction.deserializeBinary(await o.qscc('GetTransactionByID', CHANNEL, txId))));
  assert.deepEqual(processed.map((p) => p.getValidationcode()), [0, 0]);
  ok('양측 qscc.GetTransactionByID validationCode 0');

  // 4. AND 보증 정책 확인: 한쪽 조직만 보증한 거래는 커밋 검증에서 거부돼야 한다.
  const single = await (await orgs[0].contract.newProposal('CreateAsset', {
    arguments: [`${id}-single`, 'red', '1', 'terminal', '1'], endorsingOrganizations: ['Org1MSP'],
  }).endorse()).submit();
  assert.equal((await single.getStatus()).code, peer.TxValidationCode.ENDORSEMENT_POLICY_FAILURE);
  ok('단일 조직 보증 거래는 ENDORSEMENT_POLICY_FAILURE(10)로 거부');

  // 5. 오류 문구 실측 (기획서 3.6)
  const missing = '0'.repeat(64);
  await assert.rejects(orgs[0].qscc('GetTransactionByID', CHANNEL, missing), (e) => {
    console.log(`[실측] 미출현 오류: code=${e.code} ${JSON.stringify(errorText(e))}`);
    return errorText(e).some((m) => m.includes(`no such transaction ID [${missing}] in index`));
  });
  ok('미출현 판별 문구 일치');

  await assert.rejects(
    orgs[0].contract.newProposal('CreateAsset', { arguments: [id, 'blue', '5', 'terminal', '100'] }).endorse(),
    (e) => {
      console.log(`[실측] 체인코드 거부: code=${e.code} ${JSON.stringify(errorText(e))}`);
      return errorText(e).some((m) => m.includes(`The asset ${id} already exists`));
    },
  );
  ok('체인코드 오류 원문이 details에 전달됨');
} finally {
  orgs.forEach((o) => o.close());
}
