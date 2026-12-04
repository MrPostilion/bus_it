import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface IndexField {
  fieldPath: string;
  order?: string;
  arrayConfig?: string;
}
interface Index {
  collectionGroup: string;
  queryScope: string;
  fields: IndexField[];
}
interface Override {
  collectionGroup: string;
  fieldPath: string;
  indexes: unknown[];
}
const file = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../firestore.indexes.json', import.meta.url)), 'utf8'),
) as { indexes: Index[]; fieldOverrides: Override[] };

describe('firestore.indexes.json', () => {
  it('is well formed, with at least two fields per composite index', () => {
    expect(file.indexes.length).toBeGreaterThan(50);
    for (const i of file.indexes) {
      expect(['COLLECTION', 'COLLECTION_GROUP']).toContain(i.queryScope);
      expect(i.fields.length).toBeGreaterThanOrEqual(2);
      for (const f of i.fields) {
        expect(Boolean(f.order) !== Boolean(f.arrayConfig)).toBe(true);
      }
      expect(i.fields.filter((f) => f.arrayConfig).length).toBeLessThanOrEqual(1);
    }
  });

  it('has no duplicate indexes or overrides and stays under the 200 composite limit', () => {
    const keys = file.indexes.map((i) =>
      JSON.stringify([i.collectionGroup, i.queryScope, i.fields]),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(file.indexes.length).toBeLessThan(200);
    const o = file.fieldOverrides.map((x) => `${x.collectionGroup}/${x.fieldPath}`);
    expect(new Set(o).size).toBe(o.length);
  });

  it('never exempts TTL fields or fields used by a composite index in the same collection', () => {
    const ttl = new Set(['ttlAt', 'expiresAt']);
    for (const o of file.fieldOverrides)
      expect(ttl.has(o.fieldPath), `${o.collectionGroup}.${o.fieldPath}`).toBe(false);
    // Exemptions disable single-field indexes; a composite on the same field still works, but
    // flag the pairs so a human confirms the single-field index is truly unneeded.
    const exempt = new Set(file.fieldOverrides.map((o) => `${o.collectionGroup}/${o.fieldPath}`));
    const allowed = new Set<string>();
    for (const i of file.indexes) {
      for (const f of i.fields) {
        const k = `${i.collectionGroup}/${f.fieldPath}`;
        if (exempt.has(k)) allowed.add(k);
      }
    }
    expect([...allowed]).toEqual([]);
  });
});
