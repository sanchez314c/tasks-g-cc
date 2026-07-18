/**
 * src/main/auth.ts
 *
 * AuthManager class. Sole owner of auth:state-changed events.
 * Manages PKCE loopback OAuth flow, safeStorage token encryption/decryption,
 * basic_text backend rejection, revocation vs. network failure distinction,
 * and credential (client_id/client_secret) storage.
 */

import { safeStorage, shell, app } from 'electron';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  readFileSync, writeFileSync, renameSync,
  openSync, fsyncSync, closeSync, existsSync, unlinkSync,
} from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';
import { TaskDeckError } from '../shared/ipc-types.js';
import type { AuthState } from '../shared/ipc-types.js';
import type { EventBus } from './event-bus.js';

// ─── Zod Schemas for Token Responses ───────────────────────────────────────

const TokenResponseSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  token_type: z.string().optional(),
  scope: z.string().optional(),
});

const TokenExchangeResponseSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number(),
  token_type: z.string().optional(),
  scope: z.string().optional(),
});

// ─── Auth Error Classes ─────────────────────────────────────────────────────

export class StorageBackendError extends TaskDeckError {
  constructor() {
    super(
      'Secure storage unavailable. Install gnome-keyring or KWallet.',
      'STORAGE_INSECURE',
      false,
    );
    this.name = 'StorageBackendError';
  }
}

export class TokenRevocationError extends TaskDeckError {
  constructor() {
    super(
      'Google access has been revoked. Please re-authenticate.',
      'TOKEN_REVOKED',
      false,
    );
    this.name = 'TokenRevocationError';
  }
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface StoredCredentials {
  clientId: string;
  clientSecret: string;
}

export interface TokenEnvelope {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

// ─── PKCE Helpers ───────────────────────────────────────────────────────────

const VERIFIER_BYTE_LENGTH = 64;

/** @internal Exported for direct testing. Generates a PKCE code verifier. */
export function generateCodeVerifier(): string {
  return randomBytes(VERIFIER_BYTE_LENGTH).toString('base64url');
}

/** @internal Exported for direct testing. Computes S256 code challenge. */
export function generateCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

// ─── File Helpers ───────────────────────────────────────────────────────────

function atomicWriteFile(filePath: string, data: Buffer): void {
  const tmpPath = `${filePath}.tmp`;
  const fd = openSync(tmpPath, 'w', 0o600);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmpPath, filePath);
}

function safeReadFile(filePath: string): Buffer | null {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return readFileSync(filePath);
  } catch {
    return null;
  }
}

function safeDeleteFile(filePath: string): void {
  try {
    if (existsSync(filePath)) {
      unlinkSync(filePath);
    }
  } catch {
    // Ignore delete failures
  }
}

// ─── Constants ──────────────────────────────────────────────────────────────

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const TOKEN_EXPIRY_BUFFER_MS = 60_000;
const FETCH_TIMEOUT_MS = 30_000;

// ─── AuthManager ────────────────────────────────────────────────────────────

type FlowResolver = (result: { success: boolean; error?: string }) => void;

export class AuthManager {
  private readonly bus: EventBus;
  private readonly timeoutMs: number;
  private state: AuthState;
  private tokenEnvelope: TokenEnvelope | null = null;
  private credentials: StoredCredentials | null = null;
  private activeServer: Server | null = null;
  private pendingFlowResolve: FlowResolver | null = null;
  private pendingFlowTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(bus: EventBus, opts?: { timeoutMs?: number }) {
    this.bus = bus;
    this.timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.state = { status: 'unauthenticated' };

    // Load stored credentials and tokens (never delete on transient decrypt failure)
    this.credentials = this.loadCredentials();
    this.tokenEnvelope = this.loadTokenEnvelope();

    if (this.tokenEnvelope !== null) {
      this.state = { status: 'authenticated' };
    }
  }

  // ── State ─────────────────────────────────────────────────────────

  getState(): AuthState {
    return this.state;
  }

  isAuthenticated(): boolean {
    return this.state.status === 'authenticated';
  }

  // ── Credential Management (BYOK) ─────────────────────────────────

  storeCredentials(creds: StoredCredentials): void {
    if (AuthManager.checkStorageBackend() === 'basic_text') {
      throw new StorageBackendError();
    }
    const encrypted = safeStorage.encryptString(JSON.stringify(creds));
    atomicWriteFile(this.credsPath(), encrypted);
    this.credentials = creds;
  }

  getCredentials(): StoredCredentials | null {
    return this.credentials;
  }

  hasCredentials(): boolean {
    return this.credentials !== null;
  }

  clearCredentials(): void {
    this.credentials = null;
    safeDeleteFile(this.credsPath());
  }

  // ── OAuth Flow ────────────────────────────────────────────────────

  async startAuthFlow(): Promise<{ success: boolean; error?: string }> {
    if (AuthManager.checkStorageBackend() === 'basic_text') {
      throw new StorageBackendError();
    }
    if (this.credentials === null) {
      return { success: false, error: 'No credentials stored. Call storeCredentials first.' };
    }

    // Tear down any prior flow
    this.teardownActiveFlow();

    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const flowState = randomUUID();
    const creds = this.credentials;
    let redirectUri = '';
    let codeReceived = false;

    return new Promise<{ success: boolean; error?: string }>((resolve) => {
      let resolved = false;
      const done: FlowResolver = (result) => {
        if (!resolved) {
          resolved = true;
          this.pendingFlowResolve = null;
          resolve(result);
        }
      };

      this.pendingFlowResolve = done;

      const server = createServer((req, res) => {
        const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');

        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
          return;
        }

        // OAuth error (user denied)
        const oauthError = reqUrl.searchParams.get('error');
        if (oauthError !== null) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(`<html><body>Authorization denied: ${oauthError}</body></html>`);
          this.cleanupFlow(server, timeoutHandle);
          done({ success: false, error: oauthError });
          return;
        }

        // State validation (strict)
        const cbState = reqUrl.searchParams.get('state');
        if (cbState !== flowState) {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<html><body>Invalid state parameter. Please try again.</body></html>');
          // Keep listening per contract: invalid state does not close server
          return;
        }

        // One-shot guard
        if (codeReceived) {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<html><body>Authorization code already received.</body></html>');
          return;
        }

        const code = reqUrl.searchParams.get('code');
        if (code === null || code === '') {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<html><body>No authorization code received.</body></html>');
          return;
        }

        codeReceived = true;

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body>Authentication successful! You can close this tab.</body></html>');

        this.cleanupFlow(server, timeoutHandle);

        void this.exchangeCodeForTokens(code, verifier, redirectUri, creds)
          .then((envelope) => {
            this.tokenEnvelope = envelope;
            this.persistTokenEnvelope(envelope);
            this.state = { status: 'authenticated' };
            this.bus.emit('auth:state-changed', this.state);
            done({ success: true });
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            done({ success: false, error: message });
          });
      });

      this.activeServer = server;

      server.on('error', (err: Error) => {
        this.activeServer = null;
        done({ success: false, error: `Server error: ${err.message}` });
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr === null || typeof addr === 'string') {
          done({ success: false, error: 'Failed to bind loopback server' });
          return;
        }

        redirectUri = `http://127.0.0.1:${String(addr.port)}/callback`;

        const authUrl = new URL(AUTH_ENDPOINT);
        authUrl.searchParams.set('client_id', creds.clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', TASKS_SCOPE);
        authUrl.searchParams.set('code_challenge', challenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('state', flowState);
        authUrl.searchParams.set('access_type', 'offline');

        void shell.openExternal(authUrl.toString());
      });

      const timeoutHandle = setTimeout(() => {
        this.cleanupFlow(server, null);
        done({ success: false, error: 'timeout' });
      }, this.timeoutMs);

      this.pendingFlowTimeout = timeoutHandle;
    });
  }

  // ── Token Access ──────────────────────────────────────────────────

  async getAccessToken(): Promise<string> {
    if (this.tokenEnvelope === null) {
      throw new TaskDeckError('Not authenticated', 'NOT_AUTHENTICATED', false);
    }

    if (Date.now() >= this.tokenEnvelope.expiresAt) {
      await this.refreshAccessToken();
    }

    // After await, the field may have been mutated by concurrent logout/revocation.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- field is mutable across await
    if (this.tokenEnvelope === null) {
      throw new TaskDeckError('Token lost during refresh', 'NOT_AUTHENTICATED', false);
    }

    return this.tokenEnvelope.accessToken;
  }

  async refreshAccessToken(): Promise<void> {
    if (this.tokenEnvelope === null) {
      throw new TaskDeckError('No refresh token available', 'NOT_AUTHENTICATED', false);
    }
    if (this.credentials === null) {
      throw new TaskDeckError('No credentials available', 'NOT_AUTHENTICATED', false);
    }

    // Capture values before any await (narrowing resets across await boundaries)
    const refreshToken = this.tokenEnvelope.refreshToken;
    const { clientId, clientSecret } = this.credentials;

    let response: Response;
    try {
      response = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.state = { status: 'network_error', message };
      this.bus.emit('auth:state-changed', this.state);
      throw new TaskDeckError(message, 'AUTH_NETWORK_ERROR', true);
    }

    if (!response.ok) {
      const bodyRaw: unknown = await response.json();

      if (typeof bodyRaw === 'object' && bodyRaw !== null) {
        const body = bodyRaw as Record<string, unknown>;
        if (body.error === 'invalid_grant') {
          this.tokenEnvelope = null;
          safeDeleteFile(this.tokenPath());
          this.state = { status: 'revoked' };
          this.bus.emit('auth:state-changed', this.state);
          throw new TokenRevocationError();
        }
      }

      const message = `Token refresh failed: ${String(response.status)}`;
      this.state = { status: 'network_error', message };
      this.bus.emit('auth:state-changed', this.state);
      throw new TaskDeckError(message, 'REFRESH_ERROR', true);
    }

    const dataRaw: unknown = await response.json();
    const parsed = TokenResponseSchema.safeParse(dataRaw);
    if (!parsed.success) {
      const message = `Invalid token response: ${parsed.error.message}`;
      this.state = { status: 'network_error', message };
      this.bus.emit('auth:state-changed', this.state);
      throw new TaskDeckError(message, 'INVALID_TOKEN_RESPONSE', true);
    }
    const data = parsed.data;

    this.tokenEnvelope = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresAt: Date.now() + (data.expires_in * 1000) - TOKEN_EXPIRY_BUFFER_MS,
    };

    this.persistTokenEnvelope(this.tokenEnvelope);
  }

  // ── Revocation / Logout ───────────────────────────────────────────

  markRevoked(): void {
    this.tokenEnvelope = null;
    safeDeleteFile(this.tokenPath());
    this.state = { status: 'revoked' };
    this.bus.emit('auth:state-changed', this.state);
  }

  logout(): void {
    this.teardownActiveFlow();
    this.tokenEnvelope = null;
    this.credentials = null;
    safeDeleteFile(this.tokenPath());
    safeDeleteFile(this.credsPath());
    this.state = { status: 'unauthenticated' };
    this.bus.emit('auth:state-changed', this.state);
  }

  // ── safeStorage Backend Check ─────────────────────────────────────

  static checkStorageBackend(): 'secure' | 'basic_text' {
    if (!safeStorage.isEncryptionAvailable()) {
      return 'basic_text';
    }
    const backend = safeStorage.getSelectedStorageBackend();
    if (backend === 'basic_text') {
      return 'basic_text';
    }
    return 'secure';
  }

  // ── Private ───────────────────────────────────────────────────────

  private tokenPath(): string {
    return join(app.getPath('userData'), 'auth.enc');
  }

  private credsPath(): string {
    return join(app.getPath('userData'), 'creds.enc');
  }

  private loadCredentials(): StoredCredentials | null {
    try {
      const buf = safeReadFile(this.credsPath());
      if (buf === null) return null;
      const json = safeStorage.decryptString(buf);
      return JSON.parse(json) as StoredCredentials;
    } catch {
      // Never delete on transient decrypt failure
      return null;
    }
  }

  private loadTokenEnvelope(): TokenEnvelope | null {
    try {
      const buf = safeReadFile(this.tokenPath());
      if (buf === null) return null;
      const json = safeStorage.decryptString(buf);
      return JSON.parse(json) as TokenEnvelope;
    } catch {
      // Never delete on transient decrypt failure
      return null;
    }
  }

  private persistTokenEnvelope(envelope: TokenEnvelope): void {
    const encrypted = safeStorage.encryptString(JSON.stringify(envelope));
    atomicWriteFile(this.tokenPath(), encrypted);
  }

  private async exchangeCodeForTokens(
    code: string,
    codeVerifier: string,
    redirectUri: string,
    creds: StoredCredentials,
  ): Promise<TokenEnvelope> {
    const response = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`Token exchange failed: ${String(response.status)} ${errorBody}`);
    }

    const dataRaw: unknown = await response.json();
    const parsed = TokenExchangeResponseSchema.safeParse(dataRaw);
    if (!parsed.success) {
      throw new Error(`Invalid token exchange response: ${parsed.error.message}`);
    }
    const data = parsed.data;

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + (data.expires_in * 1000) - TOKEN_EXPIRY_BUFFER_MS,
    };
  }

  private cleanupFlow(
    server: Server,
    timeoutHandle: ReturnType<typeof setTimeout> | null,
  ): void {
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle);
    }
    server.close();
    if (this.activeServer === server) {
      this.activeServer = null;
    }
    this.pendingFlowTimeout = null;
  }

  private teardownActiveFlow(): void {
    if (this.pendingFlowTimeout !== null) {
      clearTimeout(this.pendingFlowTimeout);
      this.pendingFlowTimeout = null;
    }
    if (this.activeServer !== null) {
      this.activeServer.close();
      this.activeServer = null;
    }
    if (this.pendingFlowResolve !== null) {
      this.pendingFlowResolve({ success: false, error: 'superseded' });
      this.pendingFlowResolve = null;
    }
  }
}
