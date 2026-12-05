/**
 * Document paths that are not top-level collections: subcollections and the
 * `scheduleLocks` doc ids (docs/adr/0019).
 *
 * The `Store`/`Tx` ports take a collection *path*, so a subcollection is addressed as
 * `trips/{tripId}/seats` (an odd number of slash-separated segments, which the Firestore
 * adapter accepts as a CollectionReference). Never build these strings at call sites.
 */
import { Collections, Subcollections } from '@bus-it/shared';

/** trips/{tripId}/seats — authoritative seat inventory (docs/adr/0003). */
export const tripSeatsPath = (tripId: string): string =>
  `${Collections.TRIPS}/${tripId}/${Subcollections.TRIP_SEATS}`;

/** trips/{tripId}/tripEvents — immutable trip timeline. */
export const tripEventsPath = (tripId: string): string =>
  `${Collections.TRIPS}/${tripId}/${Subcollections.TRIP_EVENTS}`;

/** trips/{tripId}/boardingEvents — immutable scan log (docs/adr/0017). */
export const tripBoardingEventsPath = (tripId: string): string =>
  `${Collections.TRIPS}/${tripId}/${Subcollections.BOARDING_EVENTS}`;

/** tripLocations/{tripId}/history — immutable GPS fixes, TTL-expired (Week 4). */
export const tripLocationHistoryPath = (tripId: string): string =>
  `${Collections.TRIP_LOCATIONS}/${tripId}/${Subcollections.LOCATION_HISTORY}`;

/** parcels/{parcelId}/parcelEvents — immutable parcel timeline (Week 5). */
export const parcelEventsPath = (parcelId: string): string =>
  `${Collections.PARCELS}/${parcelId}/${Subcollections.PARCEL_EVENTS}`;

export type ScheduleResourceType = 'BUS' | 'CREW';

/** scheduleLocks/{BUS|CREW}__{resourceId}. */
export const scheduleLockId = (type: ScheduleResourceType, resourceId: string): string =>
  `${type}__${resourceId}`;
