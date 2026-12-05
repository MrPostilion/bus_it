import { GeoPoint, Timestamp } from 'firebase-admin/firestore';
import { GeoPt, Ts } from './support.js';

/** Converts planned values (Ts, GeoPt) to Firestore types, recursively. */
export function toFirestore(value: unknown): unknown {
  if (value instanceof Ts) return Timestamp.fromMillis(value.ms);
  if (value instanceof GeoPt) return new GeoPoint(value.latitude, value.longitude);
  if (Array.isArray(value)) return value.map(toFirestore);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toFirestore(v)]));
  }
  return value;
}
