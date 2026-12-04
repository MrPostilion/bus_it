/**
 * Audit logging for privileged operations. Writes an immutable auditLogs doc (inside the
 * caller's transaction/batch where possible, so the audit record commits atomically with
 * the change) and mirrors the entry to Cloud Logging with label audit=true; a log sink
 * routes those to a locked bucket (docs/adr/0013).
 */
import { randomUUID } from 'node:crypto';
import { Collections, type AuditLogDoc } from '@bus-it/shared';
import { db, Timestamp, type Transaction, type WriteBatch } from './firebase.js';
import type { AuthContext } from './auth-context.js';
import { redact, type Logger } from './logger.js';

export interface AuditInput {
  action: string;
  resourceType: string;
  resourceId: string;
  operatorId: string | null;
  crossTenant?: boolean;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
}

export type AuditActor = Pick<AuthContext, 'uid' | 'role' | 'operatorId'> | { system: string };

/** Pure builder (unit-testable). Timestamps supplied by caller. */
export function buildAuditEntry(
  actor: AuditActor,
  input: AuditInput,
  meta: { correlationId: string; appCheckVerified: boolean; at: AuditLogDoc['at']; id?: string },
): AuditLogDoc {
  const isSystem = 'system' in actor;
  return {
    id: meta.id ?? randomUUID(),
    at: meta.at,
    actorUid: isSystem ? `system:${actor.system}` : actor.uid,
    actorRole: isSystem ? 'SYSTEM' : actor.role,
    actorOperatorId: isSystem ? null : actor.operatorId,
    operatorId: input.operatorId,
    crossTenant: input.crossTenant ?? false,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    before: input.before ? (redact(input.before) as Record<string, unknown>) : null,
    after: input.after ? (redact(input.after) as Record<string, unknown>) : null,
    reason: input.reason ?? null,
    correlationId: meta.correlationId,
    appCheckVerified: meta.appCheckVerified,
  };
}

/**
 * Writes the audit entry. Pass the active Transaction/WriteBatch so it commits with the
 * business change; omit to write standalone. Uses create(): an id clash fails, never overwrites.
 */
export function writeAudit(
  actor: AuditActor,
  input: AuditInput,
  meta: { correlationId: string; appCheckVerified: boolean; log: Logger },
  writer?: Transaction | WriteBatch,
): Promise<void> | void {
  const entry = buildAuditEntry(actor, input, { ...meta, at: Timestamp.now() });
  const ref = db().collection(Collections.AUDIT_LOGS).doc(entry.id);
  meta.log.info('audit', {
    audit: true,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    operatorId: entry.operatorId,
    crossTenant: entry.crossTenant,
    actorUid: entry.actorUid,
    actorRole: entry.actorRole,
  });
  if (writer) {
    writer.create(ref, entry);
    return;
  }
  return ref.create(entry).then(() => undefined);
}
