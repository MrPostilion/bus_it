import { describe, expect, it } from 'vitest';
import { Collections, UniqueKeyKind, uniqueKeyId } from '@bus-it/shared';
import { buildPlan, countByKind } from '../src/plan.js';
import { validatePlan } from '../src/validate.js';
import { main } from '../src/main.js';

describe('seed dataset (dry run, no emulator)', () => {
  const plan = buildPlan();

  it('validates against the shared document types, schemas and integrity rules', () => {
    const report = validatePlan(plan);
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('has the Week 1 volumes from the brief', () => {
    const c = countByKind(plan);
    expect(c[Collections.CITIES]).toBe(10);
    expect(c[Collections.STATIONS]).toBe(10);
    expect(c[Collections.OPERATORS]).toBe(3);
    expect(c[Collections.BUSES]).toBe(15);
    expect(c[Collections.ROUTES]).toBe(10);
    expect(c[Collections.SEAT_LAYOUTS]).toBeGreaterThanOrEqual(5);
    expect(c[Collections.COMMISSION_RULES]).toBe(3);
  });

  it('uses several distinct seat layouts and a two-deck layout', () => {
    const layouts = [...plan.docs.values()].filter((d) => d.kind === Collections.SEAT_LAYOUTS);
    expect(new Set(layouts.map((l) => l.data.name)).size).toBeGreaterThanOrEqual(5);
    expect(layouts.some((l) => l.data.decks === 2)).toBe(true);
  });

  it('is deterministic (idempotent reruns write identical documents)', () => {
    const again = buildPlan();
    expect(JSON.stringify([...again.docs.entries()])).toBe(
      JSON.stringify([...plan.docs.entries()]),
    );
    expect(JSON.stringify(again.authUsers)).toBe(JSON.stringify(plan.authUsers));
  });

  it('writes unique keys for every bus plate and route code', () => {
    expect(
      plan.docs.has(
        `${Collections.UNIQUE_KEYS}/${uniqueKeyId(UniqueKeyKind.BUS_REGISTRATION, 'global', 'BZZ 1001')}`,
      ),
    ).toBe(true);
    expect(
      plan.docs.has(
        `${Collections.UNIQUE_KEYS}/${uniqueKeyId(UniqueKeyKind.ROUTE_CODE, 'op-sunrise', 'LSK-NDL')}`,
      ),
    ).toBe(true);
  });

  it('sets claims {role, operatorId, cv} on every staff auth user and none on customers', () => {
    const staff = plan.authUsers.filter((u) => u.claims);
    expect(staff.length).toBeGreaterThan(30);
    for (const u of staff) {
      expect(u.claims).toEqual({
        role: expect.any(String),
        operatorId: expect.toSatisfy((v: unknown) => v === null || typeof v === 'string'),
        cv: 1,
      });
    }
    expect(
      plan.authUsers.filter((u) => !u.claims).every((u) => u.uid.startsWith('u-customer-')),
    ).toBe(true);
  });

  it('catches a corrupted document (validator is not a no-op)', () => {
    const bad = buildPlan();
    const bus = bad.docs.get(`${Collections.BUSES}/bus-sunrise-f01`)!;
    bus.data.seatingCapacity = 3;
    delete (bus.data as Record<string, unknown>).make;
    const report = validatePlan(bad);
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/make/);
    expect(report.errors.join('\n')).toMatch(/seatingCapacity/);
  });

  it('CLI --dry-run succeeds without any emulator environment', async () => {
    expect(await main(['--dry-run', '--json'], {})).toBe(0);
  });
});
