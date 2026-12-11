import type { Request, Response, NextFunction } from 'express';
import { AUTH_COOKIE_NAME, verifySessionToken, type SessionClaims } from './jwt.js';

export interface AuthenticatedRequest extends Request {
  user?: SessionClaims;
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return token;
  }

  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }

  return null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const claims = await verifySessionToken(token);
  if (!claims) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  req.user = claims;
  next();
}
