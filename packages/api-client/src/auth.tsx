'use client';
import * as React from 'react';
import {
  getMultiFactorResolver,
  multiFactor,
  onIdTokenChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  TotpMultiFactorGenerator,
  type MultiFactorResolver,
  type TotpSecret,
  type User,
} from 'firebase/auth';
import {
  Permission,
  requiresMfa,
  ROLE_VALUES,
  type GetMyProfileOutput,
  type Role,
} from '@bus-it/shared';
import { callCallable } from './call';
import { APP_NAME, REQUIRE_STAFF_MFA } from './config';
import { toApiError, type ApiError } from './errors';
import { getFirebase } from './firebase';

export interface MfaState {
  /** The user has at least one enrolled second factor. */
  enrolled: boolean;
  /** The current ID token was issued after a second-factor sign-in (`sign_in_second_factor`). */
  verified: boolean;
  /** The role requires TOTP MFA (platform roles, OPERATOR_ADMIN, OPERATOR_MANAGER). */
  required: boolean;
}

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

export interface AuthState {
  status: AuthStatus;
  user: User | null;
  /** From the ID token custom claims (set only by backend functions). Null for no claim / customer. */
  role: Role | null;
  operatorId: string | null;
  mfa: MfaState;
  /** From auth-getMyProfile; null until loaded (or when MFA is still pending). */
  profile: GetMyProfileOutput | null;
  profileError: ApiError | null;
  /** Set when Firebase web config is missing/invalid (see .env.example). */
  configError?: string;
}

export type SignInResult =
  { kind: 'signed-in' } | { kind: 'mfa-challenge'; resolver: MultiFactorResolver };

export interface AuthContextValue extends AuthState {
  signIn(email: string, password: string): Promise<SignInResult>;
  /** Completes a TOTP challenge started by signIn(). */
  completeMfaSignIn(resolver: MultiFactorResolver, code: string): Promise<void>;
  signOut(): Promise<void>;
  /** Force-refreshes the ID token and re-reads claims and profile. */
  refresh(): Promise<void>;
  has(permission: Permission): boolean;
}

const EMPTY_MFA: MfaState = { enrolled: false, verified: false, required: false };

const INITIAL: AuthState = {
  status: 'loading',
  user: null,
  role: null,
  operatorId: null,
  mfa: EMPTY_MFA,
  profile: null,
  profileError: null,
};

const AuthContext = React.createContext<AuthContextValue | null>(null);

function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLE_VALUES as readonly string[]).includes(v);
}

async function readState(user: User): Promise<AuthState> {
  const token = await user.getIdTokenResult();
  const claims = token.claims;
  const role = isRole(claims.role) ? claims.role : null;
  const operatorId = typeof claims.operatorId === 'string' ? claims.operatorId : null;
  const firebaseClaim = claims.firebase as { sign_in_second_factor?: string } | undefined;
  const verified = firebaseClaim?.sign_in_second_factor === 'totp';
  const required = REQUIRE_STAFF_MFA && role !== null && requiresMfa(role);
  const mfa: MfaState = {
    enrolled: multiFactor(user).enrolledFactors.length > 0,
    verified,
    required,
  };
  let profile: GetMyProfileOutput | null = null;
  let profileError: ApiError | null = null;
  // Staff calls are rejected server-side without a verified second factor, so only fetch when
  // MFA is satisfied (or not required for this role / environment).
  if (role && (!required || verified)) {
    try {
      profile = await callCallable('auth-getMyProfile', {});
    } catch (e) {
      profileError = toApiError(e);
    }
  }
  return { status: 'signedIn', user, role, operatorId, mfa, profile, profileError };
}

/** Provides the signed-in user, claims-derived role/operatorId, MFA state and profile. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<AuthState>(INITIAL);

  React.useEffect(() => {
    let cancelled = false;
    let auth;
    try {
      auth = getFirebase().auth;
    } catch (e) {
      setState({ ...INITIAL, status: 'signedOut', configError: (e as Error).message });
      return;
    }
    const unsubscribe = onIdTokenChanged(auth, (user) => {
      if (!user) {
        setState({ ...INITIAL, status: 'signedOut' });
        return;
      }
      void readState(user).then(
        (s) => {
          if (!cancelled) setState(s);
        },
        () => {
          if (!cancelled) setState({ ...INITIAL, status: 'signedOut' });
        },
      );
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const value = React.useMemo<AuthContextValue>(() => {
    const permissions = new Set<string>(state.profile?.permissions ?? []);
    return {
      ...state,
      async signIn(email, password) {
        const { auth } = getFirebase();
        try {
          await signInWithEmailAndPassword(auth, email, password);
          return { kind: 'signed-in' };
        } catch (e) {
          if ((e as { code?: string }).code === 'auth/multi-factor-auth-required') {
            return { kind: 'mfa-challenge', resolver: getMultiFactorResolver(auth, e as never) };
          }
          throw e;
        }
      },
      async completeMfaSignIn(resolver, code) {
        const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
        if (!hint) throw new Error('No authenticator app is enrolled for this account.');
        const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code);
        await resolver.resolveSignIn(assertion);
      },
      async signOut() {
        await fbSignOut(getFirebase().auth);
      },
      async refresh() {
        const user = getFirebase().auth.currentUser;
        if (!user) return;
        await user.getIdToken(true);
        setState(await readState(user));
      },
      has: (p) => permissions.has(p),
    };
  }, [state]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** True when the signed-in user's effective permissions include `permission`. */
export function useCan(permission: Permission): boolean {
  return useAuth().has(permission);
}

export type GuardDecision =
  'loading' | 'signed-out' | 'forbidden' | 'mfa-enrol' | 'profile-error' | 'inactive' | 'ok';

/**
 * Route guard decision. `allowedRoles` are the roles permitted in the app; anything else
 * (customers, crew, other tenants' roles) is `forbidden`. Roles needing MFA without a verified
 * second factor are sent to enrolment (or must sign in again to complete the challenge).
 */
export function useGuardDecision(allowedRoles: readonly Role[]): GuardDecision {
  const a = useAuth();
  if (a.status === 'loading') return 'loading';
  if (a.status === 'signedOut') return 'signed-out';
  if (!a.role || !allowedRoles.includes(a.role)) return 'forbidden';
  if (a.mfa.required && !a.mfa.verified) return 'mfa-enrol';
  if (a.profileError) {
    return a.profileError.code === 'ACCOUNT_INACTIVE' ? 'inactive' : 'profile-error';
  }
  if (!a.profile) return 'loading';
  if (a.profile.status !== 'ACTIVE') return 'inactive';
  return 'ok';
}

// ---------------------------------------------------------------- TOTP enrolment

export interface TotpEnrolment {
  secret: TotpSecret;
  /** otpauth:// URI for QR rendering. */
  otpauthUrl: string;
  /** Base32 key for manual entry in an authenticator app. */
  secretKey: string;
}

/**
 * Step 1 of TOTP enrolment. Firebase requires a verified email address for MFA enrolment
 * (error `auth/unverified-email`); use `sendVerificationEmail` and retry.
 */
export async function startTotpEnrolment(user: User): Promise<TotpEnrolment> {
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  const account = user.email ?? user.uid;
  return {
    secret,
    otpauthUrl: secret.generateQrCodeUrl(account, APP_NAME),
    secretKey: secret.secretKey,
  };
}

/** Step 2: confirm with a code from the authenticator app. */
export async function finishTotpEnrolment(
  user: User,
  secret: TotpSecret,
  code: string,
  displayName = 'Authenticator app',
): Promise<void> {
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, code);
  await multiFactor(user).enroll(assertion, displayName);
  await user.getIdToken(true);
}

export async function sendVerificationEmail(user: User): Promise<void> {
  await sendEmailVerification(user);
}

/** Friendly text for Firebase Auth SDK errors (sign-in and MFA). */
export function authErrorMessage(error: unknown): string {
  const code = (error as { code?: string } | null)?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Email or password is incorrect.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact your administrator.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'We could not reach the server. Check your connection and try again.';
    case 'auth/invalid-verification-code':
      return 'That code is not correct. Check your authenticator app and try again.';
    case 'auth/code-expired':
      return 'That code has expired. Enter the current code from your authenticator app.';
    case 'auth/unverified-email':
      return 'Verify your email address first (we can send you a link), then set up two-step verification.';
    case 'auth/requires-recent-login':
      return 'For security, please sign in again and retry.';
    case 'auth/second-factor-already-in-use':
      return 'An authenticator app is already enrolled for this account.';
    case 'auth/invalid-phone-number':
    case 'auth/missing-phone-number':
      return 'Enter a Zambian mobile number, for example 0971234567.';
    case 'auth/quota-exceeded':
      return 'Too many codes requested for this number. Please wait and try again later.';
    case 'auth/captcha-check-failed':
      return 'The security check failed. Reload the page and try again.';
    case 'auth/invalid-verification-id':
      return 'That verification has expired. Request a new code.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

// Re-export so apps do not import the Permission constants from two places.
export { Permission };
