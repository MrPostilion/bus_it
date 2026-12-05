/**
 * Week 6 audit: audit-log queries and support cases.
 *
 * Audit logs are append-only and written by `tx.audit` inside the owning transaction; this module
 * only reads them. A platform caller sees every tenant, an operator caller only its own rows.
 */
import type { z } from 'zod';
import { AppErrorCode, Collections, type AuditLogDoc, type SupportCaseDoc } from '@bus-it/shared';
import type { createSupportCaseInput, queryAuditLogsInput } from '@bus-it/shared';
import { requireTenant, resolveTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { audit, nowOf, type Deps, type ServiceCtx } from '../../lib/service-kit.js';

export type QueryAuditLogsInput = z.infer<typeof queryAuditLogsInput>;
export type CreateSupportCaseInput = z.infer<typeof createSupportCaseInput>;

const ms = (t: { toMillis(): number }): number => t.toMillis();

export async function queryAuditLogs(deps: Deps, ctx: ServiceCtx, input: QueryAuditLogsInput) {
  const scope = resolveTenant(ctx.actor, input.targetOperatorId);
  const pageSize = input.pageSize ?? 25;
  const cursor = input.cursor ?? null;

  const rows = (await deps.store.query<AuditLogDoc>(Collections.AUDIT_LOGS, []))
    .filter((r) => (scope.operatorId ? r.operatorId === scope.operatorId : true))
    .filter((r) => (input.actorUid ? r.actorUid === input.actorUid : true))
    .filter((r) => (input.action ? r.action === input.action : true))
    .filter((r) => (input.resourceType ? r.resourceType === input.resourceType : true))
    .filter((r) => (input.resourceId ? r.resourceId === input.resourceId : true))
    .filter((r) => (input.fromAt ? ms(r.at) >= Date.parse(input.fromAt) : true))
    .filter((r) => (input.toAt ? ms(r.at) <= Date.parse(input.toAt) : true))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const start = cursor ? rows.findIndex((r) => r.id === cursor) + 1 : 0;
  const slice = rows.slice(start, start + pageSize);
  const nextCursor = start + pageSize < rows.length ? (slice.at(-1)?.id ?? null) : null;

  return {
    rows: slice.map((r) => ({
      id: r.id,
      at: new Date(ms(r.at)).toISOString(),
      actorUid: r.actorUid,
      actorRole: r.actorRole,
      operatorId: r.operatorId,
      crossTenant: r.crossTenant,
      action: r.action,
      resourceType: r.resourceType,
      resourceId: r.resourceId,
      reason: r.reason,
      correlationId: r.correlationId,
    })),
    page: { nextCursor },
  };
}

export async function createSupportCase(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateSupportCaseInput,
) {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  const now = nowOf(deps);
  const id = deps.newId();

  await deps.store.runTransaction(async (tx) => {
    const doc: SupportCaseDoc = {
      id,
      operatorId: scope.operatorId,
      subject: input.subject,
      status: 'OPEN',
      relatedType: input.relatedType,
      relatedId: input.relatedId,
      assignedTo: null,
      notes: [{ at: now, by: ctx.actor.uid, text: input.note }],
      schemaVersion: 1,
      createdAt: now,
      createdBy: ctx.actor.uid,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    };
    tx.create(Collections.SUPPORT_CASES, id, doc as unknown as Record<string, unknown>);
    audit(tx, ctx, {
      action: 'audit.createSupportCase',
      resourceType: 'supportCase',
      resourceId: id,
      operatorId: scope.operatorId,
      reason: input.subject,
      after: { relatedType: input.relatedType, relatedId: input.relatedId },
    });
  });

  return { id };
}

/** Guard kept for symmetry with other modules: support cases are tenant-owned. */
export const assertSupportCaseTenant = (ctx: ServiceCtx, operatorId: string | null): void => {
  if (operatorId && !ctx.actor.isPlatform && ctx.actor.operatorId !== operatorId) {
    throw new AppError(AppErrorCode.NOT_FOUND, 'Support case not found');
  }
};
