import { httpsCallable } from 'firebase/functions';
import type { z } from 'zod';
import {
  CALLABLES,
  type CallableInput,
  type CallableName,
  type CallableOutput,
} from '@bus-it/shared';
import { getFirebase } from './firebase';
import { ApiError, isRefreshable, toApiError } from './errors';

/** Callables registered for roadmap week 1 (the web foundation). */
export type Week1CallableName = {
  [K in CallableName]: (typeof CALLABLES)[K]['week'] extends 1 ? K : never;
}[CallableName];

export const WEEK1_CALLABLE_NAMES = (Object.keys(CALLABLES) as CallableName[]).filter(
  (n) => CALLABLES[n].week === 1,
) as Week1CallableName[];

/** Callables registered for roadmap week 2 (trips, inventory, bookings, cashier shifts). */
export type Week2CallableName = {
  [K in CallableName]: (typeof CALLABLES)[K]['week'] extends 2 ? K : never;
}[CallableName];

export const WEEK2_CALLABLE_NAMES = (Object.keys(CALLABLES) as CallableName[]).filter(
  (n) => CALLABLES[n].week === 2,
) as Week2CallableName[];

/** Callables registered for roadmap week 4 (tracking and crew trip actions). */
export type Week4CallableName = {
  [K in CallableName]: (typeof CALLABLES)[K]['week'] extends 4 ? K : never;
}[CallableName];

export const WEEK4_CALLABLE_NAMES = (Object.keys(CALLABLES) as CallableName[]).filter(
  (n) => CALLABLES[n].week === 4,
) as Week4CallableName[];

/** Callables registered for roadmap week 6 (reporting, settlements, audit, notifications). */
export type Week6CallableName = {
  [K in CallableName]: (typeof CALLABLES)[K]['week'] extends 6 ? K : never;
}[CallableName];

export const WEEK6_CALLABLE_NAMES = (Object.keys(CALLABLES) as CallableName[]).filter(
  (n) => CALLABLES[n].week === 6,
) as Week6CallableName[];

/** Callables registered for roadmap week 5 (parcels). */
export type Week5CallableName = {
  [K in CallableName]: (typeof CALLABLES)[K]['week'] extends 5 ? K : never;
}[CallableName];

export const WEEK5_CALLABLE_NAMES = (Object.keys(CALLABLES) as CallableName[]).filter(
  (n) => CALLABLES[n].week === 5,
) as Week5CallableName[];

/** Every callable the web apps may call today (weeks 1, 2, 4, 5 and 6). */
export type WebCallableName =
  Week1CallableName | Week2CallableName | Week4CallableName | Week5CallableName | Week6CallableName;

function zodFields(error: z.ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join('.') || '_';
    (fields[path] ??= []).push(issue.message);
  }
  return fields;
}

/** Validate input against the registry schema. Returns the parsed (defaulted/normalised) value. */
export function parseCallableInput<N extends CallableName>(
  name: N,
  input: CallableInput<N>,
): z.output<(typeof CALLABLES)[N]['input']> {
  const schema = CALLABLES[name].input as z.ZodType;
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new ApiError({ code: 'VALIDATION_FAILED', fields: zodFields(parsed.error) });
  }
  return parsed.data as z.output<(typeof CALLABLES)[N]['input']>;
}

export function parseCallableOutput<N extends CallableName>(
  name: N,
  data: unknown,
): CallableOutput<N> {
  const schema = CALLABLES[name].output as z.ZodType;
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError({ code: 'INVALID_RESPONSE', cause: parsed.error });
  }
  return parsed.data as CallableOutput<N>;
}

/** Fresh UUID for `idempotencyKey` fields: generate once per user intent, reuse on retry. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

async function invoke(name: CallableName, payload: unknown): Promise<unknown> {
  const { functions } = getFirebase();
  const fn = httpsCallable(functions, name);
  const res = await fn(payload);
  return res.data;
}

/**
 * Typed callable wrapper: validates the input with the shared Zod schema before sending,
 * parses the output after, maps errors to ApiError, and retries once after a token refresh
 * when claims are stale. Tenant is never sent unless the caller passes `targetOperatorId`.
 */
export async function callCallable<N extends CallableName>(
  name: N,
  input: CallableInput<N>,
): Promise<CallableOutput<N>> {
  const payload = parseCallableInput(name, input);
  const attempt = async (): Promise<unknown> => {
    try {
      return await invoke(name, payload);
    } catch (e) {
      throw toApiError(e);
    }
  };
  let data: unknown;
  try {
    data = await attempt();
  } catch (e) {
    const err = toApiError(e);
    if (!isRefreshable(err)) throw err;
    const user = getFirebase().auth.currentUser;
    if (!user) throw err;
    await user.getIdToken(true);
    data = await attempt();
  }
  return parseCallableOutput(name, data);
}
