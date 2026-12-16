<p align="left">
  <img src="public/favicon.svg" width="44" height="44" alt="Slotin logo" />
</p>

# Slotin

A fast, **zero-login**, privacy-first team meeting scheduler built on **React + Vite + Tailwind CSS + Hono + Cloudflare Workers & D1**.

Designed for teams that coordinate on **Discord** or **GitHub** and need **different allowed time windows per day** without forcing accounts, ads, or open ports on a home server.

---

## Key Features

- **Custom per-day allowed windows:** Pick arbitrary dates and define different possible time frames per day (including multiple disjoint windows on the same day) in `15m`, `30m`, or `60m` steps.
- **Blind-by-default voting:** Teammates only see their own painted slots until they toggle **Show team availability**, preventing anchoring bias.
- **Preselected roster & unified identity:** Optionally preselect teammate names; each member claims their name once and stays locked into that identity across both the availability timeline (`/p/:id`) and confirmation poll (`/c/:id`).
- **Owner Dashboard:** Track response rates, inspect live overlap bars, read participant notes/absence reasons, add/remove roster members, release identity claims, lock voting, or permanently delete a poll.
- **Multi-meeting weekly confirmation:** Confirm one or multiple meeting times from a single weekly poll with multi-event **`.ics` calendar export** and **Discord Markdown** copy (`<t:UNIX:F>` + `<t:UNIX:R>`).
- **Light & Dark Mode:** Minimal Cobalt-Navy + Obsidian UI with OS preference detection and zero-flash reload.
- **Privacy & Security Hardened:** Self-hosted fonts (zero third-party requests), SHA-256 hashed owner/edit tokens with constant-time comparison, `#admin=`/`#edit=` hash-fragment magic links, strict HTTP security headers, optional `CREATE_POLL_SECRET`, and optional Cron `RETENTION_DAYS` cleanup.

---

## Architecture

```text
Browser (React + Tailwind SPA)
   │  HTTPS + Security Headers
   ▼
Cloudflare Worker (Hono REST API + Static Assets)
   │  Parameterized SQL (.bind)
   ▼
Cloudflare D1 (SQLite — Local simulator in dev, Global edge in prod)
```

---

## Run Locally (Zero Open Ports)

Local development binds strictly to `127.0.0.1:5173` (loopback only) using Cloudflare's local D1 SQLite simulator:

```bash
pnpm install
cp wrangler.example.jsonc wrangler.jsonc
pnpm run db:migrate:local
pnpm dev
```

Open `http://127.0.0.1:5173` in your browser.

---

## Self-Host on Cloudflare Workers (Free Tier)

1. Log in and create your D1 database:
   ```bash
   npx wrangler login
   npx wrangler d1 create slotin-db
   ```
2. Copy `wrangler.example.jsonc` to `wrangler.jsonc` and paste your `database_id`.
3. Apply the SQL migrations and deploy:
   ```bash
   pnpm run db:migrate:remote
   pnpm run deploy
   ```

### Optional Production Hardening

- **Require a passcode to create new polls** (voting remains login-free):
  ```bash
  npx wrangler secret put CREATE_POLL_SECRET
  ```
- **Auto-delete polls older than N days:** Set `RETENTION_DAYS` (e.g. `90`) in Cloudflare Worker variables and uncomment `triggers.crons` in `wrangler.jsonc`.
- **Rate limiting:** Add a Cloudflare WAF rate-limiting rule on `POST /api/*` (free tier).

See [SECURITY.md](SECURITY.md) for the full threat model and self-hosting checklist.

---

## Tests & Build

```bash
pnpm test
pnpm run build
```

## License

[MIT](LICENSE)
