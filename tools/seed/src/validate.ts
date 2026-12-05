/**
 * Validation of the planned dataset, runnable without any emulator.
 *
 * 1. Per-kind strict Zod schemas that mirror `types/documents.ts`. Each is checked at compile
 *    time to produce something assignable to the shared document type (`conforms<T>()`), and
 *    at run time they reject unknown or missing fields (strictObject).
 * 2. Shared input schemas are re-used where they exist (seat layouts, routes).
 * 3. Referential integrity (buses -> layouts, routes -> stations, unique keys <-> owners,
 *    schedule locks <-> buses/crew, employees <-> users <-> auth users).
 * 4. Synthetic-data guards (only fake phones/emails).
 */
import { z } from 'zod';
import {
  AMENITY_VALUES,
  BOOKING_FEE_BORNE_BY_VALUES,
  BUS_STATUS_VALUES,
  BUS_TYPE_VALUES,
  Collections,
  PERMISSION_VALUES,
  OPERATOR_STATUS_VALUES,
  PAYMENT_PROVIDER_VALUES,
  RECORD_STATUS_VALUES,
  SEAT_STATUS_VALUES,
  Subcollections,
  TRIP_EVENT_TYPE_VALUES,
  TRIP_STATUS_VALUES,
  ROLE_VALUES,
  SEAT_CELL_TYPE_VALUES,
  USER_STATUS_VALUES,
  UniqueKeyKind,
  assertMinor,
  routeDefinition,
  seatLayoutDefinition,
  uniqueKeyId,
  type BusDoc,
  type CityDoc,
  type CommissionRuleDoc,
  type GeoPointLike,
  type OperatorDoc,
  type OperatorEmployeeDoc,
  type PlatformSettingsDoc,
  type RouteDoc,
  type ScheduleLockDoc,
  type SeatLayoutDoc,
  type StationDoc,
  type TimestampLike,
  type TripDoc,
  type TripEventDoc,
  type TripSeatDoc,
  type UniqueKeyDoc,
  type UserDoc,
} from '@bus-it/shared';
import { validateTripIntegrity } from './validate-trips.js';
import { FAKE_PHONE_REGEX, DEMO_EMAIL_DOMAIN, type SeedContext } from './support.js';

/** Compile-time conformance: schema output must be assignable to the shared document type. */
const conforms =
  <T>() =>
  <S extends z.ZodType<T>>(s: S): S =>
    s;

const tsSchema = z.custom<TimestampLike>(
  (v) =>
    typeof v === 'object' &&
    v !== null &&
    Number.isInteger((v as TimestampLike).seconds) &&
    Number.isInteger((v as TimestampLike).nanoseconds) &&
    typeof (v as TimestampLike).toMillis === 'function',
  'Expected a Timestamp-like value',
);
const geoSchema = z.custom<GeoPointLike>(
  (v) =>
    typeof v === 'object' &&
    v !== null &&
    Math.abs((v as GeoPointLike).latitude) <= 90 &&
    Math.abs((v as GeoPointLike).longitude) <= 180,
  'Expected a GeoPoint-like value',
);
const minor = z.number().refine((n) => {
  try {
    assertMinor(n);
    return true;
  } catch {
    return false;
  }
}, 'Expected non-negative integer minor units');
const str = z.string().min(1);
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/);
const audited = {
  schemaVersion: z.literal(1),
  createdAt: tsSchema,
  createdBy: str,
  updatedAt: tsSchema,
  updatedBy: str,
};

const roleEnum = z.enum(ROLE_VALUES);

const schemas = {
  [Collections.USERS]: conforms<UserDoc>()(
    z.strictObject({
      uid: str,
      role: roleEnum,
      operatorId: str.nullable(),
      status: z.enum(USER_STATUS_VALUES),
      displayName: str,
      phoneE164: phone.nullable(),
      email: z.email().nullable(),
      claimsVersion: z.number().int().min(1),
      permissionGrants: z.array(z.enum(PERMISSION_VALUES)),
      permissionRevokes: z.array(z.enum(PERMISSION_VALUES)),
      mfaEnrolled: z.boolean(),
      lastSeenAt: tsSchema.nullable(),
      ...audited,
    }),
  ),
  [Collections.OPERATORS]: conforms<OperatorDoc>()(
    z.strictObject({
      id: str,
      name: str,
      tradingName: str.nullable(),
      slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      registrationNumber: str,
      tpin: str.nullable(),
      roadServicePermitNumber: str.nullable(),
      contactEmail: z.email(),
      contactPhoneE164: phone,
      physicalAddress: str,
      logoPath: str.nullable(),
      status: z.enum(OPERATOR_STATUS_VALUES),
      statusReason: str.nullable(),
      approvedAt: tsSchema.nullable(),
      approvedBy: str.nullable(),
      activeCommissionRuleId: str.nullable(),
      settings: z.strictObject({
        bookingOpenDaysAhead: z.number().int().positive(),
        onlineBookingCloseMinutes: z.number().int().min(0),
        counterBookingCloseMinutes: z.number().int().min(0),
        supportPhoneE164: phone.nullable(),
      }),
      ...audited,
    }),
  ),
  [Collections.OPERATOR_EMPLOYEES]: conforms<OperatorEmployeeDoc>()(
    z.strictObject({
      uid: str,
      operatorId: str,
      role: roleEnum,
      displayName: str,
      employeeNumber: str.nullable(),
      phoneE164: phone.nullable(),
      email: z.email().nullable(),
      homeStationId: str.nullable(),
      status: z.enum(USER_STATUS_VALUES),
      deactivatedAt: tsSchema.nullable(),
      deactivatedBy: str.nullable(),
      deactivationReason: str.nullable(),
      ...audited,
      // OperatorEmployeeDoc extends TenantOwned: operatorId above.
    }),
  ),
  [Collections.CITIES]: conforms<CityDoc>()(
    z.strictObject({
      id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      name: str,
      province: str,
      countryCode: z.literal('ZM'),
      location: geoSchema,
      geohash: z.string().regex(/^[0-9b-hjkmnp-z]{9}$/),
      isPopular: z.boolean(),
      status: z.enum(RECORD_STATUS_VALUES),
      ...audited,
    }),
  ),
  [Collections.STATIONS]: conforms<StationDoc>()(
    z.strictObject({
      id: str,
      code: z.string().regex(/^[A-Z0-9-]{2,16}$/),
      name: str,
      cityId: str,
      operatorId: str.nullable(),
      address: str,
      location: geoSchema,
      geohash: z.string().regex(/^[0-9b-hjkmnp-z]{9}$/),
      isBoardingPoint: z.boolean(),
      isParcelCounter: z.boolean(),
      status: z.enum(RECORD_STATUS_VALUES),
      ...audited,
    }),
  ),
  [Collections.SEAT_LAYOUTS]: conforms<SeatLayoutDoc>()(
    z.strictObject({
      id: str,
      operatorId: str,
      name: str,
      version: z.number().int().min(1),
      previousLayoutId: str.nullable(),
      decks: z.number().int().min(1).max(2),
      rows: z.number().int().min(1),
      columns: z.number().int().min(1),
      cells: z.array(
        z.strictObject({
          row: z.number().int().min(0),
          col: z.number().int().min(0),
          deck: z.number().int().min(0).max(1),
          type: z.enum(SEAT_CELL_TYPE_VALUES),
          seatLabel: str.nullable(),
          isEmergencyExit: z.boolean(),
          isWindow: z.boolean(),
        }),
      ),
      seatLabels: z.array(str),
      seatCount: z.number().int().min(1).max(100),
      inUse: z.boolean(),
      status: z.enum(RECORD_STATUS_VALUES),
      ...audited,
    }),
  ),
  [Collections.BUSES]: conforms<BusDoc>()(
    z.strictObject({
      id: str,
      operatorId: str,
      registrationNumber: str,
      fleetNumber: str,
      make: str,
      model: str,
      year: z.number().int().min(1980).nullable(),
      seatingCapacity: z.number().int().min(1).max(100),
      seatLayoutId: str,
      busType: z.enum(BUS_TYPE_VALUES),
      amenities: z.array(z.enum(AMENITY_VALUES)),
      status: z.enum(BUS_STATUS_VALUES),
      defaultDriverUid: str.nullable(),
      defaultConductorUid: str.nullable(),
      photoPath: str.nullable(),
      ...audited,
    }),
  ),
  [Collections.ROUTES]: conforms<RouteDoc>()(
    z.strictObject({
      id: str,
      operatorId: str,
      code: str,
      name: str,
      originCityId: str,
      destinationCityId: str,
      stops: z.array(
        z.strictObject({
          stopId: str,
          seq: z.number().int().min(0),
          stationId: str,
          cityId: str,
          arrivalOffsetMinutes: z.number().int().min(0),
          departureOffsetMinutes: z.number().int().min(0),
          distanceFromOriginKm: z.number().min(0),
          allowBoarding: z.boolean(),
          allowAlighting: z.boolean(),
        }),
      ),
      stationIds: z.array(str),
      distanceKm: z.number().min(0),
      durationMinutes: z.number().int().min(1),
      fares: z.array(
        z.strictObject({ fromStopId: str, toStopId: str, amountMinor: minor.refine((n) => n > 0) }),
      ),
      currency: z.literal('ZMW'),
      status: z.enum(RECORD_STATUS_VALUES),
      ...audited,
    }),
  ),
  [Collections.COMMISSION_RULES]: conforms<CommissionRuleDoc>()(
    z.strictObject({
      id: str,
      operatorId: str,
      version: z.number().int().min(1),
      ticketPercentBp: z.number().int().min(0).max(10_000),
      bookingFeeMinor: minor,
      bookingFeeBorneBy: z.enum(BOOKING_FEE_BORNE_BY_VALUES),
      parcelPercentBp: z.number().int().min(0).max(10_000),
      parcelFixedFeeMinor: minor,
      exempt: z.boolean(),
      exemptRouteIds: z.array(str),
      effectiveFrom: tsSchema,
      effectiveTo: tsSchema.nullable(),
      supersededBy: str.nullable(),
      createdAt: tsSchema,
      createdBy: str,
      reason: str,
    }),
  ),
  [Collections.UNIQUE_KEYS]: conforms<UniqueKeyDoc>()(
    z.strictObject({
      kind: str,
      scope: str,
      value: str,
      ownerCollection: str,
      ownerId: str,
      operatorId: str.nullable(),
      createdAt: tsSchema,
    }),
  ),
  [Collections.TRIPS]: conforms<TripDoc>()(
    z.strictObject({
      id: str,
      operatorId: str,
      operatorName: str,
      operatorLogoPath: str.nullable(),
      routeId: str,
      routeCode: str,
      originCityId: str,
      destinationCityId: str,
      busId: str.nullable(),
      busRegistration: str.nullable(),
      busType: z.enum(BUS_TYPE_VALUES).nullable(),
      amenities: z.array(z.enum(AMENITY_VALUES)),
      seatLayoutId: z.string(),
      seatCapacity: z.number().int().min(0),
      departureAt: tsSchema,
      arrivalEta: tsSchema,
      serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      stops: z.array(
        z.strictObject({
          stopId: str,
          seq: z.number().int().min(0),
          stationId: str,
          cityId: str,
          arrivalOffsetMinutes: z.number().int().min(0),
          departureOffsetMinutes: z.number().int().min(0),
          distanceFromOriginKm: z.number().min(0),
          allowBoarding: z.boolean(),
          allowAlighting: z.boolean(),
          stationName: str,
          cityName: str,
          scheduledArrivalAt: tsSchema,
          scheduledDepartureAt: tsSchema,
        }),
      ),
      fares: z.array(z.strictObject({ fromStopId: str, toStopId: str, amountMinor: minor })),
      fromFareMinor: minor,
      currency: z.literal('ZMW'),
      driverUid: str.nullable(),
      conductorUid: str.nullable(),
      crewUids: z.array(str),
      status: z.enum(TRIP_STATUS_VALUES),
      isPublic: z.boolean(),
      bookingOpensAt: tsSchema,
      bookingClosesAt: tsSchema,
      seatsAvailable: z.number().int().min(0),
      seatsBooked: z.number().int().min(0),
      searchKeys: z.array(str),
      offlineScanner: z.null(),
      delayMinutes: z.number().int(),
      departedAt: tsSchema.nullable(),
      arrivedAt: tsSchema.nullable(),
      completedAt: tsSchema.nullable(),
      cancelledAt: tsSchema.nullable(),
      cancelReason: str.nullable(),
      ...audited,
    }),
  ),
  [`${Collections.TRIPS}/${Subcollections.TRIP_SEATS}`]: conforms<TripSeatDoc>()(
    z.strictObject({
      tripId: str,
      operatorId: str,
      seatLabel: str,
      row: z.number().int().min(0),
      col: z.number().int().min(0),
      deck: z.number().int().min(0).max(1),
      status: z.enum(SEAT_STATUS_VALUES),
      holdId: z.null(),
      holdExpiresAt: z.null(),
      bookingId: z.null(),
      ticketId: z.null(),
      blockedReason: z.null(),
      version: z.number().int().min(0),
      updatedAt: tsSchema,
    }),
  ),
  [`${Collections.TRIPS}/${Subcollections.TRIP_EVENTS}`]: conforms<TripEventDoc>()(
    z.strictObject({
      tripId: str,
      operatorId: str,
      type: z.enum(TRIP_EVENT_TYPE_VALUES),
      fromStatus: z.enum(TRIP_STATUS_VALUES).nullable(),
      toStatus: z.enum(TRIP_STATUS_VALUES).nullable(),
      actorUid: str,
      deviceId: str.nullable(),
      notes: str.nullable(),
      data: z.record(z.string(), z.unknown()),
      at: tsSchema,
    }),
  ),
  [Collections.SCHEDULE_LOCKS]: conforms<ScheduleLockDoc>()(
    z.strictObject({
      operatorId: str,
      resourceType: z.enum(['BUS', 'CREW']),
      resourceId: str,
      version: z.number().int().min(0),
      updatedAt: tsSchema,
    }),
  ),
  [Collections.CONFIG]: conforms<PlatformSettingsDoc>()(
    z.strictObject({
      appName: str,
      seatHoldMinutes: z.number().int().positive(),
      maxSeatsPerBooking: z.number().int().positive(),
      maxActiveHoldsPerUser: z.number().int().positive(),
      enabledPaymentProviders: z.array(z.enum(PAYMENT_PROVIDER_VALUES)),
      updatedAt: tsSchema,
      updatedBy: str,
    }),
  ),
} as const;

export interface ValidationReport {
  ok: boolean;
  errors: string[];
}

function walkStrings(value: unknown, visit: (key: string, v: string) => void, key = ''): void {
  if (typeof value === 'string') visit(key, value);
  else if (Array.isArray(value)) value.forEach((v) => walkStrings(v, visit, key));
  else if (value && typeof value === 'object' && !(value as { toMillis?: unknown }).toMillis) {
    for (const [k, v] of Object.entries(value)) walkStrings(v, visit, k);
  }
}

export function validatePlan(ctx: SeedContext): ValidationReport {
  const errors: string[] = [];
  const err = (m: string): void => void errors.push(m);

  const byKind = (kind: string): Array<{ path: string; data: Record<string, unknown> }> =>
    [...ctx.docs.values()].filter((d) => d.kind === kind);

  // 1. strict shape per doc
  for (const d of ctx.docs.values()) {
    const schema = (schemas as Record<string, z.ZodType | undefined>)[d.kind];
    if (!schema) {
      err(`${d.path}: no validator registered for kind "${d.kind}"`);
      continue;
    }
    const r = schema.safeParse(d.data);
    if (!r.success) {
      for (const issue of r.error.issues)
        err(`${d.path}: ${issue.path.join('.')}: ${issue.message}`);
    }
  }

  // config doc id check
  if (!ctx.docs.has(`${Collections.CONFIG}/platformSettings`))
    err('config/platformSettings missing');

  // 2. shared input schemas for layouts and routes
  for (const d of byKind(Collections.SEAT_LAYOUTS)) {
    const l = d.data as unknown as SeatLayoutDoc;
    const r = seatLayoutDefinition.safeParse({
      name: l.name,
      decks: l.decks,
      rows: l.rows,
      columns: l.columns,
      cells: l.cells,
    });
    if (!r.success)
      for (const i of r.error.issues)
        err(`${d.path}: shared layout schema: ${i.path.join('.')}: ${i.message}`);
    const labels = l.cells.filter((c) => c.type === 'SEAT').map((c) => c.seatLabel);
    if (labels.length !== l.seatCount || JSON.stringify(labels) !== JSON.stringify(l.seatLabels)) {
      err(`${d.path}: seatCount/seatLabels do not match cells`);
    }
  }
  for (const d of byKind(Collections.ROUTES)) {
    const rt = d.data as unknown as RouteDoc;
    const r = routeDefinition.safeParse({
      code: rt.code,
      name: rt.name,
      stops: rt.stops.map(({ seq: _seq, cityId: _cityId, ...s }) => s),
      fares: rt.fares,
    });
    if (!r.success)
      for (const i of r.error.issues)
        err(`${d.path}: shared route schema: ${i.path.join('.')}: ${i.message}`);
    rt.stops.forEach((s, i) => {
      if (s.seq !== i) err(`${d.path}: stop ${s.stopId} seq ${s.seq} != index ${i}`);
    });
    if (
      JSON.stringify([...rt.stationIds].sort()) !==
      JSON.stringify([...new Set(rt.stops.map((x) => x.stationId))].sort())
    ) {
      err(`${d.path}: stationIds do not match stops`);
    }
    const last = rt.stops[rt.stops.length - 1];
    if (rt.stops[0]?.cityId !== rt.originCityId || last?.cityId !== rt.destinationCityId) {
      err(`${d.path}: origin/destination city mismatch with stops`);
    }
    if (
      last &&
      (rt.distanceKm !== last.distanceFromOriginKm ||
        rt.durationMinutes !== last.arrivalOffsetMinutes)
    ) {
      err(`${d.path}: distanceKm/durationMinutes do not match last stop`);
    }
  }

  // 3. referential integrity
  const has = (kind: string, id: string): boolean => ctx.docs.has(`${kind}/${id}`);
  const data = <T>(kind: string, id: string): T | undefined =>
    ctx.docs.get(`${kind}/${id}`)?.data as T | undefined;

  for (const d of byKind(Collections.STATIONS)) {
    const s = d.data as unknown as StationDoc;
    if (!has(Collections.CITIES, s.cityId)) err(`${d.path}: unknown city ${s.cityId}`);
    if (s.operatorId && !has(Collections.OPERATORS, s.operatorId))
      err(`${d.path}: unknown operator`);
  }
  for (const d of byKind(Collections.OPERATORS)) {
    const o = d.data as unknown as OperatorDoc;
    if (o.activeCommissionRuleId && !has(Collections.COMMISSION_RULES, o.activeCommissionRuleId)) {
      err(`${d.path}: activeCommissionRuleId missing`);
    }
  }
  for (const d of byKind(Collections.SEAT_LAYOUTS)) {
    if (!has(Collections.OPERATORS, (d.data as unknown as SeatLayoutDoc).operatorId))
      err(`${d.path}: unknown operator`);
  }
  for (const d of byKind(Collections.BUSES)) {
    const b = d.data as unknown as BusDoc;
    const layout = data<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, b.seatLayoutId);
    if (!layout) err(`${d.path}: unknown layout ${b.seatLayoutId}`);
    else {
      if (layout.operatorId !== b.operatorId)
        err(`${d.path}: layout belongs to another operator (tenant leak)`);
      if (layout.seatCount !== b.seatingCapacity)
        err(`${d.path}: seatingCapacity != layout.seatCount`);
    }
    for (const uid of [b.defaultDriverUid, b.defaultConductorUid]) {
      if (!uid) continue;
      const e = data<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, uid);
      if (!e || e.operatorId !== b.operatorId)
        err(`${d.path}: default crew ${uid} missing or in another operator`);
    }
  }
  for (const d of byKind(Collections.ROUTES)) {
    const rt = d.data as unknown as RouteDoc;
    if (!has(Collections.OPERATORS, rt.operatorId)) err(`${d.path}: unknown operator`);
    for (const s of rt.stops) {
      const st = data<StationDoc>(Collections.STATIONS, s.stationId);
      if (!st) err(`${d.path}: unknown station ${s.stationId}`);
      else if (st.cityId !== s.cityId) err(`${d.path}: stop ${s.stopId} cityId != station city`);
      else if (st.operatorId && st.operatorId !== rt.operatorId)
        err(`${d.path}: uses another operator's station`);
    }
  }
  const authByUid = new Map(ctx.authUsers.map((u) => [u.uid, u]));
  if (authByUid.size !== ctx.authUsers.length) err('duplicate auth uid');
  for (const d of byKind(Collections.USERS)) {
    const u = d.data as unknown as UserDoc;
    const a = authByUid.get(u.uid);
    if (!a) {
      err(`${d.path}: no auth user`);
      continue;
    }
    if (u.role === 'CUSTOMER') {
      if (a.claims) err(`${d.path}: customers must have no claims`);
    } else if (
      !a.claims ||
      a.claims.role !== u.role ||
      a.claims.operatorId !== u.operatorId ||
      a.claims.cv !== u.claimsVersion
    ) {
      err(`${d.path}: claims {role, operatorId, cv} do not match users doc`);
    }
    if (!a.email && !a.phoneNumber) err(`${d.path}: auth user has no sign-in identifier`);
  }
  for (const a of ctx.authUsers) {
    if (!has(Collections.USERS, a.uid)) err(`auth user ${a.uid}: no users doc`);
  }
  for (const d of byKind(Collections.OPERATOR_EMPLOYEES)) {
    const e = d.data as unknown as OperatorEmployeeDoc;
    const u = data<UserDoc>(Collections.USERS, e.uid);
    if (!u || u.role !== e.role || u.operatorId !== e.operatorId)
      err(`${d.path}: users doc mismatch`);
    if (e.homeStationId && !has(Collections.STATIONS, e.homeStationId))
      err(`${d.path}: unknown home station`);
    if (!has(Collections.OPERATORS, e.operatorId)) err(`${d.path}: unknown operator`);
  }
  for (const role of ctx.live ? [] : ROLE_VALUES) {
    const present = [...ctx.docs.values()].some(
      (x) => x.kind === Collections.USERS && (x.data as unknown as UserDoc).role === role,
    );
    if (!present) err(`no user seeded for role ${role}`);
  }

  // unique keys <-> owners
  const keyDocs = byKind(Collections.UNIQUE_KEYS);
  const expected = new Map<string, string>(); // key id -> owner path
  const expectKey = (kind: UniqueKeyKind, scope: string, raw: string, ownerPath: string): void => {
    expected.set(uniqueKeyId(kind, scope, raw), ownerPath);
  };
  for (const d of byKind(Collections.OPERATORS)) {
    const o = d.data as unknown as OperatorDoc;
    expectKey(UniqueKeyKind.OPERATOR_SLUG, 'global', o.slug, d.path);
    expectKey(UniqueKeyKind.OPERATOR_REGISTRATION_NUMBER, 'global', o.registrationNumber, d.path);
  }
  for (const d of byKind(Collections.STATIONS)) {
    const s = d.data as unknown as StationDoc;
    expectKey(UniqueKeyKind.STATION_CODE, s.operatorId ?? 'global', s.code, d.path);
  }
  for (const d of byKind(Collections.BUSES)) {
    const b = d.data as unknown as BusDoc;
    expectKey(UniqueKeyKind.BUS_REGISTRATION, 'global', b.registrationNumber, d.path);
    expectKey(UniqueKeyKind.FLEET_NUMBER, b.operatorId, b.fleetNumber, d.path);
  }
  for (const d of byKind(Collections.ROUTES)) {
    const r = d.data as unknown as RouteDoc;
    expectKey(UniqueKeyKind.ROUTE_CODE, r.operatorId, r.code, d.path);
  }
  for (const d of byKind(Collections.OPERATOR_EMPLOYEES)) {
    const e = d.data as unknown as OperatorEmployeeDoc;
    if (e.employeeNumber)
      expectKey(UniqueKeyKind.EMPLOYEE_NUMBER, e.operatorId, e.employeeNumber, d.path);
  }
  const actual = new Map(
    keyDocs.map((k) => [
      k.path.slice(Collections.UNIQUE_KEYS.length + 1),
      k.data as unknown as UniqueKeyDoc,
    ]),
  );
  for (const [id, ownerPath] of expected) {
    const k = actual.get(id);
    if (!k) err(`uniqueKeys/${id}: missing for ${ownerPath}`);
    else if (`${k.ownerCollection}/${k.ownerId}` !== ownerPath)
      err(`uniqueKeys/${id}: points at ${k.ownerCollection}/${k.ownerId}, expected ${ownerPath}`);
  }
  for (const id of actual.keys())
    if (!expected.has(id)) err(`uniqueKeys/${id}: orphan key (no owner expected)`);

  // schedule locks <-> buses + crew
  const expectedLocks = new Set<string>();
  for (const d of byKind(Collections.BUSES))
    expectedLocks.add(`BUS__${(d.data as unknown as BusDoc).id}`);
  for (const d of byKind(Collections.OPERATOR_EMPLOYEES)) {
    const e = d.data as unknown as OperatorEmployeeDoc;
    if (e.role === 'DRIVER' || e.role === 'CONDUCTOR') expectedLocks.add(`CREW__${e.uid}`);
  }
  const actualLocks = new Set(
    byKind(Collections.SCHEDULE_LOCKS).map((l) =>
      l.path.slice(Collections.SCHEDULE_LOCKS.length + 1),
    ),
  );
  for (const id of expectedLocks) if (!actualLocks.has(id)) err(`scheduleLocks/${id}: missing`);
  for (const id of actualLocks) if (!expectedLocks.has(id)) err(`scheduleLocks/${id}: orphan`);
  for (const l of byKind(Collections.SCHEDULE_LOCKS)) {
    const lock = l.data as unknown as ScheduleLockDoc;
    if (l.path !== `${Collections.SCHEDULE_LOCKS}/${lock.resourceType}__${lock.resourceId}`)
      err(`${l.path}: id does not match resource`);
  }

  validateTripIntegrity(ctx, err);

  // 4. synthetic-data guards
  const phones = new Set<string>();
  for (const d of ctx.docs.values()) {
    walkStrings(d.data, (key, v) => {
      if (/phone|msisdn/i.test(key) && !FAKE_PHONE_REGEX.test(v))
        err(`${d.path}: ${key} "${v}" is not a reserved fake number`);
      if (key === 'phoneE164') phones.add(v);
      if (/email/i.test(key) && !v.endsWith(`@${DEMO_EMAIL_DOMAIN}`))
        err(`${d.path}: ${key} "${v}" is not a demo address`);
    });
  }
  for (const a of ctx.authUsers) {
    if (a.phoneNumber && !FAKE_PHONE_REGEX.test(a.phoneNumber))
      err(`auth ${a.uid}: not a fake number`);
    if (a.email && !a.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`))
      err(`auth ${a.uid}: not a demo email`);
  }
  // sign-in phone numbers must be unique across Auth users
  const authPhones = ctx.authUsers.map((a) => a.phoneNumber).filter((p): p is string => !!p);
  if (new Set(authPhones).size !== authPhones.length) err('duplicate auth phone numbers');
  const authEmails = ctx.authUsers.map((a) => a.email).filter((p): p is string => !!p);
  if (new Set(authEmails).size !== authEmails.length) err('duplicate auth emails');

  return { ok: errors.length === 0, errors };
}
