# Security Policy

## Security Model

Slotin is designed as a **zero-login, privacy-first** meeting scheduler:

- **Owner & Participant Identity:** Poll creation issues a 192-bit random `adminToken`; participant claims issue a 160-bit random `editToken`. Both are stored as **SHA-256 hashes** in Cloudflare D1 and verified with constant-time comparison (`crypto.subtle.timingSafeEqual`).
- **No Server-Side Token Leakage:** Private owner links (`#admin=...`) and personal edit links (`#edit=...`) use URL hash fragments so tokens are never transmitted in HTTP requests, server logs, or `Referer` headers.
- **Browser Hardening:** All responses set `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and `Strict-Transport-Security` (over HTTPS). Fonts are self-hosted with zero third-party requests.
- **Database Safety:** All D1 SQL queries use parameterized `.bind()` statements.

## Self-Hosting Hardening Checklist

When hosting Slotin publicly on Cloudflare Workers:

1. **Restrict Poll Creation (Recommended for private teams):**

   ```bash
   npx wrangler secret put CREATE_POLL_SECRET
   ```

   When set, creating new polls requires the passcode (voting via shared `/p/<id>` links remains login-free).
2. **Enable Cloudflare Rate Limiting:** Add a Cloudflare WAF rate-limiting rule on `POST /api/*` (e.g., 20 requests/minute/IP) to prevent spam or D1 quota abuse.
3. **Configure Data Retention (Optional):** Set `RETENTION_DAYS` (e.g., `90`) and enable the `triggers.crons` schedule in `wrangler.jsonc` to automatically purge expired polls.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities. Instead, use **GitHub Private Vulnerability Reporting** under the repository's **Security → Advisories** tab.
