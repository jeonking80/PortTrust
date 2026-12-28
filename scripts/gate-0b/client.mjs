// 관문 점검용 Gateway 연결. 조직별 계정 인증서로 접속하고, 조회는 자기 조직 Peer로 고정한다.
import { createPrivateKey } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';

const CRYPTO = process.env.CRYPTO_DIR;
export const CHANNEL = process.env.CHANNEL ?? 'porttrust-channel';
const ORGS = {
  terminal: { mspId: 'TerminalOrgMSP', endpoint: process.env.TERMINAL_ENDPOINT ?? 'peer0.terminal:7051' },
  carrier: { mspId: 'CarrierOrgMSP', endpoint: process.env.CARRIER_ENDPOINT ?? 'peer0.carrier:9051' },
};
export const text = (b) => Buffer.from(b).toString('utf8');
export const ok = (m) => console.log(`[확인] ${m}`);
export const errorText = (e) => [e.message, ...(e.details ?? []).map((d) => d.message)];
const only = async (dir) => readFile(path.join(dir, (await readdir(dir))[0]));

const opened = [];
export const closeAll = () => opened.forEach((close) => close());
export async function open(org, user, chaincode) {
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
  const contract = network.getContract(chaincode);
  // 다른 조직 Peer로 우회하지 않도록 자기 조직으로 고정한다(기획서 3.7.1).
  const read = (c) => (fn, ...args) => c.evaluate(fn, { arguments: args, endorsingOrganizations: [mspId] });
  const endorse = (fn, args, options = {}) => contract.newProposal(fn, { arguments: args, ...options }).endorse();
  return {
    org, user, mspId,
    get: read(contract),
    qscc: read(network.getContract('qscc')),
    /** 보증까지만 받아 둔다. 제출 시점을 조절하는 충돌 시험에 쓴다. */
    endorse,
    /** 보증·제출 후 커밋 결과를 돌려준다. */
    write: async (fn, args, options) => commit(await endorse(fn, args, options)),
  };
}
export const commit = async (endorsed) => (await endorsed.submit()).getStatus();
