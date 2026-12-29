import { createHash } from 'node:crypto';
import { LedgerMonitor } from '../src/monitor';
import { blockHeaderHash } from '../src/qscc';
import { peerDown } from './fakes';

type Peer = { height: bigint; fork?: bigint; commitFork?: bigint; down?: boolean; blockFails?: boolean };
let peers: { terminal: Peer; carrier: Peer };
let monitor: LedgerMonitor;
const view = (org: 'terminal' | 'carrier') => ({
  chainInfo: async () => {
    if (peers[org].down) throw peerDown();
    return { height: peers[org].height };
  },
  block: async (n: bigint) => {
    const p = peers[org];
    if (p.blockFails) throw peerDown();
    return {
      number: n,
      headerHash: `h${n}${p.fork !== undefined && n >= p.fork ? org : ''}`,
      commitHash: `c${n}${p.commitFork !== undefined && n >= p.commitFork ? org : ''}`,
    };
  },
});
const status = async () => (await monitor.check()).ledger.status;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  peers = { terminal: { height: 10n }, carrier: { height: 10n } };
  monitor = new LedgerMonitor({ terminal: view('terminal'), carrier: view('carrier') }, 30, () => undefined);
});
afterEach(() => jest.useRealTimers());

test('높이와 해시가 같으면 MATCHED', async () => {
  expect(await monitor.check()).toMatchObject({ ledger: { status: 'MATCHED', comparedBlock: 9 }, peers: { terminal: { status: 'UP', height: 10 } } });
});
test('같은 높이에서 헤더나 COMMIT_HASH가 다르면 DIVERGED', async () => {
  peers.carrier.fork = 9n;
  expect(await status()).toBe('DIVERGED');
  peers.carrier = { height: 10n, commitFork: 5n };
  expect(await status()).toBe('DIVERGED');
});
test('높이가 달라도 공통 구간이 다르면 바로 DIVERGED', async () => {
  peers.carrier = { height: 7n, commitFork: 6n };
  expect(await monitor.check()).toMatchObject({ ledger: { status: 'DIVERGED', comparedBlock: 6 } });
});
test('높이 차이가 30초 이어지면 SYNCING에서 SYNC_STALLED로 바뀌고, 따라잡으면 MATCHED', async () => {
  peers.carrier.height = 7n;
  expect(await status()).toBe('SYNCING');
  jest.advanceTimersByTime(29_000);
  expect(await status()).toBe('SYNCING');
  jest.advanceTimersByTime(1_000);
  expect(await monitor.check()).toMatchObject({ ledger: { status: 'SYNC_STALLED', heightDifferenceSec: 30 } });
  peers.carrier.height = 10n;
  expect(await status()).toBe('MATCHED');
  peers.carrier.height = 9n;
  expect(await status()).toBe('SYNCING');
});
test('한쪽이 멈추면 그쪽만 DOWN, 원장은 UNAVAILABLE이고 지연 시간을 새로 센다', async () => {
  peers.carrier.height = 7n;
  await status();
  jest.advanceTimersByTime(40_000);
  peers.carrier.down = true;
  expect(await monitor.check()).toMatchObject({
    peers: { terminal: { status: 'UP' }, carrier: { status: 'DOWN', height: null } }, ledger: { status: 'UNAVAILABLE', comparedBlock: null },
  });
  peers.carrier.down = false;
  expect(await status()).toBe('SYNCING');
});
test('블록을 읽지 못하면 비교했다고 하지 않는다', async () => {
  peers.terminal.blockFails = true;
  expect(await monitor.check()).toMatchObject({ peers: { terminal: { status: 'DOWN' } }, ledger: { status: 'UNAVAILABLE' } });
});
test('블록 해시는 Fabric의 DER 규칙을 따른다', () => {
  const [prev, data] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];
  const der = (n: string) => createHash('sha256')
    .update(Buffer.from(`30${(70 + n.length / 2 - 0).toString(16)}02${(n.length / 2).toString(16).padStart(2, '0')}${n}`, 'hex'))
    .update(Buffer.concat([Buffer.from('0420', 'hex'), prev, Buffer.from('0420', 'hex'), data])).digest('hex');
  for (const [n, encoded] of [[0n, '00'], [1n, '01'], [127n, '7f'], [128n, '0080'], [256n, '0100'], [65535n, '00ffff']] as const) {
    expect(blockHeaderHash(n, prev, data)).toBe(der(encoded));
  }
});
