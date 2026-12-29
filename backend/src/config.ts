// 인스턴스 설정. 같은 코드를 INSTANCE 값에 따라 조직 API 2기와 관제 API 1기로 실행한다(기획서 3.1).
import { CARRIER_MSP, TERMINAL_MSP } from '../../shared/src';

export type OrgSlug = 'terminal' | 'carrier';
export type Instance = OrgSlug | 'monitor';
export const ORG_SLUGS: readonly OrgSlug[] = ['terminal', 'carrier'];
export const MSP_IDS: Record<OrgSlug, string> = { terminal: TERMINAL_MSP, carrier: CARRIER_MSP };

/** 로그인 계정과 Fabric 계정의 고정 매핑(기획서 3.4 B). 클라이언트가 보낸 값으로는 바꿀 수 없다. */
export const FABRIC_ACCOUNTS: Record<Instance, Readonly<Record<string, string>>> = {
  terminal: { operator01: 'term_op_01' },
  carrier: { driver01: 'carrier_drv_01', driver02: 'carrier_drv_02' },
  monitor: { auditor01: 'auditor_01' },
};

export interface Config {
  instance: Instance;
  port: number;
  channel: string;
  chaincode: string;
  peers: Record<OrgSlug, string>;
  keysDir: string;
  tlsDir: string;
  evidenceDir: string;
  dbPath: string;
  /** 로그인 계정별 비밀번호 해시(salt:hash) */
  passwordHashes: Record<string, string>;
  /** 조직 API는 자기 토큰만, 관제 API는 두 조직의 토큰을 가진다. */
  internalTokens: Partial<Record<OrgSlug, string>>;
  orgApis: Record<OrgSlug, string>;
  reconcileTimeoutSec: number;
  syncStallSec: number;
  timeoutsMs: { evaluate: number; endorse: number; submit: number; commitStatus: number };
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const required = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`환경변수 ${name}이 없습니다.`);
    return value;
  };
  const positive = (name: string, fallback: number): number => {
    const value = Number(env[name] || fallback);
    if (!Number.isInteger(value) || value < 1) throw new Error(`환경변수 ${name}은 1 이상의 정수여야 합니다.`);
    return value;
  };
  const instance = required('INSTANCE') as Instance;
  if (!Object.hasOwn(FABRIC_ACCOUNTS, instance)) throw new Error('INSTANCE는 terminal, carrier, monitor 중 하나여야 합니다.');

  const passwordHashes: Record<string, string> = {};
  for (const userId of Object.keys(FABRIC_ACCOUNTS[instance])) {
    const hash = required(`PASSWORD_HASH_${userId.toUpperCase()}`);
    if (!/^[0-9a-f]{32}:[0-9a-f]{64}$/.test(hash)) throw new Error(`${userId}의 비밀번호 해시 형식이 잘못되었습니다.`);
    passwordHashes[userId] = hash;
  }
  const internalTokens: Config['internalTokens'] = {};
  for (const org of instance === 'monitor' ? ORG_SLUGS : [instance]) {
    internalTokens[org] = required(`INTERNAL_TOKEN_${org.toUpperCase()}`);
  }
  return {
    instance,
    port: positive('PORT', 4000),
    channel: env.CHANNEL || 'porttrust-channel',
    chaincode: env.CHAINCODE || 'porttrust',
    peers: { terminal: env.TERMINAL_PEER || 'peer0.terminal:7051', carrier: env.CARRIER_PEER || 'peer0.carrier:9051' },
    keysDir: env.KEYS_DIR || '/keys',
    tlsDir: env.TLS_DIR || '/tls',
    evidenceDir: env.EVIDENCE_DIR || '/evidence',
    dbPath: env.DB_PATH || `/data/${instance}-tx.db`,
    passwordHashes,
    internalTokens,
    orgApis: { terminal: env.TERMINAL_API || 'http://api-terminal:4001', carrier: env.CARRIER_API || 'http://api-carrier:4002' },
    reconcileTimeoutSec: positive('TX_RECONCILE_TIMEOUT_SEC', 180),
    syncStallSec: positive('SYNC_STALL_THRESHOLD_SEC', 30),
    timeoutsMs: {
      evaluate: positive('EVALUATE_TIMEOUT_MS', 5_000),
      endorse: positive('ENDORSE_TIMEOUT_MS', 30_000),
      submit: positive('SUBMIT_TIMEOUT_MS', 10_000),
      commitStatus: positive('COMMIT_STATUS_TIMEOUT_MS', 30_000),
    },
  };
}
