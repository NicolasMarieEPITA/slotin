<p align="left">
  <img src="public/favicon.svg" width="44" height="44" alt="Slotin logo" />
</p>

# Slotin

A fast, zero-login team meeting scheduler with custom per-day time windows, blind-by-default voting, Discord timestamps, and `.ics` export — powered by **Cloudflare Workers & D1**.

**Live app:** [app.slotin.workers.dev](https://app.slotin.workers.dev)

Designed for teams that coordinate on **Discord** or **GitHub** and need **different allowed time windows per day** without forcing accounts, ads, or open ports on a home server.

---

## Preview

<!-- Optional: drag-and-drop slotin-v1-directors-cut.mp4 into GitHub's web editor and paste the generated https://github.com/user-attachments/assets/... URL on its own line below to embed an inline video player. -->

<https://github.com/user-attachments/assets/8d181738-ea9d-43b1-b8a7-79a8942961ff>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/04-team-heatmap-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/03-team-heatmap-light.png" />
  <img alt="Slotin team availability heatmap and top 3 meeting times" src="docs/screenshots/03-team-heatmap-light.png" />
</picture>

|                                       Custom Per-Day Windows & Roster                                        |                                          Blind-by-Default Voting                                          |
| :----------------------------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------------------: |
| ![Create poll with custom per-day windows and preselected roster](docs/screenshots/01-create-poll-light.png) | ![Blind-by-default voting before revealing team availability](docs/screenshots/02-blind-voting-light.png) |

|                               Team Overlap Heatmap (Dark Mode)                                |                                                      Owner Dashboard                                                      |
| :-------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------------: |
| ![Team availability heatmap in Obsidian dark mode](docs/screenshots/04-team-heatmap-dark.png) | ![Owner dashboard with KPIs, multi-meeting confirmation, and live overview](docs/screenshots/05-owner-dashboard-dark.png) |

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

### Option 1 — Deploy from Your Terminal (Fastest)

1. Log in and create your D1 database:

   ```bash
   npx wrangler login
   npx wrangler d1 create slotin-db
   ```

2. Copy `wrangler.example.jsonc` to `wrangler.jsonc` and replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` with your `database_id`.
3. Apply the SQL migrations and deploy:

   ```bash
   pnpm run db:migrate:remote
   pnpm run deploy
   ```

### Option 2 — Auto-Deploy via GitHub Actions (Recommended for Forks)

Keep `wrangler.jsonc` gitignored so your personal `database_id` is never committed:

1. Create your D1 database once (`npx wrangler d1 create slotin-db`).
2. Create a Cloudflare API Token (**Profile → API Tokens → Create Token → Edit Cloudflare Workers template** + add **`Account → D1 → Edit`**).
3. In your GitHub fork (**Settings → Secrets and variables → Actions → Repository secrets**), add:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `D1_DATABASE_ID`
4. Every push to `main` automatically runs tests, builds, applies pending D1 migrations, and deploys via `.github/workflows/deploy.yml`.

---

### Security & Privacy (Works Out of the Box)

Slotin is hardened by default with **zero extra configuration needed**, even on a free `*.workers.dev` URL:

- **Automatic DDoS & spam protection:** Cloudflare’s edge absorbs network DDoS attacks for free, the **Workers Free** plan hard-caps at 100k req/day (no surprise bills), and Slotin includes a built-in per-IP rate limiter (`10` new polls / 10 min, `40` votes/edits / min).
- **Privacy & browser security:** Self-hosted fonts (zero third-party calls), SHA-256 hashed tokens with constant-time comparison, `#admin=`/`#edit=` hash-fragment magic links, `X-Robots-Tag: noindex, nofollow` on polls, 64 KB payload limits, and strict HTTP security headers (`CSP`, `Referrer-Policy`, `X-Frame-Options`, `HSTS`).

#### Optional Extras (Only If You Want Them)

- **Require a passcode to create polls:** Set `CREATE_POLL_SECRET` as a Worker Secret (`npx wrangler secret put CREATE_POLL_SECRET`). Voting on shared `/p/<id>` links remains login-free.
- **Auto-delete old polls:** Add `RETENTION_DAYS` (e.g. `90`) in Worker Variables and uncomment `triggers.crons` in `wrangler.example.jsonc` / `wrangler.jsonc`.
- **Custom Domain:** Attach your own domain under **Worker → Settings → Domains & Routes → Add Custom Domain** (you can then also add Cloudflare WAF rules if desired).

See [SECURITY.md](SECURITY.md) for the full threat model.

---

## Tests & Build

```bash
pnpm test
pnpm run build
```

## License

[MIT](LICENSE)
