/**
 * Port over Firebase Auth admin operations used by tenancy/employee services, so services
 * can be unit-tested with a fake. Claims are set ONLY here (docs/adr/0005): {role, operatorId?, cv}.
 */
import type { BusItClaims } from '@bus-it/shared';
import { adminAuth } from './firebase.js';

export interface AuthUserInfo {
  uid: string;
  /** Role claim currently on the account, if any (anything but undefined/CUSTOMER = staff). */
  roleClaim: string | null;
  disabled: boolean;
}

export interface AuthAdmin {
  getUserByEmail(email: string): Promise<AuthUserInfo | null>;
  getUserByPhone(phoneE164: string): Promise<AuthUserInfo | null>;
  createUser(params: {
    email?: string;
    phoneE164?: string;
    displayName: string;
  }): Promise<{ uid: string }>;
  setClaims(uid: string, claims: BusItClaims): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
  setDisabled(uid: string, disabled: boolean): Promise<void>;
  /** Password-setup/reset link for email sign-in users; null if it cannot be generated. */
  passwordSetupLink(email: string): Promise<string | null>;
}

function info(u: {
  uid: string;
  customClaims?: Record<string, unknown> | undefined;
  disabled: boolean;
}): AuthUserInfo {
  const role = u.customClaims?.role;
  return { uid: u.uid, roleClaim: typeof role === 'string' ? role : null, disabled: u.disabled };
}

function isNotFound(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === 'auth/user-not-found';
}

export function firebaseAuthAdmin(): AuthAdmin {
  return {
    async getUserByEmail(email) {
      try {
        return info(await adminAuth().getUserByEmail(email));
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },
    async getUserByPhone(phone) {
      try {
        return info(await adminAuth().getUserByPhoneNumber(phone));
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },
    async createUser(p) {
      const u = await adminAuth().createUser({
        displayName: p.displayName,
        ...(p.email ? { email: p.email, emailVerified: false } : {}),
        ...(p.phoneE164 ? { phoneNumber: p.phoneE164 } : {}),
      });
      return { uid: u.uid };
    },
    async setClaims(uid, claims) {
      await adminAuth().setCustomUserClaims(uid, { ...claims });
    },
    async revokeRefreshTokens(uid) {
      await adminAuth().revokeRefreshTokens(uid);
    },
    async setDisabled(uid, disabled) {
      await adminAuth().updateUser(uid, { disabled });
    },
    async passwordSetupLink(email) {
      try {
        return await adminAuth().generatePasswordResetLink(email);
      } catch {
        return null;
      }
    },
  };
}
