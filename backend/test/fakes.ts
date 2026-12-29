import type { Ledger, PreparedTransaction } from '../src/fabric';
import type { BlockInfo, ChainInfo, TransactionInfo } from '../src/qscc';

/** Gateway가 던지는 오류 모양 */
export const fabricError = (code: number, message: string, details: string[] = []) =>
  Object.assign(new Error(`${code} ${message}`), { code, details: details.map((d) => ({ address: 'peer0:7051', mspId: 'M', message: d })) });
export const business = (text: string) => fabricError(10, 'ABORTED: failed to endorse transaction', [`chaincode response 500, ${text}`]);
export const peerDown = () => fabricError(14, 'UNAVAILABLE: failed to connect to all addresses');
export const orderer5xx = () => fabricError(14, 'UNAVAILABLE: no orderers could successfully process transaction');
export const ordererLost = () => fabricError(14, 'UNAVAILABLE: no orderers could successfully process transaction', ['EOF']);

export class FakeLedger implements Ledger {
  readonly calls: { fn: string; args: string[] }[] = [];
  submits = 0;
  onEvaluate: (fn: string, args: string[]) => unknown = () => ({});
  onEndorse: () => Promise<string> = async () => '{"ok":true}';
  onSubmit: (txId: string) => Promise<void> = async () => undefined;
  onStatus: () => Promise<number> = async () => 0;
  onTransaction: (txId: string) => Promise<TransactionInfo | null> = async () => null;

  async evaluate(fn: string, args: string[]) { return JSON.stringify(await this.onEvaluate(fn, args)); }
  prepare(fn: string, args: string[]): PreparedTransaction {
    this.calls.push({ fn, args });
    const txId = String(this.calls.length).padStart(64, '0');
    return {
      txId,
      endorse: async () => ({
        result: await this.onEndorse(),
        submit: async () => {
          this.submits++;
          await this.onSubmit(txId);
          return { getStatus: async () => ({ code: await this.onStatus() }) };
        },
      }),
    };
  }
  transaction(txId: string) { return this.onTransaction(txId); }
  async blockOfTransaction(): Promise<BlockInfo> { return { number: 7n, headerHash: 'h', commitHash: 'c' }; }
  async chainInfo(): Promise<ChainInfo> { return { height: 8n }; }
  async block(number: bigint): Promise<BlockInfo> { return { number, headerHash: 'h', commitHash: 'c' }; }
}
