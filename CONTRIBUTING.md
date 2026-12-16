# Contributing to Slotin

Thank you for your interest in contributing to Slotin!

## Local Development

Slotin runs completely locally on `127.0.0.1:5173` (no Cloudflare account or open ports required):

```bash
pnpm install
cp wrangler.example.jsonc wrangler.jsonc
pnpm run db:migrate:local
pnpm dev
```

## Quality Checks

Before opening a pull request, make sure all checks pass:

```bash
pnpm test
pnpm run build
```

## Guidelines

- Keep the core scheduling logic in `src/shared/schedule.ts` pure, deterministic, and unit-tested.
- Maintain zero external tracking/analytics and self-hosted assets.
- Never commit personal `database_id` values or `.wrangler/` local state files.
- Keep pull requests focused, clear, and small where possible.
