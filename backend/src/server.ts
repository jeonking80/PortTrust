import { createApp } from './app';
import { Auth } from './auth';
import { FABRIC_ACCOUNTS, loadConfig } from './config';
import { EvidenceStorage } from './evidence';
import { FabricConnection } from './fabric';
import { LedgerMonitor } from './monitor';
import { Reconciler } from './reconciler';
import { RequestStore } from './store';
import { TransactionService } from './transactions';

const MONITOR_INTERVAL_MS = 5_000;
const log = (message: string): void => console.log(`${new Date().toISOString()} ${message}`);

const config = loadConfig(process.env);
const { instance } = config;
const fabric = new FabricConnection(config);
const common = { auth: new Auth(instance, config.passwordHashes), evidence: new EvidenceStorage(config.evidenceDir), log };

let app;
let stop: () => void;
if (instance === 'monitor') {
  const { auditor01 } = FABRIC_ACCOUNTS.monitor;
  const ledgers = { terminal: fabric.open('terminal', auditor01), carrier: fabric.open('carrier', auditor01) };
  const monitor = new LedgerMonitor(ledgers, config.syncStallSec, log);
  const orgApi = (org: 'terminal' | 'carrier') => ({ url: config.orgApis[org], token: config.internalTokens[org]! });
  app = createApp({ ...common, instance, ledgers, monitor, orgApis: { terminal: orgApi('terminal'), carrier: orgApi('carrier') } });
  monitor.start(MONITOR_INTERVAL_MS);
  stop = () => monitor.stop();
} else {
  const ledger = (enrollmentId: string) => fabric.open(instance, enrollmentId);
  Object.values(FABRIC_ACCOUNTS[instance]).forEach(ledger);
  const store = new RequestStore(config.dbPath);
  const reconciler = new Reconciler(store, (owner, txId) => ledger(owner).transaction(txId), config.reconcileTimeoutSec, log);
  app = createApp({
    ...common, instance, ledger, store, reconciler,
    internalToken: config.internalTokens[instance]!,
    transactions: new TransactionService(store, reconciler, ledger, log),
  });
  reconciler.recover();
  stop = () => { reconciler.stop(); store.close(); };
}

const server = app.listen(config.port, (error) => {
  if (error) throw error;
  log(`api-${instance} 시작: 포트 ${config.port}`);
});

// 처리 중인 요청을 기다렸다가 끝낸다. 시간 안에 끝나지 않은 거래는 다음 기동 때 리콘실러가 이어서 확인한다.
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    server.close(() => { stop(); fabric.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 8_000).unref();
  });
}
