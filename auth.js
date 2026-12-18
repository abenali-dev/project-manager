// Single-user authentication: scrypt password check, HMAC-signed session cookie,
// per-IP login throttle, Origin check for state-changing requests, security headers.
const crypto = require('crypto');

const MAX_AGE = 30 * 24 * 60 * 60;     // absolute session lifetime in seconds; never renewed
const WINDOW_MS = 15 * 60 * 1000;      // failed-login window per IP
const MAX_FAILS = 5;                   // failures per IP per window before 429
const BODY_LIMIT = 2 * 1024 * 1024;    // request body cap in bytes

const cfg = { user: '', hash: '', secret: '', trustProxy: false };
const fails = new Map();    // ip -> [failure timestamps ms]
const revoked = new Map();  // session id -> expiry ms (logged-out sessions still inside their lifetime)

const mac = data => crypto.createHmac('sha256', cfg.secret).update(data).digest('base64url');
const sha = s => crypto.createHash('sha256').update(String(s)).digest();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return ['scrypt', '16384', '8', '1', salt.toString('base64url'), key.toString('base64url')].join('$');
}

function verifyHash(pw, stored) {
  const [alg, N, r, p, s, k] = String(stored).split('$');
  if (alg !== 'scrypt' || !k) return false;
  const want = Buffer.from(k, 'base64url');
  const got = crypto.scryptSync(String(pw), Buffer.from(s, 'base64url'), want.length, { N: +N, r: +r, p: +p });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// Reads configuration once at start. Throws when required settings are missing, so the server refuses to start.
function configure(env) {
  cfg.user = env.APP_USER || '';
  if (!cfg.user) throw new Error('APP_USER is not set');
  cfg.secret = env.SESSION_SECRET || '';
  if (cfg.secret.length < 32) throw new Error('SESSION_SECRET is not set or is shorter than 32 characters');
  cfg.hash = env.APP_PASSWORD_HASH || (env.APP_PASSWORD ? hashPassword(env.APP_PASSWORD) : '');
  if (!cfg.hash) throw new Error('APP_PASSWORD_HASH (or APP_PASSWORD) is not set');
  cfg.trustProxy = env.TRUST_PROXY === '1';
}

// Secure cookies only when the request really arrived over HTTPS (directly or via the trusted Railway proxy).
function isSecure(req) {
  if (req.socket.encrypted) return true;
  return cfg.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

const cookieName = req => (isSecure(req) ? '__Host-pm_session' : 'pm_session');

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Client IP. X-Forwarded-For is read only when TRUST_PROXY=1; Railway appends the address it saw as the last entry.
function clientIp(req) {
  if (cfg.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + mac(body);
}

function issue() {
  const now = Math.floor(Date.now() / 1000);
  return sign({ u: cfg.user, iat: now, exp: now + MAX_AGE, j: crypto.randomBytes(16).toString('base64url') });
}

// Returns {u, j, exp} for a valid, unexpired, not-logged-out session, else null.
function session(req) {
  const t = cookies(req)[cookieName(req)];
  if (!t) return null;
  const [body, sig] = t.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  const now = Date.now() / 1000;
  if (p.u !== cfg.user || !(p.exp > now) || p.exp - p.iat > MAX_AGE) return null;
  if (revoked.has(p.j)) return null;
  return { u: p.u, j: p.j, exp: p.exp };
}

function setCookie(req, res, value, maxAge) {
  const parts = [`${cookieName(req)}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (isSecure(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// State-changing requests must come from this same host. Cross-site pages send a different Origin.
function originOk(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const o = req.headers.origin;
  if (!o) return false;
  let host;
  try { host = new URL(o).host; } catch { return false; }
  const hosts = [req.headers.host];
  if (cfg.trustProxy && req.headers['x-forwarded-host']) hosts.push(String(req.headers['x-forwarded-host']).split(',')[0].trim());
  return hosts.includes(host);
}

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

// Seconds to wait before this IP may try again, or 0. Limits only the address that failed, never all users.
function throttle(ip) {
  const now = Date.now();
  const list = (fails.get(ip) || []).filter(t => now - t < WINDOW_MS);
  fails.set(ip, list);
  return list.length >= MAX_FAILS ? Math.ceil((list[0] + WINDOW_MS - now) / 1000) : 0;
}

function login(req, res, b) {
  const ip = clientIp(req);
  const wait = throttle(ip);
  if (wait) { res.setHeader('Retry-After', String(wait)); return json(res, 429, { error: 'too many attempts, try again later' }); }
  const u = crypto.timingSafeEqual(sha(b && typeof b.username === 'string' ? b.username : ''), sha(cfg.user));
  const p = verifyHash(b && typeof b.password === 'string' ? b.password : '', cfg.hash);
  if (!(u && p)) {
    fails.set(ip, [...(fails.get(ip) || []), Date.now()]);
    return json(res, 401, { error: 'invalid username or password' });
  }
  fails.delete(ip);
  setCookie(req, res, issue(), MAX_AGE); // always a fresh session id at login (no fixation)
  json(res, 200, { ok: true });
}

function logout(req, res) {
  const s = session(req);
  if (s) revoked.set(s.j, s.exp * 1000);
  for (const [j, t] of revoked) if (t < Date.now()) revoked.delete(j);
  setCookie(req, res, '', 0); // clears this browser's cookie only
  json(res, 200, { ok: true });
}

function setHeaders(req, res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  if (isSecure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  if (req.url.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
}

module.exports = {
  configure, hashPassword, verifyHash, issue, sign, session, originOk, login, logout,
  setHeaders, setCookie, isSecure, cookieName, clientIp, throttle, BODY_LIMIT, MAX_AGE,
};
