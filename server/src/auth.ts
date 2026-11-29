/**
 * Demo-grade auth: PINs hashed with scrypt, random bearer tokens held in memory.
 * Production would add accounts with OTP, HTTPS-only cookies and persistent sessions
 * (see LIMITATIONS.md).
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HOUR, MINUTE } from './time.ts';

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('base64url');
  const hash = scryptSync(pin, salt, 32).toString('base64url');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = scryptSync(pin, salt, expected.length);
  return timingSafeEqual(expected, actual);
}

/** PINs are 4 to 8 digits: easy for a family member, rate-limited at login. */
export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export type Session = { role: 'admin' } | { role: 'caregiver'; caregiverId: number; name: string };

const SESSION_TTL = 12 * HOUR;

export class Sessions {
  private tokens = new Map<string, Session & { expires: number }>();

  create(session: Session): string {
    const token = randomBytes(24).toString('base64url');
    this.tokens.set(token, { ...session, expires: Date.now() + SESSION_TTL });
    return token;
  }

  get(token: string | undefined): Session | null {
    if (!token) return null;
    const s = this.tokens.get(token);
    if (!s) return null;
    if (s.expires < Date.now()) {
      this.tokens.delete(token);
      return null;
    }
    return s;
  }

  revoke(token: string): void {
    this.tokens.delete(token);
  }

  /** Log a caregiver out everywhere (after a PIN reset, deactivation or deletion). */
  revokeCaregiver(caregiverId: number): void {
    for (const [t, s] of this.tokens) if (s.role === 'caregiver' && s.caregiverId === caregiverId) this.tokens.delete(t);
  }
}

/** Five wrong tries per key (IP) per 15 minutes. */
export class LoginLimiter {
  private failures = new Map<string, { count: number; until: number }>();

  blocked(key: string): boolean {
    const f = this.failures.get(key);
    return !!f && f.until > Date.now() && f.count >= 5;
  }

  fail(key: string): void {
    const now = Date.now();
    const f = this.failures.get(key);
    this.failures.set(key, f && f.until > now ? { count: f.count + 1, until: f.until } : { count: 1, until: now + 15 * MINUTE });
  }

  succeed(key: string): void {
    this.failures.delete(key);
  }
}

/** Label used in the audit log. */
export function actorOf(s: Session): string {
  return s.role === 'admin' ? 'admin' : `caregiver:${s.caregiverId} ${s.name}`;
}
