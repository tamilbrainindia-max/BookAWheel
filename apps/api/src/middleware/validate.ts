import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

export const latSchema = z.number().min(-90).max(90);
export const lngSchema = z.number().min(-180).max(180);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** router.param() handler: refuses malformed IDs before they reach the database. */
export function requireUuidParam(
  _req: Request,
  res: Response,
  next: NextFunction,
  value: string
): void {
  if (!UUID_PATTERN.test(value)) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  next();
}
