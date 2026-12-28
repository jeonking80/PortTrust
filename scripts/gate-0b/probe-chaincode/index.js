'use strict';
// Gate 0b 점검용: 신원 추출 규약(기획서 3.4 A)과 정형 오류 규약(3.6)이 실제 네트워크에서 동작하는지 확인한다.
const { Contract } = require('fabric-contract-api');

class ProbeContract extends Contract {
  async Put(ctx, id, value) {
    const role = ctx.clientIdentity.getAttributeValue('role');
    if (role !== 'terminal_operator' && role !== 'carrier_driver') {
      throw new Error(`PORTTRUST_ERR:403:UNAUTHORIZED_ROLE:role=${role}`);
    }
    await ctx.stub.putState(`probe:${id}`, Buffer.from(JSON.stringify({ docType: 'probe', id, value })));
  }

  async Get(ctx, id) {
    return (await ctx.stub.getState(`probe:${id}`)).toString();
  }

  // 리치 쿼리는 상태 DB가 CouchDB일 때만 동작한다.
  async FindByValue(ctx, value) {
    const ids = [];
    const results = await ctx.stub.getQueryResult(JSON.stringify({ selector: { docType: 'probe', value } }));
    for (let r = await results.next(); !r.done; r = await results.next()) {
      ids.push(JSON.parse(r.value.value.toString()).id);
    }
    await results.close();
    return JSON.stringify(ids);
  }

  async WhoAmI(ctx) {
    const id = ctx.clientIdentity;
    return JSON.stringify({
      mspId: id.getMSPID(),
      enrollmentId: id.getAttributeValue('hf.EnrollmentID'),
      role: id.getAttributeValue('role'),
      certSubject: id.getID(),
    });
  }
}

exports.contracts = [ProbeContract];
