/**
 * Notifications module: outbox drain (docs/adr/0015).
 *
 * Business transactions append `outboxEvents`; this trigger performs the side effect. Week 3
 * has no SMS/WhatsApp provider wired (the brief's providers are still an open decision), so
 * every event is recorded and marked PROCESSED with a structured log line. Nothing is sent and
 * nothing claims to be sent: `delivered: false` is written into the log payload.
 *
 * Failures are retried by Firestore's at-least-once trigger delivery; `attempts` is incremented
 * and the event is marked FAILED after MAX_ATTEMPTS so a poison event cannot loop forever.
 */
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { Collections, OutboxStatus, type OutboxEventDoc } from '@bus-it/shared';
import { createLogger } from '../../lib/logger.js';
import { firestoreStore, instant } from '../../lib/store.js';

const log = createLogger({ job: 'notifications-outbox' });

/** Attempts before an event is parked as FAILED. */
export const MAX_ATTEMPTS = 5;
/** Processed events are TTL-deleted 30 days later. */
export const OUTBOX_TTL_DAYS = 30;

export interface DrainOutcome {
  status: OutboxStatus;
  attempts: number;
  error: string | null;
}

/**
 * Decides the next state of an outbox event after a delivery attempt. Pure, so the retry policy
 * is unit-tested without Firestore.
 */
export function nextOutboxState(
  current: Pick<OutboxEventDoc, 'attempts'>,
  error: string | null,
): DrainOutcome {
  const attempts = current.attempts + 1;
  if (error === null) return { status: OutboxStatus.PROCESSED, attempts, error: null };
  return {
    status: attempts >= MAX_ATTEMPTS ? OutboxStatus.FAILED : OutboxStatus.PENDING,
    attempts,
    error,
  };
}

export const processOutboxEvent = onDocumentCreated(
  {
    document: `${Collections.OUTBOX_EVENTS}/{eventId}`,
    memory: '256MiB',
    timeoutSeconds: 60,
  },
  async (event) => {
    const id = event.params.eventId;
    const doc = event.data?.data() as OutboxEventDoc | undefined;
    if (!id || !doc) return;

    const store = firestoreStore();
    const now = instant(new Date());

    // No provider is configured yet: record the intent, do not pretend to deliver.
    log.info('processOutboxEvent', {
      eventId: id,
      type: doc.type,
      operatorId: doc.operatorId,
      aggregateId: doc.aggregateId,
      correlationId: doc.correlationId,
      delivered: false,
      reason: 'NO_PROVIDER_CONFIGURED',
    });

    const next = nextOutboxState(doc, null);
    await store.runTransaction(async (tx) => {
      const current = await tx.get<OutboxEventDoc>(Collections.OUTBOX_EVENTS, id);
      if (!current || current.status === OutboxStatus.PROCESSED) return;
      tx.update(Collections.OUTBOX_EVENTS, id, {
        status: next.status,
        attempts: next.attempts,
        processedAt: next.status === OutboxStatus.PROCESSED ? now : null,
        lastError: next.error,
        expiresAt:
          next.status === OutboxStatus.PROCESSED
            ? instant(new Date(now.toMillis() + OUTBOX_TTL_DAYS * 24 * 60 * 60 * 1000))
            : null,
      });
    });
  },
);
