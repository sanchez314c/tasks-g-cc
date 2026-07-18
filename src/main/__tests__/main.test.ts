import { describe, it, expect, vi } from 'vitest';

// ─── Electron Mock (prevents top-level side effects) ────────────────────────

vi.mock('electron', () => ({
  app: {
    requestSingleInstanceLock: vi.fn(() => true),
    setName: vi.fn(),
    whenReady: vi.fn(() => new Promise<void>((_resolve) => { /* never resolves */ })),
    on: vi.fn(),
    commandLine: { appendSwitch: vi.fn() },
    quit: vi.fn(),
    getPath: vi.fn(() => '/tmp/test-taskdeck'),
  },
  BrowserWindow: vi.fn(),
  Tray: vi.fn(),
  Menu: { buildFromTemplate: vi.fn() },
  globalShortcut: { register: vi.fn(), unregisterAll: vi.fn() },
  session: { defaultSession: { webRequest: { onHeadersReceived: vi.fn() } } },
  shell: { openExternal: vi.fn() },
  nativeImage: { createEmpty: vi.fn() },
  ipcMain: { handle: vi.fn() },
}));

// ─── Imports (after mock) ───────────────────────────────────────────────────

import { buildCSPHeader, parseWindowBounds, isAllowedExternalUrl } from '../main.js';

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('main.ts pure functions', () => {
  describe('buildCSPHeader', () => {
    it('produces valid CSP with all required directives', () => {
      const csp = buildCSPHeader();
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("style-src 'self' 'unsafe-inline'");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("img-src 'self' data:");
    });

    it('uses semicolons as directive separators', () => {
      const csp = buildCSPHeader();
      const parts = csp.split('; ');
      expect(parts).toHaveLength(5);
    });
  });

  describe('parseWindowBounds', () => {
    it('parses valid bounds JSON', () => {
      const bounds = { x: 100, y: 200, width: 800, height: 600 };
      const result = parseWindowBounds(JSON.stringify(bounds), undefined);
      expect(result.bounds).toEqual(bounds);
      expect(result.maximized).toBe(false);
    });

    it('parses maximized state', () => {
      const result = parseWindowBounds(undefined, 'true');
      expect(result.bounds).toBeNull();
      expect(result.maximized).toBe(true);
    });

    it('handles undefined inputs', () => {
      const result = parseWindowBounds(undefined, undefined);
      expect(result.bounds).toBeNull();
      expect(result.maximized).toBe(false);
    });

    it('handles invalid JSON gracefully', () => {
      const result = parseWindowBounds('not json', 'also not json');
      expect(result.bounds).toBeNull();
      expect(result.maximized).toBe(false);
    });

    it('parses both bounds and maximized', () => {
      const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
      const result = parseWindowBounds(
        JSON.stringify(bounds),
        JSON.stringify(true),
      );
      expect(result.bounds).toEqual(bounds);
      expect(result.maximized).toBe(true);
    });
  });

  describe('isAllowedExternalUrl', () => {
    it('allows Google accounts URLs', () => {
      expect(isAllowedExternalUrl('https://accounts.google.com/o/oauth2/v2/auth?foo=bar')).toBe(true);
    });

    it('allows Google myaccount URLs', () => {
      expect(isAllowedExternalUrl('https://myaccount.google.com/permissions')).toBe(true);
    });

    it('allows Google support URLs', () => {
      expect(isAllowedExternalUrl('https://support.google.com/tasks')).toBe(true);
    });

    it('allows Google Cloud console URLs', () => {
      expect(isAllowedExternalUrl('https://console.cloud.google.com/apis')).toBe(true);
    });

    it('rejects arbitrary HTTPS URLs', () => {
      expect(isAllowedExternalUrl('https://evil.example.com')).toBe(false);
    });

    it('rejects HTTP URLs even on allowlisted domains', () => {
      expect(isAllowedExternalUrl('http://accounts.google.com')).toBe(false);
    });

    it('rejects javascript: URLs', () => {
      expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    });

    it('rejects file: URLs', () => {
      expect(isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
    });

    it('rejects empty string', () => {
      expect(isAllowedExternalUrl('')).toBe(false);
    });

    it('rejects malformed URLs', () => {
      expect(isAllowedExternalUrl('not-a-url')).toBe(false);
    });

    it('rejects subdomain spoofing', () => {
      expect(isAllowedExternalUrl('https://accounts.google.com.evil.com')).toBe(false);
    });
  });
});
