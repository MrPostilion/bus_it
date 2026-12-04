import { describe, expect, it } from 'vitest';
import { AppErrorCode, CALLABLES } from '@bus-it/shared';
import { ApiError, USER_MESSAGES, toApiError, friendlyMessage } from '../src/errors';

describe('error mapping', () => {
  it('has a user message for every shared app error code', () => {
    for (const code of Object.values(AppErrorCode)) {
      expect(USER_MESSAGES[code]).toBeTruthy();
    }
  });

  it('maps details.appCode and fields from a callable error', () => {
    const err = toApiError({
      code: 'functions/failed-precondition',
      message: 'ignored server message',
      details: {
        appCode: 'DUPLICATE_BUS_REGISTRATION',
        correlationId: 'abc-123',
        fields: { registrationNumber: ['taken'] },
      },
    });
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('DUPLICATE_BUS_REGISTRATION');
    expect(err.message).toBe(friendlyMessage('DUPLICATE_BUS_REGISTRATION'));
    expect(err.correlationId).toBe('abc-123');
    expect(err.fieldMessage('registrationNumber')).toBe('taken');
  });

  it('falls back to transport codes and unknown', () => {
    expect(toApiError({ code: 'functions/unavailable' }).code).toBe('NETWORK');
    expect(toApiError({ code: 'functions/permission-denied' }).code).toBe('PERMISSION_DENIED');
    expect(toApiError(new Error('boom')).code).toBe('UNKNOWN');
  });

  it('ignores unknown appCodes instead of trusting them', () => {
    expect(toApiError({ code: 'functions/internal', details: { appCode: 'NOPE' } }).code).toBe(
      'INTERNAL',
    );
  });
});

describe('registry', () => {
  it('has week 1 callables with schemas', () => {
    const week1 = Object.entries(CALLABLES).filter(([, d]) => d.week === 1);
    expect(week1.length).toBeGreaterThan(20);
  });
});
