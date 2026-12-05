/** Cloud Storage adapter for rendered documents (ticket PDFs, parcel labels). */
import { getStorage } from 'firebase-admin/storage';
import { getApps, initializeApp } from 'firebase-admin/app';
import type { StoragePort } from './service-kit.js';

const bucketName = (): string | undefined => process.env.STORAGE_BUCKET;

function bucket() {
  const app = getApps()[0] ?? initializeApp();
  return getStorage(app).bucket(bucketName());
}

export function firebaseStorage(): StoragePort {
  return {
    async putObject(path, bytes, contentType) {
      await bucket()
        .file(path)
        .save(Buffer.from(bytes), {
          resumable: false,
          contentType,
          metadata: { cacheControl: 'private, max-age=0' },
        });
    },
    async signedUrl(path, expiresAtMs) {
      const [url] = await bucket().file(path).getSignedUrl({
        action: 'read',
        expires: expiresAtMs,
      });
      return url;
    },
  };
}
