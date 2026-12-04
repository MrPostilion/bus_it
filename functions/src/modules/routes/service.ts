/**
 * Routes module service: cities, stations, routes (with stops and ngwee fares).
 * Tenant always from AuthContext; platform staff pass targetOperatorId (cross-tenant, audited).
 */
import {
  AppErrorCode,
  Collections,
  encodeGeohash,
  RecordStatus,
  UniqueKeyKind,
  type CityDoc,
  type CreateRouteInput,
  type CreateStationInput,
  type RouteDoc,
  type SetRouteStatusInput,
  type StationDoc,
  type UpdateRouteInput,
  type UpdateStationInput,
  type UpsertCityInput,
} from '@bus-it/shared';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import {
  assertOperatorActive,
  assertUniquesFree,
  audit,
  createUniques,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  releaseUniques,
  uniqueScope,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';
import { geoValue, type Tx } from '../../lib/store.js';
import { buildRouteStops, routeSummary } from './route-builder.js';

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

// ---------------------------------------------------------------- cities (platform)

export async function upsertCity(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpsertCityInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  if (!actor.isPlatform) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Cities are managed by the platform');
  }
  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const existing = await tx.get<CityDoc>(Collections.CITIES, input.id);
    const doc: CityDoc = {
      id: input.id,
      name: input.name,
      province: input.province,
      countryCode: input.countryCode,
      location: geoValue(input.location),
      geohash: encodeGeohash(input.location),
      isPopular: input.isPopular,
      status: input.status,
      schemaVersion: 1,
      createdAt: existing?.createdAt ?? now,
      createdBy: existing?.createdBy ?? actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    };
    tx.set(Collections.CITIES, input.id, asDoc(doc));
    audit(tx, ctx, {
      action: existing ? 'routes.updateCity' : 'routes.createCity',
      resourceType: 'city',
      resourceId: input.id,
      operatorId: null,
      before: existing
        ? { name: existing.name, isPopular: existing.isPopular, status: existing.status }
        : null,
      after: { name: input.name, isPopular: input.isPopular, status: input.status },
    });
    return { id: input.id };
  });
}

// ---------------------------------------------------------------- stations

export const stationUnique = (
  operatorId: string | null,
  stationId: string,
  code: string,
): UniqueSpec => ({
  kind: UniqueKeyKind.STATION_CODE,
  scope: uniqueScope(operatorId),
  value: code,
  ownerCollection: Collections.STATIONS,
  ownerId: stationId,
  operatorId,
  conflict: AppErrorCode.DUPLICATE_CODE,
  label: 'Station code',
});

export async function createStation(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateStationInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  let owner: string | null;
  let crossTenant = false;
  if (input.shared) {
    if (!actor.isPlatform) {
      throw new AppError(
        AppErrorCode.PERMISSION_DENIED,
        'Only platform staff create shared stations',
      );
    }
    if (input.targetOperatorId) {
      throw new AppError(
        AppErrorCode.VALIDATION_FAILED,
        'Shared stations have no operator',
        undefined,
        {
          targetOperatorId: ['Not allowed with shared'],
        },
      );
    }
    owner = null;
  } else {
    const scope = requireTenant(actor, input.targetOperatorId);
    owner = scope.operatorId;
    crossTenant = scope.crossTenant;
  }
  const id = deps.newId();

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    if (owner) assertOperatorActive(await loadOperator(tx, owner));
    const city = await tx.get<CityDoc>(Collections.CITIES, input.cityId);
    if (!city || city.status !== RecordStatus.ACTIVE) throw notFound('City');
    const uniques = [stationUnique(owner, id, input.code)];
    await assertUniquesFree(tx, uniques);

    const doc: StationDoc = {
      id,
      code: input.code,
      name: input.name,
      cityId: input.cityId,
      operatorId: owner,
      address: input.address,
      location: geoValue(input.location),
      geohash: encodeGeohash(input.location),
      isBoardingPoint: input.isBoardingPoint,
      isParcelCounter: input.isParcelCounter,
      status: RecordStatus.ACTIVE,
      schemaVersion: 1,
      createdAt: now,
      createdBy: actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    };
    tx.create(Collections.STATIONS, id, asDoc(doc));
    createUniques(tx, now, uniques);
    audit(tx, ctx, {
      action: 'routes.createStation',
      resourceType: 'station',
      resourceId: id,
      operatorId: owner,
      crossTenant,
      after: { code: input.code, name: input.name, cityId: input.cityId, shared: owner === null },
    });
    return { id };
  });
}

export async function updateStation(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateStationInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const station = await tx.get<StationDoc>(Collections.STATIONS, input.stationId);
    if (!station) throw notFound('Station');
    let crossTenant = false;
    if (station.operatorId === null) {
      // Shared terminus: public, so a distinct error is fine; only the platform edits it.
      if (!actor.isPlatform) {
        throw new AppError(
          AppErrorCode.PERMISSION_DENIED,
          'Shared stations are managed by the platform',
        );
      }
      if (input.targetOperatorId) throw notFound('Station');
    } else {
      const scope = requireTenant(actor, input.targetOperatorId);
      if (station.operatorId !== scope.operatorId) throw notFound('Station');
      crossTenant = scope.crossTenant;
      assertOperatorActive(await loadOperator(tx, scope.operatorId));
    }

    const deactivating =
      input.status === RecordStatus.INACTIVE && station.status === RecordStatus.ACTIVE;
    if (deactivating) {
      const routes = await tx.query<RouteDoc>(
        Collections.ROUTES,
        [
          { field: 'stationIds', op: 'array-contains', value: station.id },
          { field: 'status', op: '==', value: RecordStatus.ACTIVE },
        ],
        1,
      );
      if (routes.length > 0) {
        throw new AppError(AppErrorCode.RESOURCE_IN_USE, 'Station is used by active routes');
      }
    }
    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.address !== undefined) patch.address = input.address;
    if (input.location !== undefined) {
      patch.location = geoValue(input.location);
      patch.geohash = encodeGeohash(input.location);
    }
    if (input.isBoardingPoint !== undefined) patch.isBoardingPoint = input.isBoardingPoint;
    if (input.isParcelCounter !== undefined) patch.isParcelCounter = input.isParcelCounter;
    if (input.status !== undefined) patch.status = input.status;
    tx.update(Collections.STATIONS, station.id, { ...patch, updatedAt: now, updatedBy: actor.uid });
    audit(tx, ctx, {
      action: 'routes.updateStation',
      resourceType: 'station',
      resourceId: station.id,
      operatorId: station.operatorId,
      crossTenant: crossTenant || (actor.isPlatform && station.operatorId !== null),
      before: {
        name: station.name,
        status: station.status,
        isBoardingPoint: station.isBoardingPoint,
      },
      after: {
        name: input.name ?? station.name,
        status: input.status ?? station.status,
        ...(input.isBoardingPoint !== undefined ? { isBoardingPoint: input.isBoardingPoint } : {}),
      },
    });
    return { id: station.id };
  });
}

// ---------------------------------------------------------------- routes

export const routeUnique = (operatorId: string, routeId: string, code: string): UniqueSpec => ({
  kind: UniqueKeyKind.ROUTE_CODE,
  scope: operatorId,
  value: code,
  ownerCollection: Collections.ROUTES,
  ownerId: routeId,
  operatorId,
  conflict: AppErrorCode.DUPLICATE_CODE,
  label: 'Route code',
});

async function loadStations(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, StationDoc | null>> {
  const out = new Map<string, StationDoc | null>();
  for (const id of new Set(ids)) out.set(id, await tx.get<StationDoc>(Collections.STATIONS, id));
  return out;
}

export async function createRoute(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateRouteInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const id = deps.newId();
  const def = input.route;

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const stations = await loadStations(
      tx,
      def.stops.map((s) => s.stationId),
    );
    const built = buildRouteStops(def, stations, scope.operatorId);
    const uniques = [routeUnique(scope.operatorId, id, def.code)];
    await assertUniquesFree(tx, uniques);

    const doc: RouteDoc = {
      id,
      operatorId: scope.operatorId,
      code: def.code,
      name: def.name,
      originCityId: built.originCityId,
      destinationCityId: built.destinationCityId,
      stops: built.stops,
      stationIds: built.stationIds,
      distanceKm: built.distanceKm,
      durationMinutes: built.durationMinutes,
      fares: def.fares.map((f) => ({ ...f })),
      currency: 'ZMW',
      status: RecordStatus.ACTIVE,
      schemaVersion: 1,
      createdAt: now,
      createdBy: actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    };
    tx.create(Collections.ROUTES, id, asDoc(doc));
    createUniques(tx, now, uniques);
    audit(tx, ctx, {
      action: 'routes.createRoute',
      resourceType: 'route',
      resourceId: id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      after: routeSummary(doc),
    });
    return { id };
  });
}

export async function updateRoute(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateRouteInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const def = input.route;

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const route = await getTenantDoc<RouteDoc>(
      tx,
      Collections.ROUTES,
      input.routeId,
      scope.operatorId,
      'Route',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const stations = await loadStations(
      tx,
      def.stops.map((s) => s.stationId),
    );
    const built = buildRouteStops(def, stations, scope.operatorId);
    const newKey = routeUnique(scope.operatorId, route.id, def.code);
    const oldKey = routeUnique(scope.operatorId, route.id, route.code);
    const codeChanged = newKey.value !== oldKey.value && def.code !== route.code;
    if (codeChanged) await assertUniquesFree(tx, [newKey], route.id);

    const patch = {
      code: def.code,
      name: def.name,
      originCityId: built.originCityId,
      destinationCityId: built.destinationCityId,
      stops: built.stops,
      stationIds: built.stationIds,
      distanceKm: built.distanceKm,
      durationMinutes: built.durationMinutes,
      fares: def.fares.map((f) => ({ ...f })),
      updatedAt: now,
      updatedBy: actor.uid,
    };
    if (codeChanged) {
      releaseUniques(tx, [oldKey]);
      createUniques(tx, now, [newKey]);
    }
    tx.update(Collections.ROUTES, route.id, patch);
    audit(tx, ctx, {
      action: 'routes.updateRoute',
      resourceType: 'route',
      resourceId: route.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: routeSummary(route),
      after: routeSummary({ ...route, ...patch }),
    });
    return { id: route.id };
  });
}

export async function setRouteStatus(
  deps: Deps,
  ctx: ServiceCtx,
  input: SetRouteStatusInput,
): Promise<{ id: string; status: RecordStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const route = await getTenantDoc<RouteDoc>(
      tx,
      Collections.ROUTES,
      input.routeId,
      scope.operatorId,
      'Route',
    );
    if (route.status === input.status) return { id: route.id, status: route.status };
    tx.update(Collections.ROUTES, route.id, {
      status: input.status,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'routes.setRouteStatus',
      resourceType: 'route',
      resourceId: route.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: route.status },
      after: { status: input.status },
      reason: input.reason,
    });
    return { id: route.id, status: input.status };
  });
}
