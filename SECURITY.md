# Security Policy

## Security Model

Slotin is designed as a **zero-login, privacy-first** meeting scheduler:

- **Owner & Participant Identity:** Poll creation issues a 192-bit random `adminToken`; participant claims issue a 160-bit random `editToken`. Both are stored as **SHA-256 hashes** in Cloudflare D1 and verified with constant-time comparison (`crypto.subtle.timingSafeEqual`).
- **No Server-Side Token Leakage:** Private owner links (`#admin=...`) and personal edit links (`#edit=...`) use URL hash fragments so tokens are never transmitted in HTTP requests, server logs, or `Referer` headers.
- **Browser Hardening:** All responses set `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and `Strict-Transport-Security` (over HTTPS). Poll routes (`/p/*`, `/c/*`, `/api/*`) also send `X-Robots-Tag: noindex, nofollow`. Fonts are self-hosted with zero third-party requests.
- **API & Database Safety:** All D1 SQL queries use parameterized `.bind()` statements; `POST`/`PUT`/`PATCH` API bodies are capped at 64 KB (`HTTP 413`), and a built-in per-IP rate limiter protects poll creation (`10` / 10 min) and writes (`40` / min) out of the box with zero configuration.

## Optional Self-Hosting Extras

Slotin is ready to run securely on Cloudflare Workers Free (`*.workers.dev`) with no extra setup. If you want additional controls:

1. **Optional Poll-Creation Passcode:** Set `CREATE_POLL_SECRET` (`npx wrangler secret put CREATE_POLL_SECRET`) if you want to restrict who can create new polls. Voting on shared `/p/<id>` links stays login-free.
2. **Optional Auto-Purge Retention:** Set `RETENTION_DAYS` (e.g. `90`) in Worker Variables and uncomment `triggers.crons` in `wrangler.jsonc` to automatically delete expired polls daily.
3. **Custom Domain + WAF:** If you attach a custom domain under **Settings → Domains & Routes**, you can optionally disable `*.workers.dev` and add Cloudflare WAF rules.
4. **D1 Backups:** Export a snapshot anytime with `npx wrangler d1 export slotin-db --remote --output=backup.sql`.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities. Instead, use **GitHub Private Vulnerability Reporting** under the repository's **Security → Advisories** tab.
