// Fabric 원장 흉내. 실제와 같이 같은 거래 안의 쓰기는 읽히지 않고, 실패한 거래의 쓰기는 버린다.
// 인자 개수도 실제 런타임처럼 정확히 맞아야 한다.
import type { Context } from 'fabric-contract-api';
import { HandoverContract } from '../src/contract';

export interface User { msp: string; id: string; role: string | null }
export const terminal: User = { msp: 'TerminalOrgMSP', id: 'term_op_01', role: 'terminal_operator' };
export const driver: User = { msp: 'CarrierOrgMSP', id: 'carrier_drv_01', role: 'carrier_driver' };
export const otherDriver: User = { msp: 'CarrierOrgMSP', id: 'carrier_drv_02', role: 'carrier_driver' };
export const terminalAuditor: User = { msp: 'TerminalOrgMSP', id: 'auditor_01', role: 'auditor' };
export const carrierAuditor: User = { msp: 'CarrierOrgMSP', id: 'auditor_01', role: 'auditor' };

type Doc = Record<string, unknown>;
type Fn = Exclude<keyof HandoverContract, keyof import('fabric-contract-api').Contract>;

const iterate = (items: unknown[]) => {
  let i = 0;
  return {
    next: async () => (i < items.length ? { done: false, value: items[i++] } : { done: true, value: undefined }),
    close: async () => undefined,
  };
};

const reversed = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reversed);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reversed(v)]));
};

export class FakeLedger {
  readonly state = new Map<string, string>();
  readonly history: { key: string; txId: string; value: string }[] = [];
  readonly queries: { sort: Doc[]; use_index: string[]; selector: Doc }[] = [];
  private readonly contract = new HandoverContract();
  private txCount = 0;

  /**
   * 두 Peer가 같은 값을 다른 키 순서로 읽어도(캐시와 CouchDB) 쓰기와 응답이 바이트까지 같아야 양측 보증이 성립한다.
   * 그래서 쓰는 거래는 키 순서를 뒤집은 상태로 한 번 더 실행해 비교한다.
   */
  async invoke(user: User, fn: Fn, ...args: string[]): Promise<any> {
    const n = ++this.txCount;
    const queriesBefore = this.queries.length;
    const { result, writes } = await this.endorse(n, (value) => value, user, fn, args);
    if (writes.size) {
      // 리치 쿼리는 동시에 추가된 기록을 놓치므로 쓰는 거래의 판단에 쓰면 안 된다(기획서 3.7).
      expect(this.queries.length).toBe(queriesBefore);
      const other = await this.endorse(n, (value) => JSON.stringify(reversed(JSON.parse(value))), user, fn, args);
      expect({ result: other.result, writes: [...other.writes] }).toEqual({ result, writes: [...writes] });
    }
    for (const [key, value] of writes) {
      this.state.set(key, value);
      this.history.push({ key, txId: `tx-${n}`, value });
    }
    return JSON.parse(result);
  }

  private async endorse(n: number, stored: (value: string) => string, user: User, fn: Fn, args: string[]) {
    const writes = new Map<string, string>();
    const stub = {
      getTxID: () => `tx-${n}`,
      getDateTimestamp: () => new Date(Date.UTC(2026, 11, 28, 1, 0, n)),
      getState: async (key: string) => Buffer.from(this.state.has(key) ? stored(this.state.get(key)!) : ''),
      putState: async (key: string, value: Uint8Array) => { writes.set(key, Buffer.from(value).toString()); },
      deleteState: async () => { throw new Error('deleteState는 금지되어 있습니다.'); },
      getHistoryForKey: async (key: string) =>
        iterate(this.history.filter((h) => h.key === key).reverse().map((h) => ({ txId: h.txId, value: Buffer.from(h.value) }))),
      getQueryResult: async (query: string) => iterate(this.find(query)),
      getQueryResultWithPagination: async (query: string, size: number, bookmark: string) => {
        const start = Number(bookmark || 0);
        const page = this.find(query).slice(start, start + size);
        return { iterator: iterate(page), metadata: { fetchedRecordsCount: page.length, bookmark: String(start + page.length) } };
      },
    };
    const attrs: Record<string, string | null> = { role: user.role, 'hf.EnrollmentID': user.id };
    const clientIdentity = {
      getMSPID: () => user.msp,
      getAttributeValue: (name: string) => attrs[name] ?? null,
      getID: () => `x509::/CN=${user.id}::/CN=ca`,
    };
    const method = this.contract[fn] as (ctx: Context, ...a: string[]) => Promise<string>;
    if (args.length !== method.length - 1) throw new Error(`Expected ${method.length - 1} parameters, but ${args.length} have been supplied`);
    return { result: await method.call(this.contract, { stub, clientIdentity } as unknown as Context, ...args), writes };
  }

  get(key: string): any {
    const value = this.state.get(key);
    return value === undefined ? undefined : JSON.parse(value);
  }

  private find(query: string): { value: Buffer }[] {
    const q = JSON.parse(query);
    this.queries.push(q);
    const docs = [...this.state.values()].map((v) => JSON.parse(v) as Doc)
      .filter((d) => Object.entries(q.selector).every(([k, want]) => (typeof want === 'object' ? d[k] != null : d[k] === want)));
    const [field, order] = Object.entries(q.sort.at(-1) as Record<string, string>)[0];
    docs.sort((a, b) => ((a[field] as string) < (b[field] as string) ? -1 : 1) * (order === 'desc' ? -1 : 1));
    return docs.map((d) => ({ value: Buffer.from(JSON.stringify(d)) }));
  }
}
