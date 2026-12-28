import golden from '../test-vectors/payload-hash.json';
import {
  canonicalize, contentAddressedKey, isValidContainerNo, isValidSealNo, normalizeSealNo, payloadHash, toApprovalSnapshot,
  type HandoverAsset,
} from '../src';

const vectors = golden.vectors as unknown as { name: string; handover: HandoverAsset; canonical: string; payloadHash: string }[];

describe('payloadHash', () => {
  test.each(vectors)('골든 벡터: $name', (v) => {
    expect(canonicalize(toApprovalSnapshot(v.handover))).toBe(v.canonical);
    expect(payloadHash(v.handover)).toBe(v.payloadHash);
  });

  const h = vectors[1].handover;
  test('키 순서와 증빙 순서가 달라도 해시가 같다', () => {
    const reversed = Object.fromEntries(Object.entries(h).reverse()) as unknown as HandoverAsset;
    reversed.terminalCheck = Object.fromEntries(Object.entries(h.terminalCheck).reverse()) as never;
    reversed.evidences = [...h.evidences].reverse();
    expect(payloadHash(reversed)).toBe(vectors[1].payloadHash);
  });
  test('상태·승인·증빙 시각은 해시에 포함하지 않는다', () => {
    const changed = { ...h, status: 'DISPUTED', evidences: h.evidences.map((e) => ({ ...e, txProposalTime: 'x' })) } as HandoverAsset;
    expect(payloadHash(changed)).toBe(vectors[1].payloadHash);
  });
  test('reportedAt이 없으면 null과 같다', () => {
    const { reportedAt: _omitted, ...terminalCheck } = vectors[0].handover.terminalCheck;
    expect(payloadHash({ ...vectors[0].handover, terminalCheck } as HandoverAsset)).toBe(vectors[0].payloadHash);
  });
  test.each<[string, (x: HandoverAsset) => void]>([
    ['봉인번호', (x) => { x.sealNo = 'SL2026BUS002'; }],
    ['배정 기사', (x) => { x.assignedDriverId = 'carrier_drv_02'; }],
    ['터미널 확인', (x) => { x.terminalCheck.floorClean = false; }],
    ['운송사 봉인 상태', (x) => { x.carrierCheck!.sealIntact = false; }],
    ['증빙 해시', (x) => { x.evidences[0].sha256Hash = '0'.repeat(64); }],
  ])('%s가 바뀌면 해시가 바뀐다', (_name, change) => {
    const copy = structuredClone(h);
    change(copy);
    expect(payloadHash(copy)).not.toBe(vectors[1].payloadHash);
  });
  test('undefined는 정규화하지 않고 거부한다', () => {
    expect(() => canonicalize({ a: undefined })).toThrow(TypeError);
    expect(() => canonicalize(NaN)).toThrow(TypeError);
  });
});

describe('형식 규칙', () => {
  // 체크디지트는 별도 Python 계산으로도 확인했다.
  test.each(['CSQU3054383', 'MSKU9070323', 'TGHU7599330'])('올바른 컨테이너 번호 %s', (no) => {
    expect(isValidContainerNo(no)).toBe(true);
  });
  test.each(['CSQU3054384', 'CSQA3054383', 'csqu3054383', 'CSQU305438', ' CSQU3054383', ''])('잘못된 컨테이너 번호 "%s"', (no) => {
    expect(isValidContainerNo(no)).toBe(false);
  });
  test('봉인번호는 공백 제거·대문자로 맞춘 뒤 검사한다', () => {
    expect(normalizeSealNo('  sl2026bus001 ')).toBe('SL2026BUS001');
    expect(isValidSealNo('SL2026BUS001')).toBe(true);
    expect(isValidSealNo('SL-2026')).toBe(false);
    expect(isValidSealNo('ABC12')).toBe(false);
  });
  test('증빙 키는 기관과 해시로 정해진다', () => {
    const hash = 'ab'.repeat(32);
    expect(contentAddressedKey('CarrierOrgMSP', hash)).toBe(`carrier/ab/${hash}`);
    expect(() => contentAddressedKey('OtherMSP', hash)).toThrow();
  });
});
