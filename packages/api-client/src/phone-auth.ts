'use client';
import * as React from 'react';
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { toApiError, type ApiError } from './errors';
import { getFirebase } from './firebase';

/**
 * Guest checkout sign-in: Firebase phone OTP (Identity Platform). This is Firebase Auth, not a
 * Firestore write, so it is allowed from the client. The verified phone on the resulting ID token
 * is what `bookings-createBooking` and `bookings-lookupBooking` compare against.
 */

/**
 * Normalises Zambian mobile numbers typed by customers to E.164:
 * "0971234567" / "971234567" / "260971234567" / "+260 971 234 567" -> "+260971234567".
 * Returns null when the input cannot be a Zambian mobile.
 */
export function normaliseZambianPhone(input: string): string | null {
  const digits = input.replace(/[^\d+]/g, '');
  const withoutPlus = digits.startsWith('+') ? digits.slice(1) : digits;
  let national: string;
  if (withoutPlus.startsWith('260')) national = withoutPlus.slice(3);
  else if (withoutPlus.startsWith('0')) national = withoutPlus.slice(1);
  else national = withoutPlus;
  if (!/^(7[5-7]|9[5-7])\d{7}$/.test(national)) return null;
  return `+260${national}`;
}

export type PhoneOtpStep = 'idle' | 'sending' | 'code-sent' | 'verifying' | 'signed-in';

export interface PhoneOtpSignIn {
  step: PhoneOtpStep;
  phone: string | null;
  error: ApiError | null;
  /** Sends the SMS code. Resolves true when the code was sent. */
  send(phone: string): Promise<boolean>;
  /** Confirms the 6-digit code. Resolves the signed-in user, or null on failure. */
  confirm(code: string): Promise<User | null>;
  reset(): void;
}

/**
 * Phone OTP sign-in hook. The reCAPTCHA container must exist in the DOM with `containerId`
 * (an empty div is enough; the verifier is invisible). Emulator runs accept any number and the
 * code 123456.
 */
export function usePhoneOtpSignIn(containerId = 'recaptcha-container'): PhoneOtpSignIn {
  const [step, setStep] = React.useState<PhoneOtpStep>('idle');
  const [phone, setPhone] = React.useState<string | null>(null);
  const [error, setError] = React.useState<ApiError | null>(null);
  const confirmation = React.useRef<ConfirmationResult | null>(null);
  const verifier = React.useRef<RecaptchaVerifier | null>(null);

  const reset = React.useCallback(() => {
    confirmation.current = null;
    setStep('idle');
    setPhone(null);
    setError(null);
  }, []);

  const send = React.useCallback(
    async (rawPhone: string): Promise<boolean> => {
      setError(null);
      const e164 = normaliseZambianPhone(rawPhone);
      if (!e164) {
        setError(toApiError({ code: 'auth/invalid-phone-number' }));
        return false;
      }
      setStep('sending');
      try {
        const { auth } = getFirebase();
        verifier.current ??= new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
        confirmation.current = await signInWithPhoneNumber(auth, e164, verifier.current);
        setPhone(e164);
        setStep('code-sent');
        return true;
      } catch (e) {
        setError(toApiError(e));
        setStep('idle');
        verifier.current?.clear();
        verifier.current = null;
        return false;
      }
    },
    [containerId],
  );

  const confirm = React.useCallback(async (code: string): Promise<User | null> => {
    if (!confirmation.current) {
      setError(toApiError({ code: 'auth/invalid-verification-code' }));
      return null;
    }
    setError(null);
    setStep('verifying');
    try {
      const credential = await confirmation.current.confirm(code);
      setStep('signed-in');
      return credential.user;
    } catch (e) {
      setError(toApiError(e));
      setStep('code-sent');
      return null;
    }
  }, []);

  return { step, phone, error, send, confirm, reset };
}
