// HTTP 라우트. 요청·응답 형식은 backend/openapi.yaml에 정의한다.
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import {
  EVIDENCE_MAX_BYTES, EVIDENCE_MIME_TYPES, type DisputeRecord, type EvidenceMeta, type HandoverAsset,
} from '../../shared/src';
import { isBearer, type Auth, type Session } from './auth';
import { MSP_IDS, ORG_SLUGS, type Instance, type OrgSlug } from './config';
import { ApiError, describe, mapChaincodeError } from './errors';
import type { EvidenceStorage } from './evidence';
import type { Ledger } from './fabric';
import type { LedgerMonitor } from './monitor';
import type { Reconciler } from './reconciler';
import type { RequestStore } from './store';
import { requestSummary, toResponse, type TransactionService } from './transactions';

interface Common { auth: Auth; evidence: EvidenceStorage; log: (message: string) => void }
export interface OrgDeps extends Common {
  instance: OrgSlug;
  internalToken: string;
  ledger: (enrollmentId: string) => Ledger;
  store: RequestStore;
  reconciler: Reconciler;
  transactions: TransactionService;
}
export interface MonitorDeps extends Common {
  instance: 'monitor';
  ledgers: Record<OrgSlug, Ledger>;
  monitor: LedgerMonitor;
  orgApis: Record<OrgSlug, { url: string; token: string }>;
}

type Json = Record<string, unknown>;
type Read = (res: Response, fn: string, ...args: string[]) => Promise<string>;
const sessionOf = (res: Response): Session => res.locals.session;
const param = (req: Request, name: string): string => req.params[name] as string;

export function createApp(deps: OrgDeps | MonitorDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    next();
  });
  app.get('/healthz', (_req, res) => { res.json({ instance: deps.instance, status: 'OK' }); });
  if (deps.instance !== 'monitor') internalRoutes(app, deps);

  app.use(express.json({ limit: '256kb' }));
  authRoutes(app, deps.instance, deps.auth);
  app.use('/api', requireLogin(deps.auth));
  if (deps.instance === 'monitor') {
    app.use('/api', (req, _res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new ApiError(403, 'READ_ONLY_INSTANCE', '관제 API는 조회만 할 수 있습니다.');
      next();
    });
    ledgerRoutes(app, deps, monitorReader(deps));
    monitorRoutes(app, deps);
  } else {
    ledgerRoutes(app, deps, async (res, fn, ...args) => evaluate(deps.ledger(sessionOf(res).enrollmentId), fn, args));
    writeRoutes(app, deps);
  }

  app.use(() => { throw new ApiError(404, 'ROUTE_NOT_FOUND', '존재하지 않는 경로입니다.'); });
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const e = toApiError(error);
    if (e.code === 'INTERNAL_ERROR') deps.log(`${req.method} ${req.path}: ${describe(error)}`);
    res.status(e.httpStatus).json({ error: { code: e.code, message: e.message } });
  });
  return app;
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const { type, status } = error as { type?: string; status?: number };
  if (type === 'entity.too.large') return new ApiError(413, 'PAYLOAD_TOO_LARGE', '요청이 허용 크기를 넘었습니다.');
  if (status && status >= 400 && status < 500) return new ApiError(400, 'INVALID_INPUT', '요청 형식이 올바르지 않습니다.');
  return new ApiError(500, 'INTERNAL_ERROR', '서버 내부 오류가 발생했습니다.');
}

async function evaluate(ledger: Ledger, fn: string, args: string[]): Promise<string> {
  try {
    return await ledger.evaluate(fn, args);
  } catch (error) {
    throw mapChaincodeError(error);
  }
}

/** 관제는 한쪽 Peer가 멈춰도 다른 쪽으로 읽는다. 어느 Peer의 응답인지는 헤더로 밝힌다. */
function monitorReader({ ledgers, log }: MonitorDeps): Read {
  return async (res, fn, ...args) => {
    let failure: unknown;
    for (const org of ORG_SLUGS) {
      try {
        const result = await evaluate(ledgers[org], fn, args);
        res.set('X-Ledger-Peer', `peer0.${org}`);
        return result;
      } catch (error) {
        if ((error as ApiError).httpStatus !== 503) throw error; // 업무 오류는 어느 Peer에 물어도 같다.
        log(`peer0.${org} 조회 실패: ${fn}`);
        failure = error;
      }
    }
    throw failure;
  };
}

function requireLogin(auth: Auth): RequestHandler {
  return (req, res, next) => {
    const found = auth.find(req.headers.cookie);
    if (!found) throw new ApiError(401, 'UNAUTHENTICATED', '로그인이 필요합니다.');
    res.locals.session = found.session;
    res.locals.token = found.token;
    next();
  };
}

/** 허용한 필드만 있는 JSON 객체. role이나 enrollmentId를 끼워 넣어도 거부된다. */
function fields(req: Request, allowed: string[]): Json {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'INVALID_INPUT', 'application/json 형식의 객체가 필요합니다.');
  }
  const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new ApiError(400, 'INVALID_INPUT', `알 수 없는 필드: ${unknown.join(', ')}`);
  return body as Json;
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new ApiError(400, 'INVALID_INPUT', `${name}: 문자열이 필요합니다.`);
  return value;
}

function authRoutes(app: express.Express, instance: Instance, auth: Auth): void {
  const profile = (s: Session) => ({ instance, userId: s.userId, enrollmentId: s.enrollmentId });
  const cookie = { httpOnly: true, sameSite: 'strict', path: '/' } as const;

  app.post('/api/auth/login', async (req, res) => {
    const body = fields(req, ['userId', 'password']);
    const result = await auth.login(string(body.userId, 'userId'), string(body.password, 'password'));
    if (!result) throw new ApiError(401, 'LOGIN_FAILED', '계정 또는 비밀번호가 올바르지 않습니다.');
    // 계정을 바꾸면 이 브라우저가 쓰던 이전 세션은 끝낸다.
    const previous = auth.find(req.headers.cookie);
    if (previous) auth.logout(previous.token);
    res.cookie(auth.cookieName, result.token, cookie).json(profile(result.session));
  });
  // 관제의 읽기 전용 제한보다 먼저 등록해 로그아웃은 할 수 있게 한다.
  app.post('/api/auth/logout', requireLogin(auth), (_req, res) => {
    auth.logout(res.locals.token);
    res.clearCookie(auth.cookieName, cookie).status(204).end();
  });
  app.get('/api/auth/me', requireLogin(auth), (_req, res) => { res.json(profile(sessionOf(res))); });
}

function ledgerRoutes(app: express.Express, { instance, evidence }: OrgDeps | MonitorDeps, read: Read): void {
  // 운송사 포털의 목록은 로그인한 기사에게 배정된 건만 보여준다. 원장 자체는 조직이 공유하므로 단건 조회는 막지 않는다.
  const visible = (res: Response, items: HandoverAsset[]) =>
    instance === 'carrier' ? items.filter((h) => h.assignedDriverId === sessionOf(res).enrollmentId) : items;
  const query = (req: Request, name: string) => string(req.query[name] ?? '', name);

  app.get('/api/handovers', async (req, res) => {
    const containerNo = query(req, 'containerNo');
    if (containerNo) {
      if (query(req, 'status') || query(req, 'bookmark')) {
        throw new ApiError(400, 'INVALID_INPUT', 'containerNo는 status, bookmark와 함께 쓸 수 없습니다.');
      }
      res.json({ items: visible(res, JSON.parse(await read(res, 'FindByContainer', containerNo))), nextBookmark: null });
      return;
    }
    const pageSize = query(req, 'pageSize') || '50';
    const page = JSON.parse(await read(res, 'ListHandovers', query(req, 'status'), pageSize, query(req, 'bookmark')));
    res.json({ items: visible(res, page.items), nextBookmark: page.items.length < Number(pageSize) ? null : page.bookmark });
  });
  for (const [suffix, fn] of [['', 'GetHandover'], ['/history', 'GetHistory'],
    ['/disputes', 'GetDisputesByHandover'], ['/corrections', 'GetCorrectionsByHandover']]) {
    app.get(`/api/handovers/:handoverId${suffix}`, async (req, res) => {
      res.type('json').send(await read(res, fn, param(req, 'handoverId')));
    });
  }
  /** 인계와 이의 제기에 등록된 증빙 전부 */
  const evidencesOf = async (res: Response, id: string) => {
    const handover: HandoverAsset = JSON.parse(await read(res, 'GetHandover', id));
    const disputes: DisputeRecord[] = JSON.parse(await read(res, 'GetDisputesByHandover', id));
    return [
      ...handover.evidences.map((e) => ({ e, disputeId: null as string | null })),
      ...disputes.flatMap((d) => d.evidences.map((e) => ({ e, disputeId: d.disputeId }))),
    ];
  };
  app.get('/api/handovers/:handoverId/evidences/verification', async (req, res) => {
    const id = param(req, 'handoverId');
    const items = [];
    for (const { e, disputeId } of await evidencesOf(res, id)) {
      items.push({
        evidenceId: e.evidenceId, stage: e.stage, disputeId, sha256Hash: e.sha256Hash,
        result: await evidence.verify(e.contentAddressedKey, e.sha256Hash),
      });
    }
    res.json({ handoverId: id, items });
  });
  app.get('/api/handovers/:handoverId/evidences/:sha256Hash', async (req, res) => {
    const found = (await evidencesOf(res, param(req, 'handoverId'))).find(({ e }) => e.sha256Hash === req.params.sha256Hash)?.e;
    if (!found) throw new ApiError(404, 'NOT_FOUND', '이 인계에 등록된 증빙이 아닙니다.');
    const content = await evidence.read(found.contentAddressedKey, found.sha256Hash);
    // 올린 쪽이 정한 형식을 그대로 믿지 않는다. 허용한 형식이 아니면 화면에서 열리지 않게 한다.
    const known = EVIDENCE_MIME_TYPES.includes(found.mimeType);
    res.set({
      'Content-Type': known ? found.mimeType : 'application/octet-stream',
      'Content-Disposition': `${known ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(found.fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
    }).send(content);
  });
}

function writeRoutes(app: express.Express, deps: OrgDeps): void {
  const { instance, evidence, store, reconciler, transactions } = deps;
  const orgMsp = MSP_IDS[instance];

  app.post('/api/evidences', express.raw({ type: () => true, limit: EVIDENCE_MAX_BYTES }), async (req, res) => {
    const mimeType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!EVIDENCE_MIME_TYPES.includes(mimeType)) {
      throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', `${EVIDENCE_MIME_TYPES.join(', ')}만 올릴 수 있습니다.`);
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new ApiError(400, 'INVALID_INPUT', '파일 내용이 없습니다.');
    // 경로와 제어 문자를 지우고 파일 이름만 남긴다.
    const fileName = string(req.query.fileName, 'fileName').split(/[/\\]/).at(-1)!.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!fileName || fileName === '.' || fileName === '..' || fileName.length > 255) {
      throw new ApiError(400, 'INVALID_INPUT', 'fileName: 1~255자의 파일 이름이 필요합니다.');
    }
    res.status(201).json({ fileName, mimeType, ...(await evidence.save(orgMsp, req.body)) });
  });

  /** 본문을 체인코드 인자로 바꿔 실행한다. 업무 규칙과 권한은 체인코드가 판단한다. */
  const write = (path: string, allowed: string[], call: (req: Request, body: Json) => { fn: string; args: string[] }) => {
    app.post(path, async (req, res) => {
      const requestId = req.headers['idempotency-key'];
      if (typeof requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(requestId)) {
        throw new ApiError(400, 'INVALID_INPUT', 'Idempotency-Key 헤더에 영문·숫자·._- 1~128자의 요청 번호가 필요합니다.');
      }
      const body = fields(req, allowed);
      const { fn, args } = call(req, body);
      const row = await transactions.execute({
        owner: sessionOf(res).enrollmentId, requestId, method: req.method, path: req.path, body, fn, args,
        precheck: async () => {
          for (const e of Array.isArray(body.evidences) ? body.evidences as Partial<EvidenceMeta>[] : []) {
            await evidence.requireStored(orgMsp, e);
          }
        },
      });
      const { httpStatus, body: response } = toResponse(row);
      res.status(httpStatus).json(response);
    });
  };
  const handover = (fn: string) => (req: Request, body: Json) => ({ fn, args: [param(req, 'handoverId'), JSON.stringify(body)] });

  write('/api/handovers', ['handoverId', 'containerNo', 'sealNo', 'assignedCarrierMsp', 'assignedDriverId',
    'terminalCheck', 'evidences', 'supersedesHandoverId'], (_req, { handoverId, ...input }) => ({
    fn: 'RegisterHandover', args: [string(handoverId, 'handoverId'), JSON.stringify(input)],
  }));
  write('/api/handovers/:handoverId/carrier-check', ['carrierCheck', 'evidences'], handover('RecordCarrierCheck'));
  write('/api/handovers/:handoverId/approve', ['expectedPayloadHash'], (req, body) => ({
    fn: instance === 'terminal' ? 'ApproveByTerminal' : 'ApproveByCarrier',
    args: [param(req, 'handoverId'), string(body.expectedPayloadHash, 'expectedPayloadHash')],
  }));
  write('/api/handovers/:handoverId/cancel', ['reason'], (req, body) => ({
    fn: 'CancelHandover', args: [param(req, 'handoverId'), string(body.reason, 'reason')],
  }));
  write('/api/handovers/:handoverId/disputes', ['reason', 'evidences', 'observedCheck'], handover('RaiseDispute'));
  write('/api/handovers/:handoverId/corrections', ['resolutionType', 'reason', 'proposedChanges', 'evidenceHash'], handover('ProposeCorrection'));
  for (const [action, fn] of [['approve', 'ApproveCorrection'], ['reject', 'RejectCorrection'], ['withdraw', 'WithdrawCorrection']]) {
    write(`/api/corrections/:correctionId/${action}`, ['reason'], (req, body) => ({
      fn, args: [param(req, 'correctionId'), string(action === 'approve' ? body.reason ?? '' : body.reason, 'reason')],
    }));
  }

  // 요청 추적: 본인 요청만 보인다. 남의 요청은 없는 것과 똑같이 응답한다.
  const own = (req: Request, res: Response) => {
    const row = store.get(sessionOf(res).enrollmentId, param(req, 'requestId'));
    if (!row) throw new ApiError(404, 'NOT_FOUND', '요청을 찾을 수 없습니다.');
    return row;
  };
  app.get('/api/requests', (_req, res) => {
    res.json({ items: store.list(sessionOf(res).enrollmentId).map((row) => toResponse(row).body) });
  });
  app.get('/api/requests/:requestId', (req, res) => { res.json(toResponse(own(req, res)).body); });
  app.post('/api/requests/:requestId/reconcile', async (req, res) => {
    const { row, lookup } = await reconciler.checkNow(own(req, res));
    res.json({ ...toResponse(row).body, lookup });
  });
}

/** 관제가 요청 상태를 모으는 내부 경로 (기획서 3.1). 거래 내용은 내보내지 않는다. */
function internalRoutes(app: express.Express, { instance, internalToken, store }: OrgDeps): void {
  const summary = (row: Parameters<typeof requestSummary>[0]) => ({ orgMsp: MSP_IDS[instance], ...requestSummary(row) });
  app.use('/internal', (req, _res, next) => {
    if (!isBearer(req.headers.authorization, internalToken)) throw new ApiError(401, 'UNAUTHENTICATED', '내부 서비스 토큰이 필요합니다.');
    next();
  });
  app.get('/internal/requests', (_req, res) => { res.json({ items: store.list().map(summary) }); });
  app.get('/internal/requests/:orgRequestKey', (req, res) => {
    const parts = param(req, 'orgRequestKey').split(':'); // 두 값 모두 ':'를 쓸 수 없다.
    const row = parts.length === 2 ? store.get(parts[0], parts[1]) : null;
    if (!row) throw new ApiError(404, 'NOT_FOUND', '요청을 찾을 수 없습니다.');
    res.json(summary(row));
  });
}

function monitorRoutes(app: express.Express, { ledgers, monitor, orgApis, log }: MonitorDeps): void {
  app.get('/api/monitor/status', async (_req, res) => { res.json(await monitor.check()); });

  const askOrg = async (org: OrgSlug, path: string) => {
    const { url, token } = orgApis[org];
    return fetch(`${url}/internal/requests${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3_000) });
  };
  // 한쪽 API가 멈춰도 다른 쪽 결과는 보여준다.
  app.get('/api/monitor/requests', async (_req, res) => {
    const [terminal, carrier] = await Promise.all(ORG_SLUGS.map(async (org) => {
      try {
        const response = await askOrg(org, '');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { available: true, items: (await response.json() as { items: unknown[] }).items };
      } catch (error) {
        log(`api-${org} 요청 집계 실패: ${describe(error)}`);
        return { available: false, items: [] };
      }
    }));
    res.json({ terminal, carrier });
  });
  app.get('/api/monitor/requests/:org/:orgRequestKey', async (req, res) => {
    const org = ORG_SLUGS.find((o) => o === req.params.org);
    if (!org) throw new ApiError(404, 'NOT_FOUND', '조직은 terminal 또는 carrier입니다.');
    let response;
    try {
      response = await askOrg(org, `/${encodeURIComponent(param(req, 'orgRequestKey'))}`);
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      log(`api-${org} 요청 조회 실패: ${describe(error)}`);
      throw new ApiError(503, 'ORG_API_UNAVAILABLE', `api-${org}에 연결할 수 없습니다.`);
    }
    if (response.status === 404) throw new ApiError(404, 'NOT_FOUND', '요청을 찾을 수 없습니다.');
    res.json(await response.json());
  });

  // 원장 조회만 하고 조직 API의 요청 상태는 바꾸지 않는다.
  app.get('/api/ledger/transactions/:txId', async (req, res) => {
    const txId = param(req, 'txId');
    if (!/^[0-9a-f]{64}$/.test(txId)) throw new ApiError(400, 'INVALID_INPUT', 'txId: 소문자 64자리 16진수여야 합니다.');
    const [terminal, carrier] = await Promise.all(ORG_SLUGS.map(async (org) => {
      try {
        const tx = await ledgers[org].transaction(txId);
        if (!tx) return { result: 'NOT_FOUND' };
        const block = await ledgers[org].blockOfTransaction(txId);
        return { result: 'FOUND', ...tx, blockNumber: Number(block.number), headerHash: block.headerHash, commitHash: block.commitHash };
      } catch (error) {
        log(`peer0.${org} 거래 조회 실패: ${describe(error)}`);
        return { result: 'PEER_UNAVAILABLE' };
      }
    }));
    res.json({ txId, terminal, carrier });
  });
}
