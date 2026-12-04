/** firebase-admin initialisation (idempotent). Import db()/adminAuth() from here only. */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export { FieldValue, Timestamp, GeoPoint } from 'firebase-admin/firestore';
export type { Transaction, WriteBatch, DocumentReference } from 'firebase-admin/firestore';

let firestore: Firestore | undefined;

function app() {
  return getApps()[0] ?? initializeApp();
}

export function db(): Firestore {
  if (!firestore) {
    firestore = getFirestore(app());
    firestore.settings({ ignoreUndefinedProperties: true });
  }
  return firestore;
}

export function adminAuth(): Auth {
  return getAuth(app());
}
