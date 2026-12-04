import { describe, expect, it } from 'vitest';
import { AppErrorCode, Permission, Role, UserStatus } from '@bus-it/shared';
import {
  assertCanAccessTenant,
  buildAuthContext,
  requireTenant,
  resolveTenant,
  type UserRecordLike,
} from '../src/lib/auth-context.js';
import { AppError, toHttpsError } from '../src/lib/errors.js';
import { canonicalJson } from '../src/lib/idempotency.js';
import { redact } from '../src/lib/logger.js';

const opts = { requireStaffMfa: true };
const mfa = { sign_in_second_factor: 'totp' };

function user(partial: Partial<UserRecordLike> = {}): UserRecordLike {
  return {
    role: Role.TICKET_AGENT,
    operatorId: 'op1',
    status: UserStatus.ACTIVE,
    claimsVersion: 3,
    permissionGrants: [],
    permissionRevokes: [],
    ...partial,
  };
}

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? e.code : 'non-app-error';
  }
  return undefined;
}

describe('buildAuthContext', () => {
  it('treats a token without role as a customer', () => {
    const ctx = buildAuthContext('u1', { phone_number: '+260971234567' }, null, opts);
    expect(ctx.role).toBe(Role.CUSTOMER);
    expect(ctx.operatorId).toBeNull();
    expect(ctx.verifiedPhone).toBe('+260971234567');
    expect(ctx.permissions.has(Permission.BOOKING_CREATE_ONLINE)).toBe(true);
  });

  it('resolves an active staff member', () => {
    const ctx = buildAuthContext(
      'u2',
      { role: 'TICKET_AGENT', operatorId: 'op1', cv: 3 },
      user(),
      opts,
    );
    expect(ctx.operatorId).toBe('op1');
    expect(ctx.permissions.has(Permission.BOOKING_CREATE_COUNTER)).toBe(true);
  });

  it('rejects stale claims, inactive users and mismatched tenants', () => {
    expect(
      code(() =>
        buildAuthContext('u', { role: 'TICKET_AGENT', operatorId: 'op1', cv: 2 }, user(), opts),
      ),
    ).toBe(AppErrorCode.STALE_CLAIMS);
    expect(
      code(() =>
        buildAuthContext(
          'u',
          { role: 'TICKET_AGENT', operatorId: 'op1', cv: 3 },
          user({ status: UserStatus.DEACTIVATED }),
          opts,
        ),
      ),
    ).toBe(AppErrorCode.ACCOUNT_INACTIVE);
    expect(
      code(() =>
        buildAuthContext('u', { role: 'TICKET_AGENT', operatorId: 'op2', cv: 3 }, user(), opts),
      ),
    ).toBe(AppErrorCode.STALE_CLAIMS);
    expect(code(() => buildAuthContext('u', { role: 'TICKET_AGENT', cv: 3 }, user(), opts))).toBe(
      AppErrorCode.PERMISSION_DENIED,
    );
    expect(code(() => buildAuthContext('u', { role: 'GOD', cv: 3 }, user(), opts))).toBe(
      AppErrorCode.PERMISSION_DENIED,
    );
  });

  it('requires MFA for privileged roles', () => {
    const admin = user({ role: Role.OPERATOR_ADMIN });
    expect(
      code(() =>
        buildAuthContext('u', { role: 'OPERATOR_ADMIN', operatorId: 'op1', cv: 3 }, admin, opts),
      ),
    ).toBe(AppErrorCode.MFA_REQUIRED);
    const ctx = buildAuthContext(
      'u',
      { role: 'OPERATOR_ADMIN', operatorId: 'op1', cv: 3, firebase: mfa },
      admin,
      opts,
    );
    expect(ctx.mfaVerified).toBe(true);
  });
});

describe('tenant resolution', () => {
  const agent = buildAuthContext(
    'u',
    { role: 'TICKET_AGENT', operatorId: 'op1', cv: 3 },
    user(),
    opts,
  );
  const platform = buildAuthContext(
    'p',
    { role: 'PLATFORM_SUPER_ADMIN', cv: 1, firebase: mfa },
    user({ role: Role.PLATFORM_SUPER_ADMIN, operatorId: null, claimsVersion: 1 }),
    opts,
  );

  it('derives the tenant from claims and rejects foreign targets', () => {
    expect(resolveTenant(agent)).toEqual({ operatorId: 'op1', crossTenant: false });
    expect(resolveTenant(agent, 'op1')).toEqual({ operatorId: 'op1', crossTenant: false });
    expect(code(() => resolveTenant(agent, 'op2'))).toBe(AppErrorCode.TENANT_MISMATCH);
  });

  it('lets platform roles target a tenant, flagged cross-tenant', () => {
    expect(resolveTenant(platform, 'op9')).toEqual({ operatorId: 'op9', crossTenant: true });
    expect(code(() => requireTenant(platform))).toBe(AppErrorCode.VALIDATION_FAILED);
  });

  it('hides other tenants resources as NOT_FOUND', () => {
    expect(code(() => assertCanAccessTenant(agent, 'op2'))).toBe(AppErrorCode.NOT_FOUND);
    expect(assertCanAccessTenant(platform, 'op2')).toEqual({ crossTenant: true });
  });
});

describe('error mapping', () => {
  it('maps AppError to HttpsError with appCode and correlationId', () => {
    const e = toHttpsError(
      new AppError(AppErrorCode.SEAT_UNAVAILABLE, 'Seat taken', { seats: ['1A'] }),
      'cid-123456',
    );
    expect(e.code).toBe('aborted');
    expect(e.details).toMatchObject({
      appCode: 'SEAT_UNAVAILABLE',
      correlationId: 'cid-123456',
      meta: { seats: ['1A'] },
    });
  });
  it('hides unknown errors', () => {
    const e = toHttpsError(new Error('db password is hunter2'), 'cid-123456');
    expect(e.code).toBe('internal');
    expect(e.message).not.toContain('hunter2');
  });
});

describe('helpers', () => {
  it('canonicalises JSON', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
  });
  it('redacts PII', () => {
    expect(
      redact({ phoneE164: '+260971234567', note: '+260971234567', nested: { otp: '123456' } }),
    ).toEqual({
      phoneE164: '[redacted]',
      note: '+260****67',
      nested: { otp: '[redacted]' },
    });
  });
});
