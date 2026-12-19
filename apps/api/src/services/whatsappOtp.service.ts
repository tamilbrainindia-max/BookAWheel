import crypto from 'crypto';
import { env } from '../config/env';
import { redis } from '../config/redis';

const OTP_TTL_SEC = 300; // 5 minutes
const COOLDOWN_SEC = 30; // 30s resend cooldown
const MAX_ATTEMPTS = 5;

function hashOtp(phone: string, otp: string): string {
  return crypto
    .createHash('sha256')
    .update(`${phone}:${otp}:${env.OTP_SECRET}`)
    .digest('hex');
}

function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

/**
 * Sends an Authentication OTP via Meta WhatsApp Cloud API (v21.0) when configured,
 * or falls back cleanly to dev mock mode (₹0) when credentials are empty.
 */
async function deliverWhatsAppOtp(phone: string, otp: string): Promise<'whatsapp' | 'mock'> {
  if (!env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_ACCESS_TOKEN) {
    if (env.NODE_ENV !== 'development') {
      const err = new Error(
        'WhatsApp OTP login is currently unavailable. Please sign in with your PIN.'
      ) as Error & { status?: number };
      err.status = 503;
      throw err;
    }
    console.log(`[WhatsApp OTP Mock] Phone: ${phone} | Login OTP: ${otp}`);
    return 'mock';
  }

  const to = normalizeIndianPhone(phone);
  const res = await fetch(
    `https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: env.WHATSAPP_OTP_TEMPLATE_NAME,
          language: { code: 'en_US' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: otp }],
            },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: otp }],
            },
          ],
        },
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    console.error('[WhatsApp OTP] Meta API delivery failed:', errText);
    const err = new Error('Failed to send WhatsApp OTP. Please try again.') as Error & {
      status?: number;
    };
    err.status = 502;
    throw err;
  }

  return 'whatsapp';
}

export async function requestLoginOtp(phone: string): Promise<{
  channel: 'whatsapp' | 'mock';
  expiresInSec: number;
  devOtp?: string;
}> {
  const cooldownKey = `otp:cooldown:${phone}`;
  const inCooldown = await redis.exists(cooldownKey);
  if (inCooldown) {
    const err = new Error('Please wait 30 seconds before requesting another OTP') as Error & {
      status?: number;
    };
    err.status = 429;
    throw err;
  }

  const otp = String(crypto.randomInt(100000, 999999));
  const otpKey = `otp:login:${phone}`;

  await redis.hset(otpKey, {
    hash: hashOtp(phone, otp),
    attempts: '0',
  });
  await redis.expire(otpKey, OTP_TTL_SEC);
  await redis.set(cooldownKey, '1', 'EX', COOLDOWN_SEC);

  const channel = await deliverWhatsAppOtp(phone, otp);
  return {
    channel,
    expiresInSec: OTP_TTL_SEC,
    ...(channel === 'mock' && env.NODE_ENV === 'development' ? { devOtp: otp } : {}),
  };
}

export async function verifyLoginOtp(phone: string, otp: string): Promise<void> {
  const otpKey = `otp:login:${phone}`;
  const stored = await redis.hgetall(otpKey);

  if (!stored || !stored.hash) {
    const err = new Error('OTP expired or not requested') as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  const attempts = Number(stored.attempts || '0');
  if (attempts >= MAX_ATTEMPTS) {
    await redis.del(otpKey);
    const err = new Error('Too many wrong OTP attempts. Please request a new OTP.') as Error & {
      status?: number;
    };
    err.status = 429;
    throw err;
  }

  if (hashOtp(phone, otp) !== stored.hash) {
    await redis.hincrby(otpKey, 'attempts', 1);
    const err = new Error('Invalid OTP code') as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  // Valid OTP -> consume immediately (one-time use)
  await redis.del(otpKey);
}
