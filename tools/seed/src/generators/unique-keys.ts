/** Helpers that write `uniqueKeys` marker docs consistent with the owner documents (ADR 0014). */
import {
  Collections,
  type UniqueKeyKind,
  normaliseUniqueValue,
  uniqueKeyId,
  type UniqueKeyDoc,
} from '@bus-it/shared';
import { SEED_TS, putTop, type SeedContext } from '../support.js';

export function putUniqueKey(
  ctx: SeedContext,
  kind: UniqueKeyKind,
  scope: string,
  rawValue: string,
  ownerCollection: string,
  ownerId: string,
  operatorId: string | null,
): void {
  const doc: UniqueKeyDoc = {
    kind,
    scope,
    value: normaliseUniqueValue(rawValue),
    ownerCollection,
    ownerId,
    operatorId,
    createdAt: SEED_TS,
  };
  putTop(ctx, Collections.UNIQUE_KEYS, uniqueKeyId(kind, scope, rawValue), doc);
}
