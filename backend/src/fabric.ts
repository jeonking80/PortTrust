// Fabric 연결. Peer마다 gRPC 연결 하나를 두고, 계정마다 Gateway를 만든다.
import { createPrivateKey } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers, type Contract, type Gateway } from '@hyperledger/fabric-gateway';
import { MSP_IDS, type Config, type OrgSlug } from './config';
import { isTransactionNotFound } from './errors';
import { decodeBlock, decodeChainInfo, decodeTransaction, type BlockInfo, type ChainInfo, type TransactionInfo } from './qscc';

export interface PreparedTransaction {
  txId: string;
  endorse(): Promise<EndorsedTransaction>;
}
export interface EndorsedTransaction {
  /** 보증 시점의 체인코드 응답. 커밋되기 전에는 확정된 결과가 아니다. */
  result: string;
  submit(): Promise<{ getStatus(): Promise<{ code: number }> }>;
}

/** 한 계정으로 본 원장. 조회는 항상 자기 조직 Peer에만 묻는다. */
export interface Ledger {
  evaluate(fn: string, args: string[]): Promise<string>;
  prepare(fn: string, args: string[]): PreparedTransaction;
  /** 거래가 없으면 null, 확인할 수 없으면 예외 */
  transaction(txId: string): Promise<TransactionInfo | null>;
  blockOfTransaction(txId: string): Promise<BlockInfo>;
  chainInfo(): Promise<ChainInfo>;
  block(blockNumber: bigint): Promise<BlockInfo>;
}

export class FabricConnection {
  private readonly clients = new Map<OrgSlug, grpc.Client>();
  private readonly gateways: Gateway[] = [];
  private readonly ledgers = new Map<string, Ledger>();

  constructor(private readonly config: Config) {}

  /** 인증서와 키는 기동할 때 모두 읽어 잘못된 마운트를 바로 드러낸다. */
  open(org: OrgSlug, enrollmentId: string): Ledger {
    const key = `${org}/${enrollmentId}`;
    let ledger = this.ledgers.get(key);
    if (!ledger) this.ledgers.set(key, ledger = this.createLedger(org, enrollmentId));
    return ledger;
  }

  close(): void {
    this.gateways.forEach((g) => g.close());
    this.clients.forEach((c) => c.close());
  }

  private client(org: OrgSlug): grpc.Client {
    let client = this.clients.get(org);
    if (!client) {
      const tlsCa = readFileSync(path.join(this.config.tlsDir, `${org}.crt`));
      client = new grpc.Client(this.config.peers[org], grpc.credentials.createSsl(tlsCa), {
        'grpc.ssl_target_name_override': `peer0.${org}`,
        // Peer가 다시 켜졌을 때 빨리 알아차리도록 기본값(최대 2분, 30초)보다 짧게 둔다.
        'grpc.initial_reconnect_backoff_ms': 1_000,
        'grpc.max_reconnect_backoff_ms': 5_000,
        'grpc.dns_min_time_between_resolutions_ms': 5_000,
        'grpc.keepalive_time_ms': 120_000,
      });
      this.clients.set(org, client);
    }
    return client;
  }

  private createLedger(org: OrgSlug, enrollmentId: string): Ledger {
    const { channel, chaincode, keysDir, timeoutsMs } = this.config;
    const msp = path.join(keysDir, org, enrollmentId);
    const only = (dir: string) => readFileSync(path.join(msp, dir, readdirSync(path.join(msp, dir))[0]));
    const deadline = (ms: number) => () => ({ deadline: Date.now() + ms });
    const mspId = MSP_IDS[org];
    const gateway = connect({
      client: this.client(org),
      identity: { mspId, credentials: only('signcerts') },
      signer: signers.newPrivateKeySigner(createPrivateKey(only('keystore'))),
      hash: hash.sha256,
      evaluateOptions: deadline(timeoutsMs.evaluate),
      endorseOptions: deadline(timeoutsMs.endorse),
      submitOptions: deadline(timeoutsMs.submit),
      commitStatusOptions: deadline(timeoutsMs.commitStatus),
    });
    this.gateways.push(gateway);
    const network = gateway.getNetwork(channel);
    const business = network.getContract(chaincode);
    const qscc = network.getContract('qscc');
    // 조직을 지정하지 않으면 장애 때 다른 조직 Peer가 대신 답해 양측 비교가 무의미해진다(기획서 3.7.1).
    const evaluate = (contract: Contract, fn: string, args: string[]) =>
      contract.evaluate(fn, { arguments: args, endorsingOrganizations: [mspId] });

    return {
      evaluate: async (fn, args) => Buffer.from(await evaluate(business, fn, args)).toString('utf8'),
      prepare: (fn, args) => {
        const proposal = business.newProposal(fn, { arguments: args });
        return {
          txId: proposal.getTransactionId(),
          endorse: async () => {
            const endorsed = await proposal.endorse();
            return { result: Buffer.from(endorsed.getResult()).toString('utf8'), submit: () => endorsed.submit() };
          },
        };
      },
      transaction: async (txId) => {
        try {
          return decodeTransaction(await evaluate(qscc, 'GetTransactionByID', [channel, txId]));
        } catch (error) {
          if (isTransactionNotFound(error, txId)) return null;
          throw error;
        }
      },
      blockOfTransaction: async (txId) => decodeBlock(await evaluate(qscc, 'GetBlockByTxID', [channel, txId])),
      chainInfo: async () => decodeChainInfo(await evaluate(qscc, 'GetChainInfo', [channel])),
      block: async (n) => decodeBlock(await evaluate(qscc, 'GetBlockByNumber', [channel, String(n)])),
    };
  }
}
