# Changelog

All notable changes to Slotin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-16

### Added
- **Per-day custom allowed windows:** Pick arbitrary dates and define different possible time frames per day (including multiple disjoint windows per day) in `15m`, `30m`, or `60m` steps.
- **Blind-by-default availability grid:** Teammates only see their own painted slots until toggling **Show team availability**, with smooth range-interpolated drag-to-paint across mouse and touch.
- **Preselected roster & unified identity:** Optionally preselect teammate names; claiming a name locks that identity across both the availability timeline (`/p/:id`) and confirmation poll (`/c/:id`).
- **Confirmation polls (`/c/:id`):** 1-click confirmation poll creation from picked timeline slots or the Top 3, with **Available / If needed / Not available** voting, independent persistent **Confirm as final** toggles, and unified header navigation (`Timeline | Dashboard | Confirm poll`).
- **Owner Dashboard:** KPI overview, live availability heatmap inspector, participant notes/absence reasons, add/remove roster members, claim release, lock/unlock, permanent poll deletion, and multi-meeting weekly confirmation.
- **Discord & Calendar export:** Multi-event `.ics` calendar downloads and clean Discord Markdown summaries (`##` headers, inline `(4/5)` counts, poll description, and native `<t:UNIX:F>` + `<t:UNIX:R>` timestamps).
- **Minimal Light & Dark Mode + Branding:** Swiss Obsidian + Cobalt-Navy palette with OS preference detection, zero-flash reload, and the **Monolith Slot-S** SVG logo & favicon.
- **Live-synced My Polls modal:** Tracks every opened, voted, or owned poll with live response and confirmation counts.

### Security
- Unbiased base64url random tokens stored as **SHA-256 hashes** in D1 and verified with `crypto.subtle.timingSafeEqual`.
- `#admin=` / `#edit=` URL hash-fragment magic links (never sent to servers, logs, or `Referer` headers).
- Built-in per-IP rate limiting (`10` new polls / 10 min, `40` writes / min, `30` summaries / min) and 64 KB request payload limit (`HTTP 413`).
- Strict HTTP security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`, and `X-Robots-Tag: noindex, nofollow` on poll/API routes).
- Self-hosted `Plus Jakarta Sans` font with zero third-party network calls, optional `CREATE_POLL_SECRET`, and optional Cron `RETENTION_DAYS` auto-purge.

### Infrastructure & Docs
- GitHub Actions CI (`verify`: unit tests, TypeScript build, production `pnpm audit`) and secret-based Cloudflare Workers + D1 auto-deploy workflow (`deploy.yml`).
- Grouped Dependabot updates, MIT `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue/PR templates, and `wrangler.example.jsonc`.
