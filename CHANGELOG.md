# Changelog

All notable changes to Slotin will be documented in this file.

## [1.0.0] - 2026-12-16

### Added
- Per-day custom allowed time windows (supporting multiple disjoint windows per day) with `15m`, `30m`, and `60m` slot steps.
- Blind-by-default availability voting with a **Show team availability** switch and smooth range-interpolated drag-to-paint grid.
- Preselected team roster with locked-in, unified teammate identity across availability (`/p/:id`) and confirmation (`/c/:id`) polls.
- Dedicated **Owner Dashboard** with KPI metrics, live availability overview, participant notes/reasons, add/remove roster members, claim release, lock/unlock, permanent poll deletion, and multi-meeting confirmation (`.ics` multi-event export + Discord Markdown with `<t:UNIX:F>` & `<t:UNIX:R>` timestamps).
- Refined **Minimal Light & Dark Mode** (Cobalt-Navy + Obsidian) with OS preference detection and zero-flash reload.
- Live-synced **My Polls** modal backed by batched D1 summary queries.
- Production security hardening: SHA-256 hashed tokens with constant-time comparison, `#admin=`/`#edit=` hash-fragment magic links, HTTP security headers (`CSP`, `Referrer-Policy`, `X-Frame-Options`, `HSTS`), self-hosted `Plus Jakarta Sans` font, optional `CREATE_POLL_SECRET`, and optional Cron `RETENTION_DAYS` auto-cleanup.
