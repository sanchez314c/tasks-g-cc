/**
 * src/main/auth.ts
 *
 * AuthManager class. Sole owner of auth:state-changed events.
 * Manages PKCE loopback OAuth flow, safeStorage token encryption/decryption,
 * basic_text backend rejection, revocation vs. network failure distinction,
 * and credential (client_id/client_secret) storage.
 */

import { TaskDeckError } from '../shared/ipc-types.js';
import type { AuthState } from '../shared/ipc-types.js';
import type { EventBus } from './event-bus.js';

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

// ─── AuthManager ────────────────────────────────────────────────────────────

export class AuthManager {
  private readonly bus: EventBus;

  constructor(bus: EventBus) {
    this.bus = bus;
    void this.bus; // Read to satisfy noUnusedLocals; used by methods when implemented
  }

  // ── State ─────────────────────────────────────────────────────────

  getState(): AuthState {
    throw new Error('NotImplemented: AuthManager.getState -- Skill 11');
  }

  isAuthenticated(): boolean {
    throw new Error('NotImplemented: AuthManager.isAuthenticated -- Skill 11');
  }

  // ── Credential Management (BYOK) ─────────────────────────────────

  storeCredentials(_creds: StoredCredentials): void {
    throw new Error('NotImplemented: AuthManager.storeCredentials -- Skill 11');
  }

  getCredentials(): StoredCredentials | null {
    throw new Error('NotImplemented: AuthManager.getCredentials -- Skill 11');
  }

  hasCredentials(): boolean {
    throw new Error('NotImplemented: AuthManager.hasCredentials -- Skill 11');
  }

  clearCredentials(): void {
    throw new Error('NotImplemented: AuthManager.clearCredentials -- Skill 11');
  }

  // ── OAuth Flow ────────────────────────────────────────────────────

  startAuthFlow(): Promise<{ success: boolean; error?: string }> {
    throw new Error('NotImplemented: AuthManager.startAuthFlow -- Skill 11');
  }

  // ── Token Access ──────────────────────────────────────────────────

  getAccessToken(): Promise<string> {
    throw new Error('NotImplemented: AuthManager.getAccessToken -- Skill 11');
  }

  refreshAccessToken(): Promise<void> {
    throw new Error('NotImplemented: AuthManager.refreshAccessToken -- Skill 11');
  }

  // ── Revocation / Logout ───────────────────────────────────────────

  markRevoked(): void {
    throw new Error('NotImplemented: AuthManager.markRevoked -- Skill 11');
  }

  logout(): void {
    throw new Error('NotImplemented: AuthManager.logout -- Skill 11');
  }

  // ── safeStorage Backend Check ─────────────────────────────────────

  static checkStorageBackend(): 'secure' | 'basic_text' {
    throw new Error('NotImplemented: AuthManager.checkStorageBackend -- Skill 11');
  }
}
