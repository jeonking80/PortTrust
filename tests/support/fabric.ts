// 운영 코드(backend/src)의 원장 연결과 거래 처리를 이 PC에서 실제 네트워크에 붙인다.
// 보증과 제출 사이를 멈추거나 응답을 잃는 상황은 배포된 API로는 때를 맞출 수 없어 이 방식으로 재현한다.
import { createPrivateKey } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { MSP_IDS, type Config, type OrgSlug } from '../../backend/src/config';
import { FabricConnection, type Ledger } from '../../backend/src/fabric';
import { Reconciler } from '../../backend/src/reconciler';
import { RequestStore } from '../../backend/src/store';
import { toResponse, TransactionService, type WriteRequest } from '../../backend/src/transactions';

const CHANNEL = 'porttrust-channel';
const PEERS: Record<OrgSlug, string> = { terminal: 'localhost:7051', carrier: 'localhost:9051' };
const mspDir = (orgs: string, org: OrgSlug, user: string) => path.join(orgs, org, 'users', user, 'msp');
const tlsCa = (orgs: string, org: OrgSlug) => path.join(orgs, org, 'peers', `peer0.${org}`, 'tls/ca.crt');

/** API 컨테이너와 같은 폴더 구조를 링크로 만들어 운영 연결 코드를 그대로 쓴다. 키는 복사하지 않는다. */
export function openFabric(root: string, timeoutsMs: Partial<Config['timeoutsMs']> = {}) {
  const orgs = path.join(root, 'network/organizations/peerOrganizations');
  const dir = mkdtempSync(path.join(tmpdir(), 'porttrust-e2e-'));
  const [keysDir, tlsDir] = [path.join(dir, 'keys'), path.join(dir, 'tls')];
  mkdirSync(tlsDir);
  for (const [org, users] of [['terminal', ['term_op_01', 'auditor_01']], ['carrier', ['carrier_drv_01', 'carrier_drv_02', 'auditor_01']]] as const) {
    mkdirSync(path.join(keysDir, org), { recursive: true });
    for (const user of users) symlinkSync(mspDir(orgs, org, user), path.join(keysDir, org, user));
    symlinkSync(tlsCa(orgs, org), path.join(tlsDir, `${org}.crt`));
  }
  const connection = new FabricConnection({
    channel: CHANNEL, chaincode: 'porttrust', peers: PEERS, keysDir, tlsDir,
    timeoutsMs: { evaluate: 5_000, endorse: 30_000, submit: 10_000, commitStatus: 30_000, ...timeoutsMs },
  } as Config);
  return {
    ledger: (org: OrgSlug, user: string): Ledger => connection.open(org, user),
    close: () => { connection.close(); rmSync(dir, { recursive: true }); },
  };
}

/** 자기 조직 Peer의 보증만 받아 제출하는 원장. 운영 코드에는 없는 우회 시도를 흉내 낸다. */
export function openSoleEndorser(root: string, org: OrgSlug, user: string, base: Ledger) {
  const orgs = path.join(root, 'network/organizations/peerOrganizations');
  const only = (dir: string) => readFileSync(path.join(mspDir(orgs, org, user), dir, readdirSync(path.join(mspDir(orgs, org, user), dir))[0]));
  const client = new grpc.Client(PEERS[org], grpc.credentials.createSsl(readFileSync(tlsCa(orgs, org))), { 'grpc.ssl_target_name_override': `peer0.${org}` });
  const mspId = MSP_IDS[org];
  const gateway = connect({
    client, hash: hash.sha256, identity: { mspId, credentials: only('signcerts') }, signer: signers.newPrivateKeySigner(createPrivateKey(only('keystore'))),
  });
  const contract = gateway.getNetwork(CHANNEL).getContract('porttrust');
  const ledger: Ledger = {
    ...base,
    prepare: (fn, args) => {
      const proposal = contract.newProposal(fn, { arguments: args, endorsingOrganizations: [mspId] });
      return {
        txId: proposal.getTransactionId(),
        endorse: async () => {
          const endorsed = await proposal.endorse();
          return { result: Buffer.from(endorsed.getResult()).toString('utf8'), submit: () => endorsed.submit() };
        },
      };
    },
  };
  return { ledger, close: () => { gateway.close(); client.close(); } };
}

type Endorsed = Awaited<ReturnType<ReturnType<Ledger['prepare']>['endorse']>>;
/** 보증을 받은 뒤의 동작을 바꾼다. */
export const afterEndorse = (ledger: Ledger, change: (endorsed: Endorsed) => Promise<Endorsed>): Ledger => ({
  ...ledger,
  prepare: (fn, args) => {
    const proposal = ledger.prepare(fn, args);
    return { txId: proposal.txId, endorse: async () => change(await proposal.endorse()) };
  },
});

/** 정해진 수가 모두 도착해야 함께 통과한다. */
export function barrier(count: number): () => Promise<void> {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return () => { if (--count === 0) open(); return opened; };
}

/** 메모리 저장소를 쓰는 거래 처리기. 응답은 배포된 API와 같은 코드로 만든다. */
export function openService(ledgerOf: (owner: string) => Ledger, reconcileTimeoutSec = 180) {
  const store = new RequestStore(':memory:');
  const reconciler = new Reconciler(store, (owner, txId) => ledgerOf(owner).transaction(txId), reconcileTimeoutSec, () => undefined);
  const transactions = new TransactionService(store, reconciler, ledgerOf, () => undefined);
  return {
    store,
    reconciler,
    write: async (owner: string, requestId: string, fn: string, args: string[]) => {
      const request: WriteRequest = { owner, requestId, method: 'POST', path: `/${fn}`, body: args, fn, args };
      const { httpStatus: http, body } = toResponse(await transactions.execute(request));
      return { http, body: body as Record<string, any> };
    },
    close: () => { reconciler.stop(); store.close(); },
  };
}
