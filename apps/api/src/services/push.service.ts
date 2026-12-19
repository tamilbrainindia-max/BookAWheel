import crypto from 'crypto';
import { pool } from '../config/db';
import { env } from '../config/env';

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getFcmAccessToken(): Promise<string | null> {
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    return null;
  }
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: env.FIREBASE_CLIENT_EMAIL,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );

  const signingInput = `${header}.${claim}`;
  const privateKey = env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n');
  const signature = base64Url(
    crypto.createSign('RSA-SHA256').update(signingInput).sign(privateKey)
  );
  const jwtAssertion = `${signingInput}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwtAssertion,
    }),
  });

  if (!tokenRes.ok) {
    console.error('[FCM] Failed to fetch OAuth token:', await tokenRes.text());
    return null;
  }

  const data = (await tokenRes.json()) as { access_token: string; expires_in: number };
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return cachedAccessToken.token;
}

export interface PushPayload {
  fcmToken?: string | null;
  title: string;
  body: string;
  data?: Record<string, string>;
}

/**
 * 100% Free Firebase Cloud Messaging (FCM HTTP v1).
 * Automatically sends real push notifications once FIREBASE_* env vars are set;
 * logs cleanly in dev/mock mode when unconfigured.
 */
export async function sendPushNotification(payload: PushPayload): Promise<'fcm' | 'mock'> {
  if (!payload.fcmToken) {
    console.log(`[Push Mock - No Device Token] ${payload.title}: ${payload.body}`);
    return 'mock';
  }

  const accessToken = await getFcmAccessToken();
  if (!accessToken) {
    console.log(
      `[Push Mock - Firebase Not Configured] To: ${payload.fcmToken.slice(0, 12)}... | ${payload.title}: ${payload.body}`
    );
    return 'mock';
  }

  try {
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: payload.fcmToken,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data: payload.data ?? {},
            android: { priority: 'high' },
          },
        }),
      }
    );
    if (!res.ok) {
      console.error('[FCM] Delivery failed:', await res.text());
      return 'mock';
    }
    return 'fcm';
  } catch (err) {
    console.error('[FCM] Network error:', err);
    return 'mock';
  }
}

/** Looks up a user's device token and sends a push. Never throws, so it is safe to call without await. */
export async function sendPushToUser(
  userId: string,
  payload: Omit<PushPayload, 'fcmToken'>
): Promise<void> {
  try {
    const res = await pool.query(`SELECT fcm_token FROM users WHERE id = $1`, [userId]);
    const fcmToken = res.rows[0]?.fcm_token;
    if (fcmToken) await sendPushNotification({ ...payload, fcmToken });
  } catch (err) {
    console.error('[FCM] sendPushToUser failed:', err);
  }
}
