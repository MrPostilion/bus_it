/** Small helpers over the compat Firestore/Storage instances returned by RulesTestContext. */
import type { RulesTestContext } from '@firebase/rules-unit-testing';

export type Db = ReturnType<RulesTestContext['firestore']>;
type CollectionRef = ReturnType<Db['collection']>;
export type Query = ReturnType<CollectionRef['where']>;
export type Filter = readonly [field: string, value: unknown];

export function getDoc(ctx: RulesTestContext, path: string): Promise<unknown> {
  return ctx.firestore().doc(path).get();
}

/** Equality-filtered list query; mirrors what clients are allowed to run (see firestore.rules). */
export function listDocs(
  ctx: RulesTestContext,
  collectionPath: string,
  filters: readonly Filter[] = [],
): Promise<unknown> {
  let q: Query = ctx.firestore().collection(collectionPath);
  for (const [field, value] of filters) q = q.where(field, '==', value);
  return q.get();
}

export function setDoc(
  ctx: RulesTestContext,
  path: string,
  data: Record<string, unknown>,
): Promise<unknown> {
  return ctx.firestore().doc(path).set(data);
}

export function updateDoc(
  ctx: RulesTestContext,
  path: string,
  data: Record<string, unknown>,
): Promise<unknown> {
  return ctx.firestore().doc(path).update(data);
}

export function deleteDoc(ctx: RulesTestContext, path: string): Promise<unknown> {
  return ctx.firestore().doc(path).delete();
}

/** Parent collection path of a document path. */
export function parentOf(docPath: string): string {
  return docPath.split('/').slice(0, -1).join('/');
}

/** Sibling doc path with a new id (for create attempts). */
export function siblingOf(docPath: string, id = 'client_created'): string {
  return `${parentOf(docPath)}/${id}`;
}

// ------------------------------------------------------------------ storage

export interface UploadMeta {
  contentType?: string;
  customMetadata?: Record<string, string>;
}

export function upload(
  ctx: RulesTestContext,
  path: string,
  bytes: Uint8Array,
  meta: UploadMeta,
): Promise<unknown> {
  const task = ctx.storage().ref(path).put(bytes, meta);
  return new Promise((resolve, reject) => {
    task.then(resolve, reject);
  });
}

export function readMeta(ctx: RulesTestContext, path: string): Promise<unknown> {
  return ctx.storage().ref(path).getMetadata();
}

export function removeObject(ctx: RulesTestContext, path: string): Promise<unknown> {
  return ctx.storage().ref(path).delete();
}

export const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(7);
