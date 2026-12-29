// 원장 키와 읽기·쓰기. seq와 진행 중 여부는 항상 키를 직접 읽어 판단한다(리치 쿼리 사용 금지, 기획서 3.7).
import type { Context } from 'fabric-contract-api';
import type { Iterators } from 'fabric-shim-api';
import { canonicalize, type CorrectionRecord, type DisputeRecord, type HandoverAsset } from '../../shared/src';
import { reject } from './errors';
import { txTime } from './identity';

export const handoverKey = (handoverId: string): string => `handover:${handoverId}`;
const lockKey = (containerNo: string): string => `activeHandover:${containerNo}`;

export async function read<T>(ctx: Context, key: string): Promise<T | null> {
  const bytes = await ctx.stub.getState(key);
  return bytes?.length ? (JSON.parse(Buffer.from(bytes).toString('utf8')) as T) : null;
}

/**
 * 같은 상태도 Peer마다 JSON 키 순서가 다르게 읽힌다(캐시는 쓴 그대로, CouchDB는 정렬된 순서).
 * 읽은 순서대로 다시 쓰면 양측 보증이 어긋나므로, 쓰는 값과 쓰는 함수의 응답은 항상 정규화한다.
 */
async function write(ctx: Context, key: string, value: unknown): Promise<void> {
  await ctx.stub.putState(key, Buffer.from(canonicalize(value), 'utf8'));
}

export async function getHandover(ctx: Context, handoverId: string): Promise<HandoverAsset> {
  return (await read<HandoverAsset>(ctx, handoverKey(handoverId)))
    ?? reject('NOT_FOUND', `인계를 찾을 수 없습니다: ${handoverId}`);
}

export async function getCorrection(ctx: Context, correctionId: string): Promise<CorrectionRecord> {
  return (await read<CorrectionRecord>(ctx, `correction:${correctionId}`))
    ?? reject('NOT_FOUND', `정정을 찾을 수 없습니다: ${correctionId}`);
}

export async function putHandover(ctx: Context, handover: HandoverAsset): Promise<void> {
  handover.updatedTxProposalTime = txTime(ctx);
  await write(ctx, handoverKey(handover.handoverId), handover);
}
export const putDispute = (ctx: Context, d: DisputeRecord): Promise<void> => write(ctx, `dispute:${d.disputeId}`, d);
export const putCorrection = (ctx: Context, c: CorrectionRecord): Promise<void> => write(ctx, `correction:${c.correctionId}`, c);

/** 컨테이너 하나에 진행 중인 인계는 하나뿐이다. */
export async function acquireContainer(ctx: Context, containerNo: string, handoverId: string): Promise<void> {
  const lock = await read<{ handoverId: string | null }>(ctx, lockKey(containerNo));
  if (lock?.handoverId) reject('CONTAINER_ALREADY_ACTIVE', `${containerNo}는 ${lock.handoverId}에서 진행 중입니다.`);
  await write(ctx, lockKey(containerNo), { handoverId });
}

/**
 * 자기 잠금일 때만 null을 기록해 해제한다. 키를 삭제하면 버전이 "없음"으로 돌아가
 * 늦게 도착한 옛 등록 거래가 MVCC 검사를 통과할 수 있으므로 deleteState는 쓰지 않는다.
 */
export async function releaseContainer(ctx: Context, handover: HandoverAsset): Promise<void> {
  const key = lockKey(handover.containerNo);
  const lock = await read<{ handoverId: string | null }>(ctx, key);
  if (lock?.handoverId === handover.handoverId) await write(ctx, key, { handoverId: null });
}

export async function collect<T extends Iterators.KV | Iterators.KeyModification, R>(
  iterator: Iterators.CommonIterator<T>, map: (item: T) => R,
): Promise<R[]> {
  const items: R[] = [];
  try {
    for (let r = await iterator.next(); !r.done; r = await iterator.next()) items.push(map(r.value));
  } finally {
    await iterator.close();
  }
  return items;
}

export const parseValue = (item: { value: Uint8Array }): unknown => JSON.parse(Buffer.from(item.value).toString('utf8'));
