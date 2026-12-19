import { redis } from '../config/redis';

export const MAX_PIN_ATTEMPTS = 8;
export const PIN_LOCK_WINDOW_SEC = 15 * 60;

function attemptsKey(phone: string): string {
  return `login:attempts:${phone}`;
}

/**
 * Counts a sign-in attempt for this phone number BEFORE the PIN is checked, so a burst of
 * parallel guesses cannot slip past the limit. Counting is per account, not per IP address.
 * Fails open if Redis is down (the per-IP login limit still applies).
 */
export async function registerLoginAttempt(
  phone: string
): Promise<{ locked: false } | { locked: true; retryAfterSec: number }> {
  const key = attemptsKey(phone);
  try {
    const res = await redis
      .multi()
      .set(key, '0', 'EX', PIN_LOCK_WINDOW_SEC, 'NX')
      .incr(key)
      .ttl(key)
      .exec();
    const attempts = Number(res?.[1]?.[1] ?? 0);
    const ttl = Number(res?.[2]?.[1] ?? PIN_LOCK_WINDOW_SEC);
    if (attempts > MAX_PIN_ATTEMPTS) {
      return { locked: true, retryAfterSec: ttl > 0 ? ttl : PIN_LOCK_WINDOW_SEC };
    }
  } catch (err) {
    console.error('[Login Guard] Redis unavailable:', (err as Error).message);
  }
  return { locked: false };
}

/** Call after a correct PIN, or after support resets the PIN. */
export async function clearLoginAttempts(phone: string): Promise<void> {
  await redis.del(attemptsKey(phone)).catch(() => null);
}

/** Rejects PINs an attacker would try first: 0000, 1111, 1234, 4321, 123456... */
export function isWeakPin(pin: string): boolean {
  const p = pin.trim();
  if (!/^\d+$/.test(p)) return false;
  const steps = new Set<number>();
  for (let i = 1; i < p.length; i += 1) steps.add(Number(p[i]) - Number(p[i - 1]));
  return steps.size === 1 && [0, 1, -1].includes([...steps][0]);
}

export const WEAK_PIN_MESSAGE =
  'This PIN is too easy to guess. Avoid repeated or sequential numbers such as 1111 or 1234.';
