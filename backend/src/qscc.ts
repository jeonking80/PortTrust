// qscc(원장 조회 시스템 체인코드) 응답 해석
import { createHash } from 'node:crypto';
import { common, msp, peer } from '@hyperledger/fabric-protos';

export interface TransactionInfo { validationCode: number; endorsingMsps: string[] }
export interface ChainInfo { height: bigint }
export interface BlockInfo { number: bigint; headerHash: string; commitHash: string | null }

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

export function decodeTransaction(bytes: Uint8Array): TransactionInfo {
  const processed = peer.ProcessedTransaction.deserializeBinary(bytes);
  const payload = common.Payload.deserializeBinary(processed.getTransactionenvelope()!.getPayload_asU8());
  const endorsingMsps = peer.Transaction.deserializeBinary(payload.getData_asU8()).getActionsList().flatMap((action) =>
    (peer.ChaincodeActionPayload.deserializeBinary(action.getPayload_asU8()).getAction()?.getEndorsementsList() ?? [])
      .map((e) => msp.SerializedIdentity.deserializeBinary(e.getEndorser_asU8()).getMspid()));
  return { validationCode: processed.getValidationcode(), endorsingMsps: [...new Set(endorsingMsps)].sort() };
}

export function decodeChainInfo(bytes: Uint8Array): ChainInfo {
  return { height: BigInt(common.BlockchainInfo.deserializeBinary(bytes).getHeight()) };
}

export function decodeBlock(bytes: Uint8Array): BlockInfo {
  const block = common.Block.deserializeBinary(bytes);
  const header = block.getHeader()!;
  const number = BigInt(header.getNumber());
  const entry = block.getMetadata()?.getMetadataList_asU8()[common.BlockMetadataIndex.COMMIT_HASH];
  const commitHash = entry?.length ? hex(common.Metadata.deserializeBinary(entry).getValue_asU8()) : '';
  return {
    number,
    headerHash: blockHeaderHash(number, header.getPreviousHash_asU8(), header.getDataHash_asU8()),
    commitHash: commitHash || null, // 0번 블록에는 없다.
  };
}

/** Fabric의 블록 해시: SHA-256(ASN.1 DER SEQUENCE { INTEGER number, OCTET STRING previousHash, OCTET STRING dataHash }) */
export function blockHeaderHash(number: bigint, previousHash: Uint8Array, dataHash: Uint8Array): string {
  let digits = number.toString(16);
  if (digits.length % 2) digits = `0${digits}`;
  if (parseInt(digits.slice(0, 2), 16) >= 0x80) digits = `00${digits}`; // 양수임을 나타내는 바이트
  const field = (tag: number, value: Uint8Array) => Buffer.concat([Buffer.from([tag, value.length]), value]);
  const body = Buffer.concat([field(0x02, Buffer.from(digits, 'hex')), field(0x04, previousHash), field(0x04, dataHash)]);
  return createHash('sha256').update(field(0x30, body)).digest('hex');
}
