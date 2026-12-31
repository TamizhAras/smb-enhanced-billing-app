import express from 'express';
import { UserService } from '../services/UserService.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const router = express.Router();
const userService = new UserService();

const accessSecret = () => process.env.JWT_SECRET || 'devsecret';
const refreshSecret = () => process.env.JWT_REFRESH_SECRET || `${accessSecret()}:refresh`;
const accessExpiresIn = () => process.env.JWT_EXPIRES_IN || '8h';
const refreshExpiresIn = () => process.env.JWT_REFRESH_EXPIRES_IN || '30d';
const loginFailures = new Map();
const loginRateWindowMs = () => Number(process.env.AUTH_LOGIN_RATE_WINDOW_MS || 15 * 60 * 1000);
const loginRateLimit = () => Number(process.env.AUTH_LOGIN_RATE_LIMIT || 5);

function loginRateKey(req, username) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return `${ip}|${String(username || '').trim().toLowerCase()}`;
}

function pruneLoginFailures(now = Date.now()) {
  for (const [key, entry] of loginFailures) {
    if (entry.resetAt <= now) loginFailures.delete(key);
  }
}

function blockedLogin(req, username) {
  const now = Date.now();
  pruneLoginFailures(now);
  const entry = loginFailures.get(loginRateKey(req, username));
  if (!entry || entry.count < loginRateLimit()) return null;
  return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
}

function noteLoginFailure(req, username) {
  const now = Date.now();
  const key = loginRateKey(req, username);
  const existing = loginFailures.get(key);
  const entry = existing && existing.resetAt > now
    ? existing
    : { count: 0, resetAt: now + loginRateWindowMs() };
  entry.count += 1;
  loginFailures.set(key, entry);
}

function clearLoginFailures(req, username) {
  loginFailures.delete(loginRateKey(req, username));
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    name: user.name,
    tenantId: user.tenant_id ?? user.tenantId,
    branchId: user.branch_id ?? user.branchId,
    role: user.role
  };
}

function issueAccessToken(user) {
  return jwt.sign(
    {
      id: user.id,
      sub: user.id,
      email: user.email,
      name: user.name,
      tenantId: user.tenant_id ?? user.tenantId,
      branchId: user.branch_id ?? user.branchId,
      role: user.role,
      type: 'access'
    },
    accessSecret(),
    { expiresIn: accessExpiresIn() }
  );
}

function issueRefreshToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      tenantId: user.tenant_id ?? user.tenantId,
      type: 'refresh'
    },
    refreshSecret(),
    { expiresIn: refreshExpiresIn() }
  );
}

// Login endpoint
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    const retryAfter = blockedLogin(req, username);
    if (retryAfter) {
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
    }
    const user = await userService.getUserByUsername(username);
    if (!user) {
      noteLoginFailure(req, username);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    if (user.status === 'inactive') {
      noteLoginFailure(req, username);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      noteLoginFailure(req, username);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    clearLoginFailures(req, username);
    res.json({
      token: issueAccessToken(user),
      refreshToken: issueRefreshToken(user),
      expiresIn: accessExpiresIn(),
      user: publicUser(user)
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Exchange a refresh token for a fresh access token. Refresh tokens are
// signed with a separate secret and cannot be used as bearer access tokens.
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body || {};
    if (!refreshToken || typeof refreshToken !== 'string') {
      return res.status(401).json({ error: 'Refresh token required' });
    }

    const payload = jwt.verify(refreshToken, refreshSecret());
    if (payload.type !== 'refresh' || !payload.sub) {
      return res.status(403).json({ error: 'Invalid refresh token' });
    }

    const user = await userService.getUserById(payload.sub, payload.tenantId);
    if (!user || user.status === 'inactive') {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    return res.json({
      token: issueAccessToken(user),
      refreshToken: issueRefreshToken(user),
      expiresIn: accessExpiresIn(),
      user: publicUser(user)
    });
  } catch (error) {
    if (error?.name === 'TokenExpiredError' || error?.name === 'JsonWebTokenError') {
      return res.status(403).json({ error: 'Invalid refresh token' });
    }
    console.error('Refresh token error:', error);
    return res.status(500).json({ error: 'Refresh failed' });
  }
});

export default router;
