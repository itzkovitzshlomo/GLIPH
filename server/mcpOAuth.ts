import crypto from 'crypto';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import type { McpWorkspaceSnapshot } from './mcpTypes.ts';

const ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const AUTH_CODE_TTL_MS = 60 * 1000; // 60 seconds
const PENDING_AUTH_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CLIENTS = 500;
const MAX_PENDING_AUTHS = 500;
const MAX_AUTH_CODES = 500;
const MAX_TOKENS = 1000;
const DEFAULT_SCOPE = 'glyphcraft:read glyphcraft:write';

interface RegisteredClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

interface PendingAuthorization {
  csrfToken: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  expiresAt: number;
}

interface AuthorizationCodeRecord {
  code: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  expiresAt: number;
}

interface TokenRecord {
  token: string;
  clientId: string;
  scope: string;
  expiresAt: number;
}

interface RefreshTokenRecord {
  token: string;
  clientId: string;
  scope: string;
  accessToken: string;
  expiresAt: number;
}

const TRUSTED_HOST_SUFFIXES = ['claude.ai', 'claude.com', 'anthropic.com'];
const SAFE_HOST_PATTERN = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$|^\[[0-9a-fA-F:]+\](?::\d{1,5})?$/;
const PKCE_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'ascii').digest('base64url');
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeIp(ip: string | undefined): string {
  return (ip || '').trim().toLowerCase();
}

export function isLoopbackIp(ip: string | undefined): boolean {
  const normalized = normalizeIp(ip);
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  );
}

/**
 * Returns true only for direct local loopback requests that were NOT forwarded through a reverse proxy.
 */
export function isDirectLoopbackRequest(req: Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers['forwarded']) {
    return false;
  }
  const remoteIp = req.socket?.remoteAddress || req.ip;
  return isLoopbackIp(remoteIp);
}

export function resolvePublicOrigin(req: Request): string {
  const rawProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto =
    rawProto === 'https' || rawProto === 'http'
      ? rawProto
      : req.protocol === 'https'
        ? 'https'
        : 'http';

  const rawForwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const fallbackHost = String(req.get('host') || '127.0.0.1:3000').trim();
  const host = SAFE_HOST_PATTERN.test(rawForwardedHost)
    ? rawForwardedHost
    : SAFE_HOST_PATTERN.test(fallbackHost)
      ? fallbackHost
      : '127.0.0.1:3000';

  return `${proto}://${host}`;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

export function isValidRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hash) return false;
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    }
    return false;
  } catch {
    return false;
  }
}

export function isAllowedCorsOrigin(origin: string | undefined, serverOrigin: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.origin === serverOrigin) return true;
    if (parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return TRUSTED_HOST_SUFFIXES.some(
      (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function isSameOriginOrLoopback(req: Request): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    const serverOrigin = resolvePublicOrigin(req);
    return origin === serverOrigin;
  }
  return isDirectLoopbackRequest(req);
}

function pruneMap<K, V extends { expiresAt?: number; createdAt?: number }>(
  map: Map<K, V>,
  maxSize: number,
  now: number
): void {
  for (const [key, val] of map) {
    if (typeof val.expiresAt === 'number' && val.expiresAt <= now) {
      map.delete(key);
    }
  }
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export class McpOAuthManager {
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly pendingAuths = new Map<string, PendingAuthorization>();
  private readonly authCodes = new Map<string, AuthorizationCodeRecord>();
  private readonly accessTokens = new Map<string, TokenRecord>();
  private readonly refreshTokens = new Map<string, RefreshTokenRecord>();
  private onChange?: () => void;

  setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  private notifyChange(): void {
    try {
      this.onChange?.();
    } catch {
      // ignore listener errors
    }
  }

  private pruneAll(now = Date.now()): void {
    pruneMap(this.clients, MAX_CLIENTS, now);
    pruneMap(this.pendingAuths, MAX_PENDING_AUTHS, now);
    pruneMap(this.authCodes, MAX_AUTH_CODES, now);
    pruneMap(this.accessTokens, MAX_TOKENS, now);
    pruneMap(this.refreshTokens, MAX_TOKENS, now);
  }

  registerClient(input: {
    client_name?: unknown;
    redirect_uris?: unknown;
  }): { client_id: string; client_name: string; redirect_uris: string[]; token_endpoint_auth_method: string; grant_types: string[]; response_types: string[]; client_id_issued_at: number } {
    const rawUris = input.redirect_uris;
    if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10) {
      throw new Error('redirect_uris must be a non-empty array of valid HTTPS or loopback URIs.');
    }
    const validUris: string[] = [];
    for (const u of rawUris) {
      if (!isValidRedirectUri(u)) {
        throw new Error('Invalid redirect_uri: only HTTPS or localhost loopback HTTP URIs are permitted.');
      }
      const trimmed = u.trim();
      if (!validUris.includes(trimmed)) validUris.push(trimmed);
    }

    const rawName = typeof input.client_name === 'string' ? input.client_name.trim() : '';
    const clientName = (rawName || 'Claude Connector').slice(0, 80);
    const clientId = `gc_${randomToken(18)}`;
    const now = Date.now();

    this.clients.set(clientId, {
      clientId,
      clientName,
      redirectUris: validUris,
      createdAt: now,
    });
    this.pruneAll(now);

    return {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: validUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_id_issued_at: Math.floor(now / 1000),
    };
  }

  getClient(clientId: string): RegisteredClient | null {
    return this.clients.get(clientId) ?? null;
  }

  createPendingAuthorization(params: {
    clientId: string;
    redirectUri: string;
    state: string;
    scope: string;
    codeChallenge: string;
    codeChallengeMethod: string;
  }): PendingAuthorization {
    const client = this.clients.get(params.clientId);
    if (!client) {
      throw new Error('Unknown client_id.');
    }
    if (!client.redirectUris.includes(params.redirectUri) || !isValidRedirectUri(params.redirectUri)) {
      throw new Error('redirect_uri is not registered for this client.');
    }
    if (params.codeChallengeMethod !== 'S256' || !PKCE_PATTERN.test(params.codeChallenge)) {
      throw new Error('PKCE S256 code_challenge is required.');
    }

    const now = Date.now();
    const csrfToken = randomToken(32);
    const record: PendingAuthorization = {
      csrfToken,
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri: params.redirectUri,
      state: params.state.slice(0, 512),
      scope: (params.scope || DEFAULT_SCOPE).slice(0, 200),
      codeChallenge: params.codeChallenge,
      codeChallengeMethod: 'S256',
      expiresAt: now + PENDING_AUTH_TTL_MS,
    };

    this.pendingAuths.set(csrfToken, record);
    this.pruneAll(now);
    return record;
  }

  consumePendingAuthorization(csrfToken: string): PendingAuthorization | null {
    if (!csrfToken) return null;
    const record = this.pendingAuths.get(csrfToken);
    if (!record) return null;
    this.pendingAuths.delete(csrfToken);
    if (record.expiresAt <= Date.now()) return null;
    return record;
  }

  issueAuthorizationCode(pending: PendingAuthorization): string {
    const now = Date.now();
    const code = randomToken(24);
    this.authCodes.set(code, {
      code,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      scope: pending.scope,
      codeChallenge: pending.codeChallenge,
      codeChallengeMethod: 'S256',
      expiresAt: now + AUTH_CODE_TTL_MS,
    });
    this.pruneAll(now);
    return code;
  }

  exchangeAuthorizationCode(params: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }): { access_token: string; token_type: string; expires_in: number; refresh_token: string; scope: string } {
    const now = Date.now();
    this.pruneAll(now);

    const record = this.authCodes.get(params.code);
    if (!record) {
      throw new Error('Invalid or expired authorization code.');
    }
    // Single-use code: consume immediately before checking remaining fields.
    this.authCodes.delete(params.code);

    if (record.expiresAt <= now) {
      throw new Error('Authorization code has expired.');
    }
    if (params.clientId && record.clientId !== params.clientId) {
      throw new Error('client_id mismatch.');
    }
    if (params.redirectUri && record.redirectUri !== params.redirectUri) {
      throw new Error('redirect_uri mismatch.');
    }
    if (!PKCE_PATTERN.test(params.codeVerifier || '')) {
      throw new Error('Invalid PKCE code_verifier.');
    }
    const computedChallenge = sha256Base64Url(params.codeVerifier);
    if (!safeEqualString(computedChallenge, record.codeChallenge)) {
      throw new Error('PKCE verification failed.');
    }

    return this.mintTokenPair(record.clientId, record.scope, now);
  }

  exchangeRefreshToken(params: {
    refreshToken: string;
    clientId?: string;
  }): { access_token: string; token_type: string; expires_in: number; refresh_token: string; scope: string } {
    const now = Date.now();
    this.pruneAll(now);

    const record = this.refreshTokens.get(params.refreshToken);
    if (!record || record.expiresAt <= now) {
      if (record) this.refreshTokens.delete(params.refreshToken);
      throw new Error('Invalid or expired refresh token.');
    }
    if (params.clientId && record.clientId !== params.clientId) {
      throw new Error('client_id mismatch.');
    }

    // Rotate refresh token and revoke previous access token.
    this.refreshTokens.delete(params.refreshToken);
    this.accessTokens.delete(record.accessToken);

    return this.mintTokenPair(record.clientId, record.scope, now);
  }

  private mintTokenPair(clientId: string, scope: string, now: number) {
    const accessToken = randomToken(32);
    const refreshToken = randomToken(32);

    this.accessTokens.set(accessToken, {
      token: accessToken,
      clientId,
      scope,
      expiresAt: now + ACCESS_TOKEN_TTL_MS,
    });
    this.refreshTokens.set(refreshToken, {
      token: refreshToken,
      clientId,
      scope,
      accessToken,
      expiresAt: now + REFRESH_TOKEN_TTL_MS,
    });
    this.pruneAll(now);
    this.notifyChange();

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope,
    };
  }

  verifyAccessToken(token: string | null): TokenRecord | null {
    if (!token) return null;
    const now = Date.now();
    const record = this.accessTokens.get(token);
    if (!record) return null;
    if (record.expiresAt <= now) {
      this.accessTokens.delete(token);
      this.notifyChange();
      return null;
    }
    return record;
  }

  revokeToken(token: string): boolean {
    if (!token) return false;
    let changed = false;
    if (this.accessTokens.delete(token)) {
      changed = true;
    }
    const refresh = this.refreshTokens.get(token);
    if (refresh) {
      this.refreshTokens.delete(token);
      this.accessTokens.delete(refresh.accessToken);
      changed = true;
    }
    if (changed) {
      this.notifyChange();
    }
    return changed;
  }

  revokeAll(): number {
    const count = this.getConnectedClientCount();
    this.accessTokens.clear();
    this.refreshTokens.clear();
    this.authCodes.clear();
    this.pendingAuths.clear();
    this.notifyChange();
    return count;
  }

  getConnectedClientCount(): number {
    const now = Date.now();
    const activeClients = new Set<string>();
    for (const [token, rec] of this.accessTokens) {
      if (rec.expiresAt <= now) {
        this.accessTokens.delete(token);
      } else {
        activeClients.add(rec.clientId);
      }
    }
    return activeClients.size;
  }
}

function renderAuthorizePage(options: {
  csrfToken: string;
  clientName: string;
  redirectHost: string;
  projectName: string;
  glyphCount: number;
  enabledGlyphCount: number;
  familyName: string;
  preferEnglish: boolean;
}): string {
  const {
    csrfToken,
    clientName,
    redirectHost,
    projectName,
    glyphCount,
    enabledGlyphCount,
    familyName,
    preferEnglish,
  } = options;

  const dir = preferEnglish ? 'ltr' : 'rtl';
  const lang = preferEnglish ? 'en' : 'he';
  const safeClient = escapeHtml(clientName);
  const safeHost = escapeHtml(redirectHost);
  const safeProject = escapeHtml(projectName);
  const safeFamily = escapeHtml(familyName);
  const safeCsrf = escapeHtml(csrfToken);

  const title = preferEnglish ? 'Connect to GlyphCraft' : 'אישור חיבור ל־GlyphCraft';
  const subtitle = preferEnglish
    ? `${safeClient} requests permission to connect to your open font workspace.`
    : `${safeClient} מבקש אישור להתחבר אל סביבת העבודה הפתוחה שלך.`;
  const workspaceLabel = preferEnglish ? 'Active project' : 'פרויקט פעיל';
  const familyLabel = preferEnglish ? 'Font family' : 'משפחת פונט';
  const glyphsLabel = preferEnglish ? 'Glyphs' : 'אותיות ותווים';
  const permsTitle = preferEnglish ? 'Allowed actions' : 'הרשאות שייתנו לחיבור';
  const perm1 = preferEnglish
    ? 'Read glyph shapes, spacing, kerning, and missing-character reports'
    : 'קריאת גליפים, ריווח, קרנינג ובדיקת תווים חסרים';
  const perm2 = preferEnglish
    ? 'Edit metrics, contours, ligatures, and compile OTF/TTF fonts live'
    : 'עריכת ריווחים, צורות, ליגטורות ובניית קבצי OTF/TTF בזמן אמת';
  const perm3 = preferEnglish
    ? 'Every change appears live on screen and can be undone with Ctrl+Z'
    : 'כל שינוי מופיע על המסך מיידית וניתן לביטול עם Ctrl+Z';
  const returnNote = preferEnglish
    ? `You will be returned to: ${safeHost}`
    : `לאחר האישור תחזור אל: ${safeHost}`;
  const approveText = preferEnglish ? 'Approve Connection' : 'אשר חיבור';
  const denyText = preferEnglish ? 'Cancel' : 'ביטול';

  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #faf7f0;
      color: #2f2518;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
    }
    .outer {
      width: 100%;
      max-width: 480px;
      border: 2px solid #6b4f26;
      padding: 4px;
      background: #fffdf8;
      box-shadow: 0 20px 50px rgba(47, 37, 24, 0.12);
    }
    .card {
      border: 1px solid #b89d72;
      padding: 28px 26px;
    }
    .badge {
      display: inline-block;
      border: 1px solid #8a6b38;
      padding: 4px 12px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #5c431f;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 22px;
      line-height: 1.3;
      color: #2c2112;
    }
    .sub {
      margin: 0 0 20px;
      font-size: 14px;
      line-height: 1.55;
      color: #5e503c;
    }
    .meta {
      background: #f5efe1;
      border: 1px solid #d9c9ab;
      padding: 12px 14px;
      font-size: 13px;
      margin-bottom: 18px;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 0;
    }
    .meta-label { color: #756247; }
    .meta-val { font-weight: 600; color: #2f2518; text-align: end; }
    .perms-title {
      font-size: 12px;
      font-weight: 700;
      color: #5c431f;
      margin: 0 0 8px;
    }
    ul {
      margin: 0 0 18px;
      padding-inline-start: 18px;
      font-size: 13px;
      line-height: 1.6;
      color: #4a3d2d;
    }
    .return-note {
      font-size: 12px;
      color: #7c6b53;
      margin: 0 0 20px;
      word-break: break-all;
    }
    .actions {
      display: flex;
      gap: 10px;
    }
    button {
      flex: 1;
      cursor: pointer;
      padding: 11px 16px;
      font-size: 14px;
      font-weight: 700;
      border-radius: 4px;
      transition: background-color 120ms ease;
    }
    .btn-approve {
      background: #5c431f;
      color: #fffdf8;
      border: 1px solid #4a3517;
    }
    .btn-approve:hover { background: #4a3517; }
    .btn-deny {
      background: #fffdf8;
      color: #4a3d2d;
      border: 1px solid #b89d72;
    }
    .btn-deny:hover { background: #f5efe1; }
  </style>
</head>
<body>
  <div class="outer">
    <div class="card">
      <div class="badge">GlyphCraft Font Studio</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="sub">${subtitle}</p>
      <div class="meta">
        <div class="meta-row">
          <span class="meta-label">${escapeHtml(workspaceLabel)}</span>
          <span class="meta-val">${safeProject}</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">${escapeHtml(familyLabel)}</span>
          <span class="meta-val" dir="ltr">${safeFamily}</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">${escapeHtml(glyphsLabel)}</span>
          <span class="meta-val" dir="ltr">${enabledGlyphCount}/${glyphCount}</span>
        </div>
      </div>
      <div class="perms-title">${escapeHtml(permsTitle)}</div>
      <ul>
        <li>${escapeHtml(perm1)}</li>
        <li>${escapeHtml(perm2)}</li>
        <li>${escapeHtml(perm3)}</li>
      </ul>
      <p class="return-note">${returnNote}</p>
      <form method="POST" action="/oauth/authorize" class="actions">
        <input type="hidden" name="csrf_token" value="${safeCsrf}" />
        <button type="submit" name="decision" value="approve" class="btn-approve">${escapeHtml(approveText)}</button>
        <button type="submit" name="decision" value="deny" class="btn-deny">${escapeHtml(denyText)}</button>
      </form>
    </div>
  </div>
</body>
</html>`;
}

function renderOAuthErrorPage(message: string): string {
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GlyphCraft — OAuth Error</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #faf7f0; color: #2f2518; font-family: system-ui, sans-serif; padding: 24px;
    }
    .box { max-width: 440px; border: 1px solid #b89d72; background: #fffdf8; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0; font-size: 14px; color: #5e503c; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="box">
    <h1>לא ניתן להשלים את החיבור</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

function setDiscoveryCorsHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export function createMcpCorsMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const serverOrigin = resolvePublicOrigin(req);

    if (origin && isAllowedCorsOrigin(origin, serverOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Accept, Mcp-Session-Id, Last-Event-ID'
      );
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, WWW-Authenticate');
    }

    if (req.method === 'OPTIONS') {
      res.status(origin && isAllowedCorsOrigin(origin, serverOrigin) ? 204 : 403).end();
      return;
    }
    next();
  };
}

export function createRequireMcpAuthMiddleware(oauth: McpOAuthManager) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const bearer = extractBearerToken(req);
    const origin = resolvePublicOrigin(req);
    const resourceMetadataUrl = `${origin}/.well-known/oauth-protected-resource/mcp`;
    const challenge = `Bearer realm="glyphcraft", resource_metadata="${resourceMetadataUrl}"`;

    if (bearer) {
      const valid = oauth.verifyAccessToken(bearer);
      if (!valid) {
        res.setHeader('WWW-Authenticate', challenge);
        res.status(401).json({
          error: 'invalid_token',
          error_description: 'The provided access token is invalid or expired.',
        });
        return;
      }
      next();
      return;
    }

    // Allow direct unproxied loopback access (local Electron stdio bridge & local CLI).
    if (isDirectLoopbackRequest(req)) {
      next();
      return;
    }

    res.setHeader('WWW-Authenticate', challenge);
    res.status(401).json({
      error: 'unauthorized',
      error_description: 'Authorization is required to access GlyphCraft MCP.',
    });
  };
}

export function attachMcpOAuthRoutes(
  app: Express,
  oauth: McpOAuthManager,
  getSnapshot: () => McpWorkspaceSnapshot
): void {
  const formParser = express.urlencoded({ extended: false });

  // RFC 9728: OAuth 2.0 Protected Resource Metadata
  const sendProtectedResource = (req: Request, res: Response) => {
    setDiscoveryCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    const origin = resolvePublicOrigin(req);
    res.json({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ['glyphcraft:read', 'glyphcraft:write'],
      bearer_methods_supported: ['header'],
      resource_name: 'GlyphCraft Font Studio MCP',
    });
  };

  app.get('/.well-known/oauth-protected-resource', sendProtectedResource);
  app.options('/.well-known/oauth-protected-resource', sendProtectedResource);
  app.get('/.well-known/oauth-protected-resource/mcp', sendProtectedResource);
  app.options('/.well-known/oauth-protected-resource/mcp', sendProtectedResource);

  // RFC 8414: OAuth 2.0 Authorization Server Metadata
  const sendAuthServerMeta = (req: Request, res: Response) => {
    setDiscoveryCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    const origin = resolvePublicOrigin(req);
    res.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['glyphcraft:read', 'glyphcraft:write'],
    });
  };

  app.get('/.well-known/oauth-authorization-server', sendAuthServerMeta);
  app.options('/.well-known/oauth-authorization-server', sendAuthServerMeta);

  // RFC 7591: Dynamic Client Registration
  app.post('/oauth/register', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const registered = oauth.registerClient(req.body ?? {});
      res.status(201).json(registered);
    } catch (err) {
      res.status(400).json({
        error: 'invalid_client_metadata',
        error_description: err instanceof Error ? err.message : 'Invalid registration request.',
      });
    }
  });

  // Authorization Endpoint (GET: consent page)
  app.get('/oauth/authorize', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
    );

    const responseType = typeof req.query.response_type === 'string' ? req.query.response_type : '';
    const clientId = typeof req.query.client_id === 'string' ? req.query.client_id : '';
    const redirectUri = typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const scope = typeof req.query.scope === 'string' ? req.query.scope : DEFAULT_SCOPE;
    const codeChallenge = typeof req.query.code_challenge === 'string' ? req.query.code_challenge : '';
    const codeChallengeMethod =
      typeof req.query.code_challenge_method === 'string' ? req.query.code_challenge_method : '';

    if (responseType !== 'code') {
      res.status(400).type('html').send(renderOAuthErrorPage('Unsupported response_type. Expected "code".'));
      return;
    }

    try {
      const pending = oauth.createPendingAuthorization({
        clientId,
        redirectUri,
        state,
        scope,
        codeChallenge,
        codeChallengeMethod,
      });

      const snapshot = getSnapshot();
      const acceptLang = String(req.headers['accept-language'] || '').toLowerCase();
      const preferEnglish = acceptLang.startsWith('en') && !acceptLang.includes('he');
      const redirectHost = new URL(pending.redirectUri).host;
      const enabledCount = snapshot.glyphs.filter((g) => g.enabled).length;

      res.status(200).type('html').send(
        renderAuthorizePage({
          csrfToken: pending.csrfToken,
          clientName: pending.clientName,
          redirectHost,
          projectName: snapshot.projectName,
          glyphCount: snapshot.glyphs.length,
          enabledGlyphCount: enabledCount,
          familyName: snapshot.metadata.familyName,
          preferEnglish,
        })
      );
    } catch (err) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthErrorPage(err instanceof Error ? err.message : 'Invalid authorization request.'));
    }
  });

  // Authorization Endpoint (POST: approve or deny)
  app.post('/oauth/authorize', formParser, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const csrfToken = typeof req.body?.csrf_token === 'string' ? req.body.csrf_token : '';
    const decision = typeof req.body?.decision === 'string' ? req.body.decision : '';
    const pending = oauth.consumePendingAuthorization(csrfToken);

    if (!pending) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthErrorPage('פג תוקף בקשת האישור. נסה ללחוץ Connect מחדש ב־Claude.'));
      return;
    }

    const redirectUrl = new URL(pending.redirectUri);
    if (decision !== 'approve') {
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('error_description', 'User denied access.');
      if (pending.state) redirectUrl.searchParams.set('state', pending.state);
      res.redirect(302, redirectUrl.toString());
      return;
    }

    const code = oauth.issueAuthorizationCode(pending);
    redirectUrl.searchParams.set('code', code);
    if (pending.state) redirectUrl.searchParams.set('state', pending.state);
    res.redirect(302, redirectUrl.toString());
  });

  // Token Endpoint (authorization_code with PKCE S256 & rotating refresh_token)
  app.post('/oauth/token', formParser, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    const body = (req.body ?? {}) as Record<string, unknown>;
    const grantType = typeof body.grant_type === 'string' ? body.grant_type : '';

    try {
      if (grantType === 'authorization_code') {
        const result = oauth.exchangeAuthorizationCode({
          code: typeof body.code === 'string' ? body.code : '',
          clientId: typeof body.client_id === 'string' ? body.client_id : '',
          redirectUri: typeof body.redirect_uri === 'string' ? body.redirect_uri : '',
          codeVerifier: typeof body.code_verifier === 'string' ? body.code_verifier : '',
        });
        res.status(200).json(result);
        return;
      }

      if (grantType === 'refresh_token') {
        const result = oauth.exchangeRefreshToken({
          refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : '',
          clientId: typeof body.client_id === 'string' ? body.client_id : undefined,
        });
        res.status(200).json(result);
        return;
      }

      res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Supported grant types: authorization_code, refresh_token.',
      });
    } catch (err) {
      res.status(400).json({
        error: 'invalid_grant',
        error_description: err instanceof Error ? err.message : 'Token exchange failed.',
      });
    }
  });

  // Revocation Endpoint (RFC 7009)
  app.post('/oauth/revoke', formParser, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (token) {
      oauth.revokeToken(token);
    }
    res.status(200).json({ ok: true });
  });
}
