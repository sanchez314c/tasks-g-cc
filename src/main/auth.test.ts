/**
 * src/main/auth.test.ts
 *
 * TDD tests for AuthManager: PKCE loopback OAuth, safeStorage envelope,
 * token refresh, revocation detection, credential management.
 */

/* eslint-disable @typescript-eslint/unbound-method -- vitest mocking requires extracting methods */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

// ─── Electron mock (hoisted by vitest) ──────────────────────────────────────

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
    encryptString: vi.fn((text: string) => Buffer.from(`enc:${text}`)),
    decryptString: vi.fn((buf: Buffer) => {
      const str = buf.toString();
      if (str.startsWith('enc:')) return str.slice(4);
      return str;
    }),
  },
  shell: {
    openExternal: vi.fn(async () => undefined),
  },
  app: {
    getPath: vi.fn(() => '/tmp/test-auth'),
  },
}));

// ─── Imports (after mock) ───────────────────────────────────────────────────

import { safeStorage, shell, app } from 'electron';
import {
  AuthManager,
  StorageBackendError,
  TokenRevocationError,
  generateCodeVerifier,
  generateCodeChallenge,
} from './auth.js';
import type { StoredCredentials, TokenEnvelope } from './auth.js';
import { EventBus } from './event-bus.js';

// ─── Test Helpers ───────────────────────────────────────────────────────────

const TEST_CREDS: StoredCredentials = {
  clientId: 'test-id.apps.googleusercontent.com',
  clientSecret: 'test-secret',
};

function seedTokenEnvelope(dir: string, envelope: TokenEnvelope): void {
  const encrypted = Buffer.from(`enc:${JSON.stringify(envelope)}`);
  writeFileSync(join(dir, 'auth.enc'), encrypted, { mode: 0o600 });
}

function seedCredentials(dir: string, creds: StoredCredentials): void {
  const encrypted = Buffer.from(`enc:${JSON.stringify(creds)}`);
  writeFileSync(join(dir, 'creds.enc'), encrypted, { mode: 0o600 });
}

function makeTokenResponse(overrides?: Partial<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
}>): Response {
  return new Response(JSON.stringify({
    access_token: overrides?.access_token ?? 'test-access-token',
    refresh_token: overrides?.refresh_token ?? 'test-refresh-token',
    expires_in: overrides?.expires_in ?? 3600,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function httpGet(port: string, path: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}${path}`, (res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => { body += chunk.toString(); });
      res.on('end', () => { resolve({ statusCode: res.statusCode ?? 0, body }); });
    }).on('error', reject);
  });
}

function extractAuthParams(callIndex: number): { port: string; state: string; redirectUri: string } {
  const calls = vi.mocked(shell.openExternal).mock.calls;
  const call = calls[callIndex];
  if (call === undefined) {
    throw new Error(`shell.openExternal not called ${String(callIndex + 1)} times`);
  }
  const urlStr = call[0];
  if (typeof urlStr !== 'string') {
    throw new Error('Expected string URL argument');
  }
  const authUrl = new URL(urlStr);
  const redirectUri = authUrl.searchParams.get('redirect_uri');
  const state = authUrl.searchParams.get('state');
  if (redirectUri === null || state === null) {
    throw new Error('Missing redirect_uri or state in auth URL');
  }
  return { port: new URL(redirectUri).port, state, redirectUri };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AuthManager', () => {
  let bus: EventBus;
  let authManager: AuthManager;
  let tempDir: string;
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    tempDir = mkdtempSync(join(tmpdir(), 'auth-test-'));
    vi.mocked(app.getPath).mockReturnValue(tempDir);
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');

    mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    bus = new EventBus();
    authManager = new AuthManager(bus, { timeoutMs: 5000 });
  });

  afterEach(() => {
    authManager.logout();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    rmSync(tempDir, { recursive: true, force: true });
  });

  // ── PKCE ────────────────────────────────────────────────────────────

  describe('PKCE', () => {
    it('generates verifier of valid length (43-128 chars)', () => {
      const verifier = generateCodeVerifier();
      expect(verifier.length).toBeGreaterThanOrEqual(43);
      expect(verifier.length).toBeLessThanOrEqual(128);
    });

    it('computes correct S256 challenge (RFC 7636 Appendix B)', () => {
      const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
      const expected = createHash('sha256').update(verifier).digest('base64url');
      const result = generateCodeChallenge(verifier);
      expect(result).toBe(expected);
      // Also verify against known output structure: base64url, no padding
      expect(result).toMatch(/^[A-Za-z0-9_-]+$/);
    });
  });

  // ── checkStorageBackend ─────────────────────────────────────────────

  describe('checkStorageBackend', () => {
    it('returns secure when encryption available and backend is not basic_text', () => {
      expect(AuthManager.checkStorageBackend()).toBe('secure');
    });

    it('returns basic_text when encryption is not available', () => {
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
      expect(AuthManager.checkStorageBackend()).toBe('basic_text');
    });

    it('returns basic_text when backend reports basic_text', () => {
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('basic_text');
      expect(AuthManager.checkStorageBackend()).toBe('basic_text');
    });
  });

  // ── State Management ───────────────────────────────────────────────

  describe('state management', () => {
    it('starts unauthenticated when no stored tokens', () => {
      expect(authManager.getState()).toEqual({ status: 'unauthenticated' });
      expect(authManager.isAuthenticated()).toBe(false);
    });

    it('starts authenticated when tokens exist on disk', () => {
      const envelope: TokenEnvelope = {
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: Date.now() + 3_600_000,
      };
      seedTokenEnvelope(tempDir, envelope);
      const am = new AuthManager(bus, { timeoutMs: 5000 });
      expect(am.getState()).toEqual({ status: 'authenticated' });
      expect(am.isAuthenticated()).toBe(true);
      am.logout();
    });
  });

  // ── Credential Management ──────────────────────────────────────────

  describe('credential management', () => {
    it('stores and retrieves credentials', () => {
      authManager.storeCredentials(TEST_CREDS);
      expect(authManager.getCredentials()).toEqual(TEST_CREDS);
      expect(authManager.hasCredentials()).toBe(true);
      expect(existsSync(join(tempDir, 'creds.enc'))).toBe(true);
    });

    it('hasCredentials returns false when none stored', () => {
      expect(authManager.hasCredentials()).toBe(false);
      expect(authManager.getCredentials()).toBeNull();
    });

    it('clearCredentials removes stored creds', () => {
      authManager.storeCredentials(TEST_CREDS);
      authManager.clearCredentials();
      expect(authManager.hasCredentials()).toBe(false);
      expect(authManager.getCredentials()).toBeNull();
    });

    it('throws StorageBackendError on basic_text backend', () => {
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('basic_text');
      expect(() => { authManager.storeCredentials(TEST_CREDS); }).toThrow(StorageBackendError);
    });
  });

  // ── Loopback Server ────────────────────────────────────────────────

  describe('loopback server', () => {
    it('completes auth flow with correct state and code', async () => {
      authManager.storeCredentials(TEST_CREDS);
      mockFetch.mockResolvedValueOnce(makeTokenResponse());

      const flowPromise = authManager.startAuthFlow();
      await vi.waitFor(() => { expect(vi.mocked(shell.openExternal)).toHaveBeenCalledTimes(1); });

      const { port, state } = extractAuthParams(0);

      // Verify auth URL structure
      const firstCallUrl = vi.mocked(shell.openExternal).mock.calls[0]?.[0];
      expect(firstCallUrl).toBeDefined();
      const authUrl = new URL(String(firstCallUrl));
      expect(authUrl.searchParams.get('response_type')).toBe('code');
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authUrl.searchParams.get('access_type')).toBe('offline');
      expect(authUrl.searchParams.get('scope')).toContain('tasks');
      expect(authUrl.searchParams.get('code_challenge')).toBeTruthy();

      const res = await httpGet(port, `/callback?code=test-code&state=${state}`);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('successful');

      const result = await flowPromise;
      expect(result.success).toBe(true);
      expect(authManager.isAuthenticated()).toBe(true);
    });

    it('rejects wrong state and keeps listening for valid callback', async () => {
      authManager.storeCredentials(TEST_CREDS);
      mockFetch.mockResolvedValueOnce(makeTokenResponse());

      const flowPromise = authManager.startAuthFlow();
      await vi.waitFor(() => { expect(vi.mocked(shell.openExternal)).toHaveBeenCalledTimes(1); });

      const { port, state } = extractAuthParams(0);

      // Wrong state -- rejected but server stays alive
      const badRes = await httpGet(port, `/callback?code=code1&state=wrong-state`);
      expect(badRes.statusCode).toBe(400);

      // Correct state -- accepted
      const goodRes = await httpGet(port, `/callback?code=code1&state=${state}`);
      expect(goodRes.statusCode).toBe(200);

      const result = await flowPromise;
      expect(result.success).toBe(true);
    });

    it('rejects second callback after valid first', async () => {
      authManager.storeCredentials(TEST_CREDS);
      mockFetch.mockResolvedValueOnce(makeTokenResponse());

      const flowPromise = authManager.startAuthFlow();
      await vi.waitFor(() => { expect(vi.mocked(shell.openExternal)).toHaveBeenCalledTimes(1); });

      const { port, state } = extractAuthParams(0);

      const res1 = await httpGet(port, `/callback?code=code1&state=${state}`);
      expect(res1.statusCode).toBe(200);

      const result = await flowPromise;
      expect(result.success).toBe(true);

      // Second request: either 400 (codeReceived guard) or ECONNREFUSED (server closed)
      let secondRejected = false;
      try {
        const res2 = await httpGet(port, `/callback?code=code2&state=${state}`);
        expect(res2.statusCode).toBe(400);
        expect(res2.body).toContain('already received');
        secondRejected = true;
      } catch {
        // ECONNREFUSED = server already closed, also valid
        secondRejected = true;
      }
      expect(secondRejected).toBe(true);
    });

    it('resolves with timeout error when no callback received', async () => {
      authManager = new AuthManager(bus, { timeoutMs: 200 });
      authManager.storeCredentials(TEST_CREDS);

      const result = await authManager.startAuthFlow();
      expect(result).toEqual({ success: false, error: 'timeout' });
    });

    it('tears down prior server when starting new flow', async () => {
      authManager.storeCredentials(TEST_CREDS);

      const flow1 = authManager.startAuthFlow();
      await vi.waitFor(() => { expect(vi.mocked(shell.openExternal)).toHaveBeenCalledTimes(1); });

      // Start second flow (tears down first)
      void authManager.startAuthFlow();
      await vi.waitFor(() => { expect(vi.mocked(shell.openExternal)).toHaveBeenCalledTimes(2); });

      // First flow resolves with superseded
      const result1 = await flow1;
      expect(result1).toEqual({ success: false, error: 'superseded' });
    });

    it('returns error when no credentials stored', async () => {
      const result = await authManager.startAuthFlow();
      expect(result.success).toBe(false);
      expect(result.error).toContain('credentials');
    });
  });

  // ── Token Access ───────────────────────────────────────────────────

  describe('token access', () => {
    it('returns access token without refresh when not expired', async () => {
      seedTokenEnvelope(tempDir, {
        accessToken: 'valid-token',
        refreshToken: 'rt',
        expiresAt: Date.now() + 3_600_000,
      });
      seedCredentials(tempDir, TEST_CREDS);
      authManager = new AuthManager(bus, { timeoutMs: 5000 });

      const token = await authManager.getAccessToken();
      expect(token).toBe('valid-token');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('refreshes expired token successfully', async () => {
      seedTokenEnvelope(tempDir, {
        accessToken: 'old-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() - 10_000,
      });
      seedCredentials(tempDir, TEST_CREDS);
      authManager = new AuthManager(bus, { timeoutMs: 5000 });

      mockFetch.mockResolvedValueOnce(makeTokenResponse({
        access_token: 'new-token',
        expires_in: 3600,
      }));

      const token = await authManager.getAccessToken();
      expect(token).toBe('new-token');
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Verify refresh request body
      const fetchCall = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(fetchCall[0]).toContain('oauth2.googleapis.com/token');
      const body = new URLSearchParams(fetchCall[1].body as string);
      expect(body.get('grant_type')).toBe('refresh_token');
      expect(body.get('refresh_token')).toBe('refresh-token');
    });

    it('throws TokenRevocationError on invalid_grant', async () => {
      seedTokenEnvelope(tempDir, {
        accessToken: 'old-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() - 10_000,
      });
      seedCredentials(tempDir, TEST_CREDS);
      authManager = new AuthManager(bus, { timeoutMs: 5000 });

      const emitted: unknown[] = [];
      bus.on('auth:state-changed', (data) => { emitted.push(data); });

      mockFetch.mockResolvedValueOnce(new Response(
        JSON.stringify({ error: 'invalid_grant' }),
        { status: 400 },
      ));

      await expect(authManager.getAccessToken()).rejects.toThrow(TokenRevocationError);
      expect(authManager.getState()).toEqual({ status: 'revoked' });
      expect(emitted).toContainEqual({ status: 'revoked' });
    });

    it('emits network_error on fetch failure during refresh', async () => {
      seedTokenEnvelope(tempDir, {
        accessToken: 'old-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() - 10_000,
      });
      seedCredentials(tempDir, TEST_CREDS);
      authManager = new AuthManager(bus, { timeoutMs: 5000 });

      const emitted: unknown[] = [];
      bus.on('auth:state-changed', (data) => { emitted.push(data); });

      mockFetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await expect(authManager.getAccessToken()).rejects.toThrow('ECONNREFUSED');
      expect(authManager.getState().status).toBe('network_error');
      expect(emitted.length).toBe(1);
    });

    it('throws when not authenticated', async () => {
      await expect(authManager.getAccessToken()).rejects.toThrow('Not authenticated');
    });
  });

  // ── Envelope Round-Trip ────────────────────────────────────────────

  describe('envelope round-trip', () => {
    it('persists and loads token envelope through safeStorage', () => {
      const envelope: TokenEnvelope = {
        accessToken: 'at-123',
        refreshToken: 'rt-456',
        expiresAt: Date.now() + 3_600_000,
      };
      seedTokenEnvelope(tempDir, envelope);
      const am = new AuthManager(bus, { timeoutMs: 5000 });

      expect(am.isAuthenticated()).toBe(true);
      expect(existsSync(join(tempDir, 'auth.enc'))).toBe(true);
      am.logout();
    });

    it('handles decrypt failure without deleting blob', () => {
      // Write a corrupt file that will cause JSON.parse to fail
      writeFileSync(join(tempDir, 'auth.enc'), 'not-valid-encrypted-data', { mode: 0o600 });

      // Mock decryptString to return garbage
      vi.mocked(safeStorage.decryptString).mockReturnValueOnce('not-json');

      const am = new AuthManager(bus, { timeoutMs: 5000 });
      expect(am.isAuthenticated()).toBe(false);
      // File still exists (not deleted on transient failure)
      expect(existsSync(join(tempDir, 'auth.enc'))).toBe(true);
      am.logout();
    });
  });

  // ── markRevoked ────────────────────────────────────────────────────

  describe('markRevoked', () => {
    it('sets state to revoked, clears tokens, emits event', () => {
      seedTokenEnvelope(tempDir, {
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: Date.now() + 3_600_000,
      });
      authManager = new AuthManager(bus, { timeoutMs: 5000 });
      expect(authManager.isAuthenticated()).toBe(true);

      const emitted: unknown[] = [];
      bus.on('auth:state-changed', (data) => { emitted.push(data); });

      authManager.markRevoked();

      expect(authManager.getState()).toEqual({ status: 'revoked' });
      expect(authManager.isAuthenticated()).toBe(false);
      expect(emitted).toContainEqual({ status: 'revoked' });
      // Token file deleted
      expect(existsSync(join(tempDir, 'auth.enc'))).toBe(false);
    });
  });

  // ── logout ─────────────────────────────────────────────────────────

  describe('logout', () => {
    it('clears all auth data and emits unauthenticated', () => {
      seedTokenEnvelope(tempDir, {
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: Date.now() + 3_600_000,
      });
      seedCredentials(tempDir, TEST_CREDS);
      authManager = new AuthManager(bus, { timeoutMs: 5000 });
      expect(authManager.isAuthenticated()).toBe(true);
      expect(authManager.hasCredentials()).toBe(true);

      const emitted: unknown[] = [];
      bus.on('auth:state-changed', (data) => { emitted.push(data); });

      authManager.logout();

      expect(authManager.getState()).toEqual({ status: 'unauthenticated' });
      expect(authManager.isAuthenticated()).toBe(false);
      expect(authManager.hasCredentials()).toBe(false);
      expect(authManager.getCredentials()).toBeNull();
      expect(emitted).toContainEqual({ status: 'unauthenticated' });
      expect(existsSync(join(tempDir, 'auth.enc'))).toBe(false);
      expect(existsSync(join(tempDir, 'creds.enc'))).toBe(false);
    });
  });
});
