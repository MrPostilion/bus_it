/**
 * Week 6 notifications: push-token registration and manual retry of a failed notification.
 *
 * Nothing is delivered here: the outbox drain in `background.ts` owns sending, and the adapters are
 * mocks behind `assertNotProduction`. A retry only resets the attempt state so the drain picks the
 * row up again.
 */
import type { z } from 'zod';
import { createHash } from 'node:crypto';
import {
  AppErrorCode,
  Collections,
  NotificationStatus,
  type NotificationDoc,
  type PushTokenDoc,
} from '@bus-it/shared';
import type { registerPushTokenInput, retryNotificationInput } from '@bus-it/shared';
import { assertCanAccessTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { audit, notFound, nowOf, type Deps, type ServiceCtx } from '../../lib/service-kit.js';

export type RegisterPushTokenInput = z.infer<typeof registerPushTokenInput>;
export type RetryNotificationInput = z.infer<typeof retryNotificationInput>;

/** pushTokens/{sha256(token)} — the raw token is never used as a document id. */
export const pushTokenId = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const PUSH_TOKEN_TTL_DAYS = 270;

export async function registerPushToken(
  deps: Deps,
  ctx: ServiceCtx,
  input: RegisterPushTokenInput,
) {
  const now = nowOf(deps);
  const id = pushTokenId(input.token);

  await deps.store.runTransaction(async (tx) => {
    const doc: PushTokenDoc = {
      uid: ctx.actor.uid,
      token: input.token,
      platform: input.platform,
      deviceId: input.deviceId ?? null,
      updatedAt: now,
      ttlAt: new Date(now.toMillis() + PUSH_TOKEN_TTL_DAYS * 86_400_000) as never,
    };
    tx.set(Collections.PUSH_TOKENS, id, doc as unknown as Record<string, unknown>);
  });

  return { ok: true as const };
}

export async function retryNotification(
  deps: Deps,
  ctx: ServiceCtx,
  input: RetryNotificationInput,
) {
  const now = nowOf(deps);

  return deps.store.runTransaction(async (tx) => {
    const doc = await tx.get<NotificationDoc>(Collections.NOTIFICATIONS, input.notificationId);
    if (!doc) throw notFound('Notification');
    if (doc.operatorId) assertCanAccessTenant(ctx.actor, doc.operatorId);
    if (doc.status === NotificationStatus.SENT) {
      throw new AppError(AppErrorCode.INVALID_STATE_TRANSITION, 'Notification already sent');
    }

    tx.update(Collections.NOTIFICATIONS, doc.id, {
      status: NotificationStatus.PENDING,
      attempts: 0,
      nextAttemptAt: now,
      error: null,
    } as unknown as Record<string, unknown>);

    audit(tx, ctx, {
      action: 'notifications.retryNotification',
      resourceType: 'notification',
      resourceId: doc.id,
      operatorId: doc.operatorId,
      reason: input.reason,
      before: { status: doc.status, attempts: doc.attempts },
      after: { status: NotificationStatus.PENDING, attempts: 0 },
    });

    return { ok: true as const };
  });
}
