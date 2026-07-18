# Contributing to TaskDeck

Thanks for wanting to contribute. This document covers the basics.

## Getting Started

1. Fork the repo and clone your fork
2. Run `npm install` to install dependencies
3. Run `npx electron-rebuild` to build the native SQLite module
4. Run `npm test` to confirm everything passes

## Development Workflow

- Write tests first. Every PR needs tests for new or changed behavior.
- Run `npm run typecheck` before pushing. Zero type errors, zero `any` types.
- Run `npm run lint` and fix all issues.
- Keep commits atomic and focused. One logical change per commit.

## Pull Requests

- Target the `main` branch
- Include a clear description of what changed and why
- Link related issues if they exist
- All CI checks must pass

## Code Style

- TypeScript strict mode, no exceptions
- Zod schemas for all IPC boundaries
- No external state management libraries (React Context only)
- Raw SQL with prepared statements (no ORMs)
- Tests use vitest + @testing-library/react

## Reporting Bugs

Use the bug report template in `.github/ISSUE_TEMPLATE/`. Include:
- Steps to reproduce
- Expected vs actual behavior
- OS and desktop environment (GNOME, KDE, etc.)
- Relevant log output from `~/.config/taskdeck/logs/`

## Security Issues

Do NOT open a public issue for security vulnerabilities. See `SECURITY.md` for reporting instructions.
