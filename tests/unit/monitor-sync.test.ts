// 시나리오 6(c): 실제 네트워크에서 만들 수 없는 원장 분기와 동기화 정체를 qscc 응답(protobuf)을 흉내 내 확인한다.
// 판정 규칙의 세부 조합은 backend/test/monitor.test.ts가 맡고, 여기서는 응답 해석부터 판정까지 이어서 본다.
import { createHash } from 'node:crypto';
import { common } from '@hyperledger/fabric-protos';
import { LedgerMonitor } from '../../backend/src/monitor';
import { decodeBlock, decodeChainInfo } from '../../backend/src/qscc';

const sha = (text: string) => createHash('sha256').update(text).digest();

interface PeerState { height: number; dataFrom?: number; commitFrom?: number; down?: boolean }
/** qscc.GetChainInfo와 qscc.GetBlockByNumber가 돌려주는 바이트. from 번호부터는 이 Peer만 다른 내용을 가진다. */
function qscc(name: string, state: () => PeerState) {
  const forked = (from: number | undefined, n: number) => (from !== undefined && n >= from ? name : '');
  const respond = <T>(make: (s: PeerState) => T) => async () => {
    if (state().down) throw new Error('14 UNAVAILABLE');
    return make(state());
  };
  return {
    chainInfo: respond((s) => {
      const info = new common.BlockchainInfo();
      info.setHeight(s.height);
      return decodeChainInfo(info.serializeBinary());
    }),
    block: (number: bigint) => respond((s) => {
      const n = Number(number);
      const header = new common.BlockHeader();
      header.setNumber(n);
      header.setPreviousHash(sha(`data${n - 1}${forked(s.dataFrom, n - 1)}`));
      header.setDataHash(sha(`data${n}${forked(s.dataFrom, n)}`));
      const commitHash = new common.Metadata();
      commitHash.setValue(sha(`commit${n}${forked(s.commitFrom, n)}`));
      const metadata = new common.BlockMetadata();
      metadata.setMetadataList([...[0, 1, 2, 3].map(() => new Uint8Array()), commitHash.serializeBinary()]);
      const block = new common.Block();
      block.setHeader(header);
      block.setMetadata(metadata);
      return decodeBlock(block.serializeBinary());
    })(),
  };
}

let terminal: PeerState;
let carrier: PeerState;
let monitor: LedgerMonitor;
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  terminal = { height: 20 };
  carrier = { height: 20 };
  monitor = new LedgerMonitor({ terminal: qscc('terminal', () => terminal), carrier: qscc('carrier', () => carrier) }, 30, () => undefined);
});
afterEach(() => jest.useRealTimers());

test('같은 높이에서 모든 값이 같으면 MATCHED이고, 비교한 값은 qscc가 준 COMMIT_HASH다', async () => {
  const status = await monitor.check();
  expect(status.ledger).toEqual({ status: 'MATCHED', comparedBlock: 19, heightDifferenceSec: 0 });
  expect(status.peers.terminal.commitHash).toBe(sha('commit19').toString('hex'));
  expect(status.peers.carrier).toEqual(status.peers.terminal);
});

test('DIVERGED: 같은 높이인데 COMMIT_HASH만 다르다 (블록은 같고 검증 결과·상태 반영이 다름)', async () => {
  carrier.commitFrom = 15;
  const status = await monitor.check();
  expect(status.ledger.status).toBe('DIVERGED');
  expect(status.peers.carrier.headerHash).toBe(status.peers.terminal.headerHash);
  expect(status.peers.carrier.commitHash).not.toBe(status.peers.terminal.commitHash);
});

test('DIVERGED: 같은 높이인데 블록 내용이 다르다', async () => {
  carrier.dataFrom = 19;
  expect((await monitor.check()).ledger.status).toBe('DIVERGED');
});

test('DIVERGED: 높이가 달라도 공통 최소 높이의 값이 다르면 동기화 중으로 보지 않는다', async () => {
  carrier = { height: 12, commitFrom: 11 };
  expect((await monitor.check()).ledger).toMatchObject({ status: 'DIVERGED', comparedBlock: 11 });
});

test('SYNC_STALLED: 공통 구간은 같지만 높이 차이가 30초 이상 이어진다', async () => {
  carrier.height = 12;
  expect((await monitor.check()).ledger.status).toBe('SYNCING');
  jest.advanceTimersByTime(20_000);
  carrier.height = 13; // 조금 따라와도 여전히 뒤처져 있으면 처음 벌어진 때부터 센다.
  expect((await monitor.check()).ledger).toMatchObject({ status: 'SYNCING', comparedBlock: 12, heightDifferenceSec: 20 });
  jest.advanceTimersByTime(10_000);
  expect((await monitor.check()).ledger).toMatchObject({ status: 'SYNC_STALLED', heightDifferenceSec: 30 });
  carrier.height = 20;
  expect((await monitor.check()).ledger.status).toBe('MATCHED');
});

test('한쪽이 응답하지 않으면 남은 쪽만으로 MATCHED라고 하지 않는다', async () => {
  carrier.down = true;
  expect(await monitor.check()).toMatchObject({
    peers: { terminal: { status: 'UP' }, carrier: { status: 'DOWN', commitHash: null } }, ledger: { status: 'UNAVAILABLE', comparedBlock: null },
  });
});
