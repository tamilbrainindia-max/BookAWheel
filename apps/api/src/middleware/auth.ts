import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@bookawheel/shared';
import { env } from '../config/env';
import { pool } from '../config/db';

export interface AuthPayload {
  userId: string;
  role: UserRole;
  phone: string;
  tokenVersion?: number;
}

/**
 * Normalizes Indian phone numbers to a single canonical 10-digit format
 * (e.g. "+91 90000-00001", "919000000001", "09000000001" -> "9000000001").
 */
export function normalizeIndianPhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (cleaned.startsWith('+91') && cleaned.length === 13) return cleaned.slice(3);
  if (cleaned.startsWith('91') && cleaned.length === 12) return cleaned.slice(2);
  if (cleaned.startsWith('0') && cleaned.length === 11) return cleaned.slice(1);
  return cleaned;
}

export function isValidIndianPhone(normalized: string): boolean {
  return /^\d{10}$/.test(normalized);
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): AuthPayload {
  return jwt.verify(token, env.JWT_SECRET) as AuthPayload;
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid authorization token' });
    return;
  }
  try {
    const payload = verifyToken(header.slice(7));
    const userRes = await pool.query(`SELECT is_active, role, token_version FROM users WHERE id = $1`, [
      payload.userId,
    ]);
    const row = userRes.rows[0];
    if (!row || !row.is_active) {
      res.status(401).json({ error: 'Account is suspended or deleted. Please contact support.' });
      return;
    }
    if (Number(row.token_version ?? 1) !== Number(payload.tokenVersion ?? 1)) {
      res.status(401).json({ error: 'Session invalidated. Please sign in again.' });
      return;
    }
    req.user = { ...payload, role: row.role as UserRole, tokenVersion: Number(row.token_version ?? 1) };
    next();
  } catch {
    res.status(401).json({ error: 'Token expired or invalid' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}
