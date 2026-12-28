// Gate 0b: 커스텀 네트워크에서 계정별 신원, 보증 정책, 원장 정합성, auditor 권한, 오류 문구를 확인한다.
import assert from 'node:assert/strict';
import { createPrivateKey } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { common, msp, peer } from '@hyperledger/fabric-protos';

const CRYPTO = process.env.CRYPTO_DIR;
const CHANNEL = process.env.CHANNEL ?? 'porttrust-channel';
const { COMMIT_HASH, TRANSACTIONS_FILTER } = common.BlockMetadataIndex;
const { VALID, ENDORSEMENT_POLICY_FAILURE } = peer.TxValidationCode;
const ORGS = {
  terminal: { mspId: 'TerminalOrgMSP', endpoint: process.env.TERMINAL_ENDPOINT ?? 'peer0.terminal:7051' },
  carrier: { mspId: 'CarrierOrgMSP', endpoint: process.env.CARRIER_ENDPOINT ?? 'peer0.carrier:9051' },
};
const text = (b) => Buffer.from(b).toString('utf8');
const hex = (b) => Buffer.from(b).toString('hex');
const ok = (m) => console.log(`[확인] ${m}`);
const errorText = (e) => [e.message, ...(e.details ?? []).map((d) => d.message)];
const only = async (dir) => readFile(path.join(dir, (await readdir(dir))[0]));

const opened = [];
async function open(org, user) {
  const { mspId, endpoint } = ORGS[org];
  const base = path.join(CRYPTO, 'peerOrganizations', org);
  const client = new grpc.Client(
    endpoint,
    grpc.credentials.createSsl(await readFile(path.join(base, 'peers', `peer0.${org}`, 'tls', 'ca.crt'))),
    { 'grpc.ssl_target_name_override': `peer0.${org}` },
  );
  const userMsp = path.join(base, 'users', user, 'msp');
  const gateway = connect({
    client,
    identity: { mspId, credentials: await only(path.join(userMsp, 'signcerts')) },
    signer: signers.newPrivateKeySigner(createPrivateKey(await only(path.join(userMsp, 'keystore')))),
    hash: hash.sha256,
    evaluateOptions: () => ({ deadline: Date.now() + 10_000 }),
    endorseOptions: () => ({ deadline: Date.now() + 30_000 }),
    submitOptions: () => ({ deadline: Date.now() + 10_000 }),
    commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
  });
  opened.push(() => { gateway.close(); client.close(); });
  const network = gateway.getNetwork(CHANNEL);
  const contract = network.getContract('probe');
  // 다른 조직 Peer로 우회하지 않도록 자기 조직으로 고정한다(기획서 3.7.1).
  const read = (c) => (fn, ...args) => c.evaluate(fn, { arguments: args, endorsingOrganizations: [mspId] });
  return {
    org, user, mspId,
    get: read(contract),
    qscc: read(network.getContract('qscc')),
    write: async (args, options = {}) => {
      const proposal = contract.newProposal('Put', { arguments: args, ...options });
      const submitted = await (await proposal.endorse()).submit();
      return submitted.getStatus();
    },
  };
}

function endorsers(processed) {
  const payload = common.Payload.deserializeBinary(processed.getTransactionenvelope().getPayload_asU8());
  const action = peer.Transaction.deserializeBinary(payload.getData_asU8()).getActionsList()[0];
  return peer.ChaincodeActionPayload.deserializeBinary(action.getPayload_asU8()).getAction().getEndorsementsList()
    .map((e) => msp.SerializedIdentity.deserializeBinary(e.getEndorser_asU8()).getMspid()).sort();
}

try {
  // 1. 계정별 신원: 인증서의 hf.EnrollmentID와 role을 체인코드가 읽을 수 있어야 한다.
  const users = {};
  for (const [org, user, role] of [
    ['terminal', 'term_op_01', 'terminal_operator'], ['terminal', 'auditor_01', 'auditor'],
    ['carrier', 'carrier_drv_01', 'carrier_driver'], ['carrier', 'carrier_drv_02', 'carrier_driver'],
    ['carrier', 'auditor_01', 'auditor'],
  ]) {
    const u = users[`${user}@${org}`] = await open(org, user);
    const who = JSON.parse(text(await u.get('WhoAmI')));
    assert.deepEqual([who.mspId, who.enrollmentId, who.role], [u.mspId, user, role]);
    assert.match(who.certSubject, /^x509::.*::.*/);
    ok(`신원 ${who.mspId} / ${who.enrollmentId} / role=${who.role}`);
  }
  const operator = users['term_op_01@terminal'];
  const driver = users['carrier_drv_01@carrier'];
  const auditors = [users['auditor_01@terminal'], users['auditor_01@carrier']];

  // 2. 양쪽 조직에서 각각 쓰기 → 커밋
  const id = `gate0b-${Date.now()}`;
  await operator.write([`${id}-t`, id]).then((s) => assert.equal(s.code, VALID));
  const status = await driver.write([`${id}-c`, id]);
  assert.equal(status.code, VALID);
  ok(`양측 쓰기 커밋 VALID(0): tx ${status.transactionId}, 블록 ${status.blockNumber}`);

  // 3. 이하 조회는 관제(api-monitor)처럼 조직별 auditor로 한다.
  for (const a of auditors) {
    for (const until = Date.now() + 15_000; ;) {
      const { height } = common.BlockchainInfo.deserializeBinary(await a.qscc('GetChainInfo', CHANNEL)).toObject();
      if (BigInt(height) > status.blockNumber) break;
      assert.ok(Date.now() < until, `${a.mspId} 블록 동기화 시간 초과`);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  const [s1, s2] = await Promise.all(auditors.map(async (a) => text(await a.get('Get', `${id}-c`))));
  assert.equal(JSON.parse(s1).value, id);
  assert.equal(s1, s2);
  const [q1, q2] = await Promise.all(auditors.map(async (a) => JSON.parse(text(await a.get('FindByValue', id)))));
  assert.deepEqual(q1.sort(), [`${id}-c`, `${id}-t`]);
  assert.deepEqual(q2.sort(), q1);
  ok('양측 Peer 조회와 CouchDB 리치 쿼리 결과 일치');

  const blocks = await Promise.all(auditors.map(async (a) =>
    common.Block.deserializeBinary(await a.qscc('GetBlockByNumber', CHANNEL, String(status.blockNumber)))));
  const meta = blocks.map((b) => b.getMetadata().getMetadataList_asU8());
  const commitHashes = meta.map((m) => hex(common.Metadata.deserializeBinary(m[COMMIT_HASH]).getValue_asU8()));
  assert.match(commitHashes[0], /^[0-9a-f]{64}$/);
  assert.equal(commitHashes[0], commitHashes[1]);
  assert.equal(hex(blocks[0].getHeader().getDataHash_asU8()), hex(blocks[1].getHeader().getDataHash_asU8()));
  assert.equal(hex(meta[0][TRANSACTIONS_FILTER]), hex(meta[1][TRANSACTIONS_FILTER]));
  ok(`auditor qscc 조회, 양측 COMMIT_HASH 일치: ${commitHashes[0]}`);

  for (const a of auditors) {
    const tx = peer.ProcessedTransaction.deserializeBinary(await a.qscc('GetTransactionByID', CHANNEL, status.transactionId));
    assert.equal(tx.getValidationcode(), VALID);
    assert.deepEqual(endorsers(tx), ['CarrierOrgMSP', 'TerminalOrgMSP']);
  }
  ok('거래에 TerminalOrgMSP·CarrierOrgMSP 양측 보증 서명 확인');

  // 4. auditor 쓰기 차단
  for (const a of auditors) {
    await assert.rejects(a.write([`${id}-x`, 'x']), (e) => {
      if (a === auditors[0]) console.log(`[실측] auditor 쓰기 거부: code=${e.code} ${JSON.stringify(errorText(e))}`);
      return errorText(e).some((m) => m.startsWith('chaincode response 500, PORTTRUST_ERR:403:UNAUTHORIZED_ROLE:'));
    });
  }
  ok('양측 auditor 쓰기 차단(PORTTRUST_ERR:403:UNAUTHORIZED_ROLE)');

  // 5. 한쪽 조직만 보증한 거래 거부
  for (const u of [operator, driver]) {
    const s = await u.write([`${id}-single`, 'x'], { endorsingOrganizations: [u.mspId] });
    assert.equal(s.code, ENDORSEMENT_POLICY_FAILURE);
  }
  for (const a of auditors) assert.equal(text(await a.get('Get', `${id}-single`)), '');
  ok('단일 조직 보증 거래는 양쪽 모두 ENDORSEMENT_POLICY_FAILURE(10), 상태 미반영');

  // 6. 미출현 txId 오류 문구
  const missing = '0'.repeat(64);
  for (const a of auditors) {
    await assert.rejects(a.qscc('GetTransactionByID', CHANNEL, missing), (e) => {
      if (a === auditors[0]) console.log(`[실측] 미출현 오류: code=${e.code} ${JSON.stringify(errorText(e))}`);
      return errorText(e).some((m) => m.includes(`no such transaction ID [${missing}] in index`));
    });
  }
  ok('양측 미출현 판별 문구 일치');
} finally {
  opened.forEach((close) => close());
}
