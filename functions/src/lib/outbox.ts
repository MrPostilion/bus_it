/**
 * Outbox events (docs/adr/0015). Written inside the business transaction so a side effect
 * (SMS, PDF, stats) is never lost and never blocks the write; a trigger drains them.
 */
import {
  Collections,
  OutboxStatus,
  type OutboxEventDoc,
  type OutboxEventType,
} from '@bus-it/shared';
import type { Instant, Tx } from './store.js';

export interface OutboxInput {
  type: OutboxEventType;
  operatorId: string | null;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
  correlationId: string;
}

/** Appends a PENDING outbox event. Call after all reads in the transaction. */
export function writeOutbox(tx: Tx, now: Instant, id: string, input: OutboxInput): void {
  const doc: OutboxEventDoc = {
    id,
    type: input.type,
    operatorId: input.operatorId,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: input.payload ?? {},
    status: OutboxStatus.PENDING,
    attempts: 0,
    createdAt: now,
    processedAt: null,
    lastError: null,
    correlationId: input.correlationId,
    expiresAt: null,
  };
  tx.create(Collections.OUTBOX_EVENTS, id, doc as unknown as Record<string, unknown>);
}
