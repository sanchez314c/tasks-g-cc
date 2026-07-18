# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 0.x     | Yes       |

## Reporting a Vulnerability

If you find a security vulnerability in TaskDeck, please report it privately.

**Do not open a public GitHub issue.**

Email: jason@jasonpaulmichaels.co

Include:
- Description of the vulnerability
- Steps to reproduce
- Potential impact
- Suggested fix if you have one

You should receive a response within 48 hours. If the vulnerability is confirmed,
a fix will be prioritized and you will be credited in the release notes (unless
you prefer to stay anonymous).

## Security Design

TaskDeck stores Google OAuth tokens encrypted via Electron's `safeStorage` API,
which delegates to the OS keyring (gnome-keyring, KWallet, etc.). If no secure
keyring backend is available, TaskDeck refuses to store credentials rather than
falling back to plaintext.

All Google API calls route through the main process. The renderer is fully
sandboxed (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`)
and has no direct network or filesystem access. IPC payloads are validated with
Zod schemas before processing.

No telemetry, analytics, or crash reporting data is sent anywhere. All data
stays on your machine and in your Google account.
