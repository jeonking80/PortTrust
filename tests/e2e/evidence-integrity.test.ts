// 시나리오 4: 증빙의 정상·변조·유실을 구분하고, 변조된 파일을 조용히 덮어쓰지 않는다.
import { docker, H, record, signIn, unique, type Parties } from '../support/api';

let p: Parties;
beforeAll(async () => { p = await signIn(); });

test('VERIFIED → MISMATCH → 덮어쓰기 차단 → MISSING → 재업로드 → VERIFIED', async () => {
  const [mine, theirs] = [unique('terminal-photo'), unique('carrier-photo')];
  const evidence = await p.op.evidence(mine);
  const { handoverId } = await p.checked({ evidences: [evidence] });
  const disputeEvidence = await p.drv.evidence(theirs);
  await p.drv.commit(H(handoverId, 'disputes'), { reason: '문 안쪽 파손', evidences: [disputeEvidence] });
  await p.agreed(handoverId);

  const file = `/evidence/${evidence.contentAddressedKey}`;
  const inside = (script: string) => docker('exec', 'api-terminal', 'sh', '-c', script);
  const fileState = () => inside(`stat -c '%i %Y %s' ${file} && sha256sum ${file}`);
  const log: object[] = [];
  /** 세 API가 모두 같은 결과를 내야 한다. 이의 제기 증빙은 시험 내내 영향을 받지 않는다. */
  const expectAll = async (step: string, result: string) => {
    for (const client of [p.op, p.drv, p.mon]) {
      const { items } = await client.get(H(handoverId, 'evidences/verification'));
      expect(items.map((i: any) => [i.stage, i.result])).toEqual([['TERMINAL', result], ['DISPUTE', 'VERIFIED']]);
    }
    log.push({ step, result });
  };

  await expectAll('(a) 원본', 'VERIFIED');
  const original = fileState();
  expect((await p.op.upload(mine)).http).toBe(201);
  expect(fileState()).toBe(original);
  log.push({ step: '(e) 같은 파일 재업로드', result: '기존 파일 유지(inode·수정 시각 동일)' });

  inside(`chmod u+w ${file} && printf x >> ${file}`);
  await expectAll('(b) 1바이트 추가', 'MISMATCH');
  const tampered = fileState();
  const refused = await p.op.upload(mine);
  expect(refused).toMatchObject({ http: 500, body: { error: { code: 'EVIDENCE_CORRUPTED_ON_DISK' } } });
  expect(fileState()).toBe(tampered); // 변조 흔적을 보존한다.
  log.push({ step: '(c) 변조 상태에서 원본 재업로드', result: `${refused.http} ${refused.body.error.code}, 변조 파일 보존` });
  await expectAll('(c) 재업로드 거부 후', 'MISMATCH');

  inside(`mv ${file} ${file}.moved`);
  await expectAll('(d) 파일 이동', 'MISSING');
  expect((await p.op.upload(mine)).http).toBe(201);
  await expectAll('(e) 유실 후 재업로드', 'VERIFIED');
  record('4-evidence-integrity', log);
});
