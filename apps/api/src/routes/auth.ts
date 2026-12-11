import { Router } from 'express';
import crypto from 'node:crypto';
import { SignupSchema, LoginSchema, type UserDTO } from '@tracedocs/shared';
import { getDb } from '../db/schema.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { AUTH_COOKIE_NAME, signSessionToken } from '../auth/jwt.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/middleware.js';

const router = Router();

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: string;
}

function toUserDTO(row: Pick<UserRow, 'id' | 'email' | 'name' | 'created_at'>): UserDTO {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
  };
}

function setAuthCookie(res: import('express').Response, token: string): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

router.post('/signup', async (req, res) => {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid signup payload' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const passwordHash = hashPassword(parsed.data.password);

  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, email, parsed.data.name, passwordHash, createdAt);

  const token = await signSessionToken({ sub: id, email, name: parsed.data.name });
  setAuthCookie(res, token);

  res.status(201).json({
    user: toUserDTO({ id, email, name: parsed.data.name, created_at: createdAt }),
    token,
  });
});

router.post('/login', async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();

  const user = db
    .prepare('SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?')
    .get(email) as UserRow | undefined;

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const token = await signSessionToken({ sub: user.id, email: user.email, name: user.name });
  setAuthCookie(res, token);

  res.json({
    user: toUserDTO(user),
    token,
  });
});

router.post('/logout', (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const user = db
    .prepare('SELECT id, email, name, created_at FROM users WHERE id = ?')
    .get(req.user!.sub) as Omit<UserRow, 'password_hash'> | undefined;

  if (!user) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }

  res.json({ user: toUserDTO(user) });
});

export default router;
