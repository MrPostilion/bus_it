import { describe, expect, it } from 'vitest';
import { buildRoute, emptyRoute, farePairs, nextStopId, type RouteValues } from './route-form';

const base = (): RouteValues => {
  const r = emptyRoute();
  r.code = 'lsk-kit';
  r.name = 'Lusaka to Kitwe';
  r.stops[0]!.stationId = 'st1';
  r.stops[0]!.departure = '0';
  r.stops[1]!.stationId = 'st2';
  r.stops[1]!.arrival = '360';
  r.stops[1]!.distanceKm = '350';
  return r;
};

describe('route form model', () => {
  it('stores Kwacha fares as integer ngwee', () => {
    const v = base();
    v.fares['s1>s2'] = '250.50';
    const out = buildRoute(v);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.route.fares).toEqual([{ fromStopId: 's1', toStopId: 's2', amountMinor: 25050 }]);
      expect(out.route.code).toBe('LSK-KIT');
    }
  });

  it('requires the origin to destination fare', () => {
    const out = buildRoute(base());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors.join(' ')).toMatch(/fare/i);
  });

  it('rejects fractions of a ngwee', () => {
    const v = base();
    v.fares['s1>s2'] = '250.555';
    expect(buildRoute(v).ok).toBe(false);
  });

  it('intermediate stops create extra fare pairs', () => {
    const v = base();
    v.stops.splice(1, 0, {
      stopId: 's3',
      stationId: 'st3',
      arrival: '120',
      departure: '130',
      distanceKm: '150',
      allowBoarding: true,
      allowAlighting: true,
    });
    expect(farePairs(v.stops).map((p) => `${p.from.stopId}>${p.to.stopId}`)).toEqual([
      's1>s3',
      's1>s2',
      's3>s2',
    ]);
  });

  it('next stop id fills the smallest gap', () => {
    expect(nextStopId([{ stopId: 's1' }, { stopId: 's3' }])).toBe('s2');
  });
});
