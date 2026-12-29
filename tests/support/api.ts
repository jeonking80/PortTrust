// 실행 중인 API 3기를 이 PC에서 호출하는 도구
import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isValidContainerNo, type HandoverAsset } from '../../shared/src';

const ROOT = path.resolve(__dirname, '../..');
const RESULTS = path.join(ROOT, 'tests/results');
const PORTS = { terminal: 4001, carrier: 4002, monitor: 4003 };
export type Handover = HandoverAsset & { currentPayloadHash: string };

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** 증적으로 남길 값을 tests/results에 저장한다. */
export function record(name: string, data: unknown): void {
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(path.join(RESULTS, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
}
export const resultPath = (name: string) => path.join(RESULTS, name);

export async function until<T>(name: string, probe: () => Promise<T | false | null | undefined>, seconds = 60, everyMs = 300): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(everyMs)) {
    try {
      const value = await probe();
      if (value) return value;
      last = value;
    } catch (error) {
      last = (error as Error).message;
    }
  }
  throw new Error(`시간 초과: ${name} (마지막: ${String(last)})`);
}

export interface Reply { http: number; body: any; headers: Headers }

export class Client {
  private cookie?: string;
  constructor(private readonly instance: keyof typeof PORTS, readonly user?: string) {}

  async send(method: string, route: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const raw = Buffer.isBuffer(body);
    const response = await fetch(`http://127.0.0.1:${PORTS[this.instance]}${route}`, {
      method,
      headers: {
        ...(this.cookie && { cookie: this.cookie }),
        ...(body !== undefined && { 'content-type': raw ? 'image/jpeg' : 'application/json' }), ...headers,
      },
      body: raw ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { http: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  }

  async login(): Promise<this> {
    const r = await this.send('POST', '/api/auth/login', { userId: this.user, password: password(this.user!) });
    if (r.http !== 200) throw new Error(`로그인 실패 ${this.user}: ${r.http}`);
    this.cookie = r.headers.get('set-cookie')!.split(';')[0];
    return this;
  }

  async get<T = any>(route: string): Promise<T> {
    const r = await this.send('GET', route);
    if (r.http !== 200) throw new Error(`GET ${route}: ${r.http} ${JSON.stringify(r.body)}`);
    return r.body;
  }

  write(route: string, body: unknown, requestId = unique('R')): Promise<Reply> {
    return this.send('POST', route, body, { 'idempotency-key': requestId });
  }

  /** 200으로 커밋되어야 하는 쓰기 */
  async commit(route: string, body: unknown, requestId?: string): Promise<Reply['body']> {
    const r = await this.write(route, body, requestId);
    if (r.http !== 200) throw new Error(`POST ${route}: ${r.http} ${JSON.stringify(r.body)}`);
    return r.body;
  }

  async upload(content: string): Promise<Reply> {
    return this.send('POST', `/api/evidences?fileName=${encodeURIComponent('현장 사진.jpg')}`, Buffer.from(content));
  }

  async evidence(content = unique('photo')) {
    const r = await this.upload(content);
    if (r.http !== 201) throw new Error(`업로드 실패: ${r.http}`);
    return { evidenceId: unique('EV'), ...r.body };
  }
}

export const password = (user: string): string => {
  const lines = readFileSync(path.join(ROOT, 'network/demo-accounts.txt'), 'utf8').trim().split('\n');
  return lines.map((line) => line.split(' ')).find(([, u]) => u === user)![2];
};
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;

/** 실행할 때마다 다른 컨테이너 번호. 다른 시험의 진행 중인 화물과 겹치지 않게 한다. */
export function newContainer(): string {
  const body = `CSQU${String(randomInt(1e6)).padStart(6, '0')}`;
  return [...'0123456789'].map((digit) => body + digit).find(isValidContainerNo)!;
}

export const NORMAL_CHECK = { observedSealNo: 'SL2026BUS001', sealIntact: true, exteriorDamage: false, additionalDamage: false, doorLockOk: true };
export const H = (id: string, action = '') => `/api/handovers/${id}${action && `/${action}`}`;

/** 네 계정의 세션과, 여러 시험이 함께 쓰는 업무 절차 */
export async function signIn() {
  const [op, drv, drv2, mon] = await Promise.all([new Client('terminal', 'operator01'), new Client('carrier', 'driver01'),
    new Client('carrier', 'driver02'), new Client('monitor', 'auditor01')].map((c) => c.login()));

  /** 커밋은 자기 조직 Peer 기준이므로, 상대 Peer에도 반영되어 두 API의 답이 같아질 때까지 기다린다. */
  const agreed = (id: string): Promise<Handover> => until(`양측 반영 ${id}`, async () => {
    const [a, b] = await Promise.all([op.get<Handover>(H(id)), drv.get<Handover>(H(id))]);
    return isDeepStrictEqual(a, b) && a;
  });
  const registration = async (over: object = {}) => ({
    handoverId: unique('E2E'), containerNo: newContainer(), sealNo: 'SL2026BUS001', assignedCarrierMsp: 'CarrierOrgMSP', assignedDriverId: 'carrier_drv_01',
    terminalCheck: { exteriorDamage: false, doorLockOk: true, sealIntact: true, floorClean: true, notes: '이상 없음' },
    evidences: [await op.evidence()], ...over,
  });
  const registered = async (over: object = {}): Promise<Handover> => {
    const body = await registration(over);
    await op.commit('/api/handovers', body);
    return agreed(body.handoverId);
  };
  const checked = async (over: object = {}, check: object = NORMAL_CHECK): Promise<Handover> => {
    const { handoverId } = await registered(over);
    await drv.commit(H(handoverId, 'carrier-check'), { carrierCheck: check });
    return agreed(handoverId);
  };
  const approve = async (client: Client, h: Handover): Promise<Handover> => {
    await client.commit(H(h.handoverId, 'approve'), { expectedPayloadHash: h.currentPayloadHash });
    return agreed(h.handoverId);
  };
  const handedOver = async (over: object = {}, check?: object): Promise<Handover> => approve(drv, await approve(op, await checked(over, check)));
  /** 관제가 양측 Peer에서 각각 조회한 거래. 양쪽 모두 블록을 받을 때까지 기다린다. */
  const transaction = (txId: string) => until(`거래 ${txId}`, async () => {
    const tx = await mon.get(`/api/ledger/transactions/${txId}`);
    return tx.terminal.result === 'FOUND' && tx.carrier.result === 'FOUND' && tx;
  });
  const status = () => mon.get('/api/monitor/status');
  const matched = () => until('MATCHED', async () => { const s = await status(); return s.ledger.status === 'MATCHED' && s; }, 90);
  return { op, drv, drv2, mon, agreed, registration, registered, checked, approve, handedOver, transaction, status, matched };
}
export type Parties = Awaited<ReturnType<typeof signIn>>;
