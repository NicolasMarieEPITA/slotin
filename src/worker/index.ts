import { Hono } from 'hono';
import type {
  ConfirmOption,
  ConfirmPoll,
  ConfirmVote,
  ConfirmVoteChoice,
  CreateConfirmPollPayload,
  CreatePollPayload,
  LivePollSummary,
  ParticipantResponse,
  Poll,
  PollStatus,
  SaveConfirmVotePayload,
  SaveResponsePayload,
  SettledWindow,
  SlotMinutes,
} from '../shared/types';

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Optional shared passcode required to create new polls on self-hosted instances */
  CREATE_POLL_SECRET?: string;
  /** Optional retention window in days for scheduled cron cleanup (e.g. "90") */
  RETENTION_DAYS?: string;
}

interface PollRow {
  id: string;
  title: string;
  description: string;
  organizer_tz: string;
  slot_minutes: number;
  allowed_slots_json: string;
  roster_json: string;
  admin_token: string;
  status: string;
  is_locked: number;
  settled_start_utc: number | null;
  settled_end_utc: number | null;
  settled_windows_json: string | null;
  active_confirm_poll_id: string | null;
  created_at: number;
}

interface ResponseRow {
  id: string;
  poll_id: string;
  participant_name: string;
  available_slots_json: string;
  note: string;
  cant_attend: number;
  edit_token: string;
  updated_at: number;
}

interface ConfirmPollRow {
  id: string;
  source_poll_id: string | null;
  title: string;
  description: string;
  options_json: string;
  roster_json: string;
  admin_token: string;
  created_at: number;
}

interface ConfirmVoteRow {
  id: string;
  confirm_poll_id: string;
  participant_name: string;
  votes_json: string;
  note: string;
  edit_token: string;
  updated_at: number;
}

const VALID_SLOT_MINUTES = new Set<number>([15, 30, 60]);
const VALID_CONFIRM_CHOICES = new Set<string>(['yes', 'maybe', 'no']);
const MAX_ALLOWED_SLOTS = 1000;
const MAX_SETTLED_WINDOWS = 20;
const MAX_SUMMARY_IDS = 25;
const MAX_API_BODY_BYTES = 64 * 1024; // 64 KB
const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 chars (exact divisor of 256 -> zero modulo bias)
const HASH_PREFIX = 'sha256:';

/* Lightweight built-in per-IP rate limiter (works out of the box on *.workers.dev with zero config) */
interface RateBucket {
  count: number;
  resetAt: number;
}
const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 2000;

function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      rateBuckets.clear();
    }
  }

  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const xff = req.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return 'local';
}

function generateId(length = 10): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ID_ALPHABET[bytes[i] & 31];
  }
  return out;
}

/** Generates a 192-bit URL-safe random secret token (zero modulo bias). */
function generateSecretToken(numBytes = 24): string {
  const bytes = new Uint8Array(numBytes);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hashToken(rawToken: string): Promise<string> {
  const encoded = new TextEncoder().encode(rawToken);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${HASH_PREFIX}${hex}`;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.byteLength !== bBytes.byteLength) return false;
  // Cloudflare Workers supports crypto.subtle.timingSafeEqual
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: ArrayBufferView, y: ArrayBufferView) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(aBytes, bBytes);
  }
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

/**
 * Verifies an incoming plaintext token against a stored token (supports both new `sha256:` hashes
 * and legacy plaintext rows so existing polls continue working seamlessly).
 */
async function verifyToken(stored: string | null | undefined, incoming: string): Promise<boolean> {
  if (!stored || !incoming) return false;
  if (stored.startsWith(HASH_PREFIX)) {
    const incomingHashed = await hashToken(incoming);
    return timingSafeEqualStrings(stored, incomingHashed);
  }
  return timingSafeEqualStrings(stored, incoming);
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function safeDecodeParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
}

function sanitizeRoster(roster?: string[]): string[] {
  if (!Array.isArray(roster)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of roster) {
    const clean = String(raw ?? '').trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}

function rowToPoll(row: PollRow): Poll {
  let settledWindows: SettledWindow[] = [];
  try {
    const parsed = JSON.parse(row.settled_windows_json || '[]') as SettledWindow[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      settledWindows = parsed;
    }
  } catch {
    settledWindows = [];
  }
  if (
    settledWindows.length === 0 &&
    row.settled_start_utc !== null &&
    row.settled_end_utc !== null
  ) {
    settledWindows = [
      {
        id: 'legacy-1',
        startUtc: row.settled_start_utc,
        endUtc: row.settled_end_utc,
      },
    ];
  }

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    organizerTz: row.organizer_tz,
    slotMinutes: row.slot_minutes as SlotMinutes,
    allowedSlots: JSON.parse(row.allowed_slots_json) as number[],
    roster: JSON.parse(row.roster_json || '[]') as string[],
    status: (settledWindows.length > 0 || row.status === 'settled' ? 'settled' : 'open') as PollStatus,
    isLocked: Boolean(row.is_locked),
    settledWindows,
    activeConfirmPollId: row.active_confirm_poll_id,
    createdAt: row.created_at,
  };
}

function rowToResponse(row: ResponseRow): ParticipantResponse {
  return {
    id: row.id,
    pollId: row.poll_id,
    participantName: row.participant_name,
    availableSlots: JSON.parse(row.available_slots_json) as number[],
    note: row.note || '',
    cantAttend: Boolean(row.cant_attend),
    isClaimed: Boolean(row.edit_token),
    updatedAt: row.updated_at,
  };
}

function rowToConfirmPoll(row: ConfirmPollRow): ConfirmPoll {
  return {
    id: row.id,
    sourcePollId: row.source_poll_id,
    title: row.title,
    description: row.description,
    options: JSON.parse(row.options_json) as ConfirmOption[],
    roster: JSON.parse(row.roster_json || '[]') as string[],
    createdAt: row.created_at,
  };
}

function rowToConfirmVote(row: ConfirmVoteRow): ConfirmVote {
  return {
    id: row.id,
    confirmPollId: row.confirm_poll_id,
    participantName: row.participant_name,
    votes: JSON.parse(row.votes_json) as Record<string, ConfirmVoteChoice>,
    note: row.note || '',
    isClaimed: Boolean(row.edit_token),
    updatedAt: row.updated_at,
  };
}

async function fetchResponseRows(db: D1Database, pollId: string): Promise<ResponseRow[]> {
  const { results } = await db
    .prepare(
      'SELECT id, poll_id, participant_name, available_slots_json, note, cant_attend, edit_token, updated_at FROM responses WHERE poll_id = ? ORDER BY updated_at ASC',
    )
    .bind(pollId)
    .all<ResponseRow>();
  return results;
}

async function fetchConfirmVoteRows(
  db: D1Database,
  confirmPollId: string,
): Promise<ConfirmVoteRow[]> {
  const { results } = await db
    .prepare(
      'SELECT id, confirm_poll_id, participant_name, votes_json, note, edit_token, updated_at FROM confirm_votes WHERE confirm_poll_id = ? ORDER BY updated_at ASC',
    )
    .bind(confirmPollId)
    .all<ConfirmVoteRow>();
  return results;
}

async function findMatchingEditRow<T extends { edit_token: string }>(
  rows: T[],
  incomingToken: string,
): Promise<T | undefined> {
  if (!incomingToken) return undefined;
  for (const r of rows) {
    if (await verifyToken(r.edit_token, incomingToken)) {
      return r;
    }
  }
  return undefined;
}

const POLL_SELECT_COLS = `id, title, description, organizer_tz, slot_minutes, allowed_slots_json,
  roster_json, admin_token, status, is_locked, settled_start_utc,
  settled_end_utc, settled_windows_json, active_confirm_poll_id, created_at`;

const app = new Hono<{ Bindings: Env }>();

/* Global HTTP Security Headers + Robots + Payload Size Guard */
app.use('*', async (c, next) => {
  const path = new URL(c.req.url).pathname;

  if (
    path.startsWith('/api/') &&
    (c.req.method === 'POST' || c.req.method === 'PUT' || c.req.method === 'PATCH')
  ) {
    const contentLength = Number(c.req.header('Content-Length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_API_BODY_BYTES) {
      return c.json({ error: 'Request payload too large (max 64 KB).' }, 413);
    }

    const ip = getClientIp(c.req.raw);
    let limit = { allowed: true, retryAfterSec: 0 };
    if (path === '/api/polls' && c.req.method === 'POST') {
      limit = checkRateLimit(`create:${ip}`, 10, 10 * 60 * 1000);
    } else if (path === '/api/polls/summary' && c.req.method === 'POST') {
      limit = checkRateLimit(`summary:${ip}`, 30, 60 * 1000);
    } else {
      limit = checkRateLimit(`write:${ip}`, 40, 60 * 1000);
    }

    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json(
        { error: 'Too many requests. Please wait a moment and try again.' },
        429,
      );
    }
  }

  await next();

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
  );
  if (path.startsWith('/api/') || path.startsWith('/p/') || path.startsWith('/c/')) {
    c.header('X-Robots-Tag', 'noindex, nofollow');
  }
  if (new URL(c.req.url).protocol === 'https:') {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
});

app.get('/api/health', (c) => c.json({ ok: true }));

app.get('/api/config', (c) =>
  c.json({
    requireCreateSecret: Boolean(c.env.CREATE_POLL_SECRET?.trim()),
  }),
);

/* ============================================================================
   AVAILABILITY POLLS (/api/polls)
   ============================================================================ */

app.post('/api/polls', async (c) => {
  const requiredSecret = c.env.CREATE_POLL_SECRET?.trim();
  if (requiredSecret) {
    const provided = c.req.header('X-Create-Secret') ?? '';
    if (!timingSafeEqualStrings(requiredSecret, provided)) {
      return c.json({ error: 'Invalid or missing team creation passcode.' }, 403);
    }
  }

  let body: CreatePollPayload;
  try {
    body = await c.req.json<CreatePollPayload>();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const title = (body.title ?? '').trim();
  const description = (body.description ?? '').trim();
  const organizerTz = (body.organizerTz ?? '').trim();
  const slotMinutes = Number(body.slotMinutes);
  const roster = sanitizeRoster(body.roster);

  if (!title || title.length > 120) {
    return c.json({ error: 'Title must be between 1 and 120 characters.' }, 400);
  }
  if (description.length > 500) {
    return c.json({ error: 'Description must be 500 characters or fewer.' }, 400);
  }
  if (!organizerTz || !isValidTimeZone(organizerTz)) {
    return c.json({ error: 'A valid IANA timezone is required.' }, 400);
  }
  if (!VALID_SLOT_MINUTES.has(slotMinutes)) {
    return c.json({ error: 'Slot length must be 15, 30, or 60 minutes.' }, 400);
  }
  if (!Array.isArray(body.allowedSlots) || body.allowedSlots.length === 0) {
    return c.json({ error: 'Select at least one allowed time slot.' }, 400);
  }

  const cleanedSlots = Array.from(
    new Set(
      body.allowedSlots.filter(
        (n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0,
      ),
    ),
  ).sort((a, b) => a - b);

  if (cleanedSlots.length === 0) {
    return c.json({ error: 'Allowed time slots are invalid.' }, 400);
  }
  if (cleanedSlots.length > MAX_ALLOWED_SLOTS) {
    return c.json({ error: `Too many time slots (max ${MAX_ALLOWED_SLOTS}).` }, 400);
  }

  const id = generateId(10);
  const rawAdminToken = generateSecretToken(24);
  const hashedAdminToken = await hashToken(rawAdminToken);
  const createdAt = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `INSERT INTO polls (
      id, title, description, organizer_tz, slot_minutes, allowed_slots_json,
      roster_json, admin_token, status, is_locked, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?)`,
  )
    .bind(
      id,
      title,
      description,
      organizerTz,
      slotMinutes,
      JSON.stringify(cleanedSlots),
      JSON.stringify(roster),
      hashedAdminToken,
      createdAt,
    )
    .run();

  const poll: Poll = {
    id,
    title,
    description,
    organizerTz,
    slotMinutes: slotMinutes as SlotMinutes,
    allowedSlots: cleanedSlots,
    roster,
    status: 'open',
    isLocked: false,
    settledWindows: [],
    activeConfirmPollId: null,
    createdAt,
  };

  return c.json({ id, adminToken: rawAdminToken, poll }, 201);
});

/* Batched live summary (2 SQL queries max instead of N+1) */
app.post('/api/polls/summary', async (c) => {
  let body: { pollIds?: string[]; confirmPollIds?: string[] };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const pollIds = Array.isArray(body.pollIds)
    ? Array.from(new Set(body.pollIds.map((x) => String(x).trim()).filter(Boolean))).slice(
        0,
        MAX_SUMMARY_IDS,
      )
    : [];
  const confirmPollIds = Array.isArray(body.confirmPollIds)
    ? Array.from(new Set(body.confirmPollIds.map((x) => String(x).trim()).filter(Boolean))).slice(
        0,
        MAX_SUMMARY_IDS,
      )
    : [];

  const summaries: LivePollSummary[] = [];

  if (pollIds.length > 0) {
    const placeholders = pollIds.map(() => '?').join(', ');
    const { results } = await c.env.DB.prepare(
      `SELECT p.id, p.title, p.roster_json, p.status, p.is_locked,
              p.settled_start_utc, p.settled_end_utc, p.settled_windows_json, p.created_at,
              COUNT(r.id) as response_count
       FROM polls p
       LEFT JOIN responses r ON r.poll_id = p.id
       WHERE p.id IN (${placeholders})
       GROUP BY p.id`,
    )
      .bind(...pollIds)
      .all<{
        id: string;
        title: string;
        roster_json: string;
        status: string;
        is_locked: number;
        settled_start_utc: number | null;
        settled_end_utc: number | null;
        settled_windows_json: string | null;
        created_at: number;
        response_count: number;
      }>();

    for (const row of results) {
      let settledCount = 0;
      try {
        const parsed = JSON.parse(row.settled_windows_json || '[]') as unknown[];
        if (Array.isArray(parsed)) settledCount = parsed.length;
      } catch {
        settledCount = 0;
      }
      if (settledCount === 0 && row.settled_start_utc !== null && row.settled_end_utc !== null) {
        settledCount = 1;
      }
      const roster = JSON.parse(row.roster_json || '[]') as string[];
      summaries.push({
        id: row.id,
        kind: 'poll',
        title: row.title,
        status: (settledCount > 0 || row.status === 'settled' ? 'settled' : 'open') as PollStatus,
        isLocked: Boolean(row.is_locked),
        responseCount: Number(row.response_count ?? 0),
        rosterCount: roster.length,
        settledCount,
        createdAt: row.created_at,
      });
    }
  }

  if (confirmPollIds.length > 0) {
    const placeholders = confirmPollIds.map(() => '?').join(', ');
    const { results } = await c.env.DB.prepare(
      `SELECT cp.id, cp.title, cp.roster_json, cp.created_at,
              COUNT(cv.id) as vote_count
       FROM confirm_polls cp
       LEFT JOIN confirm_votes cv ON cv.confirm_poll_id = cp.id
       WHERE cp.id IN (${placeholders})
       GROUP BY cp.id`,
    )
      .bind(...confirmPollIds)
      .all<{
        id: string;
        title: string;
        roster_json: string;
        created_at: number;
        vote_count: number;
      }>();

    for (const row of results) {
      const roster = JSON.parse(row.roster_json || '[]') as string[];
      summaries.push({
        id: row.id,
        kind: 'confirm',
        title: `${row.title} (Confirm)`,
        status: 'open',
        isLocked: false,
        responseCount: Number(row.vote_count ?? 0),
        rosterCount: roster.length,
        settledCount: 0,
        createdAt: row.created_at,
      });
    }
  }

  return c.json({ summaries });
});

app.get('/api/polls/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(`SELECT ${POLL_SELECT_COLS} FROM polls WHERE id = ?`)
    .bind(id)
    .first<PollRow>();

  if (!row) {
    return c.json({ error: 'Poll not found.' }, 404);
  }

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  const editHeader = c.req.header('X-Edit-Token') ?? '';
  const isOwner = await verifyToken(row.admin_token, adminHeader);

  const responseRows = await fetchResponseRows(c.env.DB, id);
  const myRow = await findMatchingEditRow(responseRows, editHeader);

  const claimedNames = responseRows
    .filter((r) => Boolean(r.edit_token))
    .map((r) => r.participant_name);

  return c.json({
    poll: rowToPoll(row),
    responses: responseRows.map(rowToResponse),
    isOwner,
    myParticipantName: myRow ? myRow.participant_name : null,
    claimedNames,
  });
});

/* Owner-only permanent poll deletion (cascades to responses & linked confirm polls) */
app.delete('/api/polls/:id', async (c) => {
  const pollId = c.req.param('id');
  const pollRow = await c.env.DB.prepare('SELECT admin_token FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(pollRow.admin_token, adminHeader))) {
    return c.json({ error: 'Only the poll owner can delete this poll.' }, 403);
  }

  // Delete linked confirmation polls (their confirm_votes cascade) and the poll (responses cascade)
  await c.env.DB.batch([
    c.env.DB.prepare(
      'DELETE FROM confirm_votes WHERE confirm_poll_id IN (SELECT id FROM confirm_polls WHERE source_poll_id = ?)',
    ).bind(pollId),
    c.env.DB.prepare('DELETE FROM confirm_polls WHERE source_poll_id = ?').bind(pollId),
    c.env.DB.prepare('DELETE FROM responses WHERE poll_id = ?').bind(pollId),
    c.env.DB.prepare('DELETE FROM polls WHERE id = ?').bind(pollId),
  ]);

  return c.json({ deleted: true });
});

app.put('/api/polls/:id/responses', async (c) => {
  const pollId = c.req.param('id');
  const pollRow = await c.env.DB.prepare(
    `SELECT id, allowed_slots_json, roster_json, admin_token, is_locked
     FROM polls WHERE id = ?`,
  )
    .bind(pollId)
    .first<Pick<PollRow, 'id' | 'allowed_slots_json' | 'roster_json' | 'admin_token' | 'is_locked'>>();

  if (!pollRow) {
    return c.json({ error: 'Poll not found.' }, 404);
  }

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  const editHeader = c.req.header('X-Edit-Token') ?? '';
  const isOwner = await verifyToken(pollRow.admin_token, adminHeader);

  if (pollRow.is_locked && !isOwner) {
    return c.json({ error: 'This poll is locked by the organizer.' }, 403);
  }

  let body: SaveResponsePayload;
  try {
    body = await c.req.json<SaveResponsePayload>();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const rawName = (body.participantName ?? '').trim();
  if (!rawName || rawName.length > 40) {
    return c.json({ error: 'Name must be between 1 and 40 characters.' }, 400);
  }
  const note = (body.note ?? '').trim().slice(0, 240);
  const cantAttend = Boolean(body.cantAttend);

  if (!Array.isArray(body.availableSlots)) {
    return c.json({ error: 'availableSlots must be an array.' }, 400);
  }

  const roster = JSON.parse(pollRow.roster_json || '[]') as string[];
  let participantName = rawName;
  if (roster.length > 0 && !isOwner) {
    const matched = roster.find((n) => n.toLowerCase() === rawName.toLowerCase());
    if (!matched) {
      return c.json({ error: 'Please select your name from the team roster.' }, 400);
    }
    participantName = matched;
  }

  const allRows = await fetchResponseRows(c.env.DB, pollId);

  if (!isOwner && editHeader) {
    const myClaimed = await findMatchingEditRow(allRows, editHeader);
    if (myClaimed && myClaimed.participant_name.toLowerCase() !== participantName.toLowerCase()) {
      return c.json(
        {
          error: `You are already signed in as ${myClaimed.participant_name}. Ask the poll owner to release your claim if you picked the wrong name.`,
        },
        403,
      );
    }
  }

  const existing = allRows.find(
    (r) => r.participant_name.toLowerCase() === participantName.toLowerCase(),
  );

  if (existing && existing.edit_token && !isOwner) {
    const ok = await verifyToken(existing.edit_token, editHeader);
    if (!ok) {
      return c.json(
        {
          error: `${existing.participant_name} has already been claimed. Use your personal edit link or ask the poll owner to release it.`,
        },
        403,
      );
    }
  }

  const allowedSet = new Set<number>(JSON.parse(pollRow.allowed_slots_json) as number[]);
  const validSlots = cantAttend
    ? []
    : Array.from(
        new Set(
          body.availableSlots.filter(
            (n): n is number => typeof n === 'number' && allowedSet.has(n),
          ),
        ),
      ).sort((a, b) => a - b);

  const now = Math.floor(Date.now() / 1000);
  let responseId: string;
  let storedTokenHash = existing?.edit_token ?? '';
  let rawIssuedToken: string | undefined;

  if (existing) {
    responseId = existing.id;
    if (!storedTokenHash && !isOwner) {
      rawIssuedToken = generateSecretToken(20);
      storedTokenHash = await hashToken(rawIssuedToken);
    }

    await c.env.DB.prepare(
      `UPDATE responses
       SET participant_name = ?, available_slots_json = ?, note = ?, cant_attend = ?, edit_token = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        participantName,
        JSON.stringify(validSlots),
        note,
        cantAttend ? 1 : 0,
        storedTokenHash,
        now,
        responseId,
      )
      .run();
  } else {
    responseId = generateId(12);
    rawIssuedToken = generateSecretToken(20);
    storedTokenHash = await hashToken(rawIssuedToken);
    await c.env.DB.prepare(
      `INSERT INTO responses (id, poll_id, participant_name, available_slots_json, note, cant_attend, edit_token, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        responseId,
        pollId,
        participantName,
        JSON.stringify(validSlots),
        note,
        cantAttend ? 1 : 0,
        storedTokenHash,
        now,
      )
      .run();
  }

  const updatedRows = await fetchResponseRows(c.env.DB, pollId);
  const responses = updatedRows.map(rowToResponse);
  const response = responses.find((r) => r.id === responseId);
  const claimedNames = updatedRows
    .filter((r) => Boolean(r.edit_token))
    .map((r) => r.participant_name);

  return c.json({
    response,
    responses,
    claimedNames,
    editToken: rawIssuedToken,
  });
});

app.delete('/api/polls/:id/responses/:name', async (c) => {
  const pollId = c.req.param('id');
  const name = safeDecodeParam(c.req.param('name'));
  if (!name) return c.json({ error: 'Invalid participant name.' }, 400);

  const pollRow = await c.env.DB.prepare('SELECT admin_token FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  const editHeader = c.req.header('X-Edit-Token') ?? '';
  const isOwner = await verifyToken(pollRow.admin_token, adminHeader);

  const target = await c.env.DB.prepare(
    'SELECT id, edit_token FROM responses WHERE poll_id = ? AND participant_name = ? COLLATE NOCASE',
  )
    .bind(pollId, name)
    .first<{ id: string; edit_token: string }>();

  if (target && !isOwner && !(await verifyToken(target.edit_token, editHeader))) {
    return c.json({ error: 'Only the poll owner or the participant can remove this response.' }, 403);
  }

  await c.env.DB.prepare(
    'DELETE FROM responses WHERE poll_id = ? AND participant_name = ? COLLATE NOCASE',
  )
    .bind(pollId, name)
    .run();

  const updatedRows = await fetchResponseRows(c.env.DB, pollId);
  return c.json({
    responses: updatedRows.map(rowToResponse),
    claimedNames: updatedRows.filter((r) => Boolean(r.edit_token)).map((r) => r.participant_name),
  });
});

/* Owner-only poll management endpoints */

app.post('/api/polls/:id/release-claim', async (c) => {
  const pollId = c.req.param('id');
  const pollRow = await c.env.DB.prepare('SELECT admin_token FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(pollRow.admin_token, adminHeader))) {
    return c.json({ error: 'Owner permission required.' }, 403);
  }

  let body: { participantName?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }
  const name = (body.participantName ?? '').trim();
  if (!name) return c.json({ error: 'participantName is required.' }, 400);

  // Release claim on BOTH the availability poll AND any linked confirmation polls
  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE responses SET edit_token = ? WHERE poll_id = ? AND participant_name = ? COLLATE NOCASE',
    ).bind('', pollId, name),
    c.env.DB.prepare(
      `UPDATE confirm_votes SET edit_token = ?
       WHERE confirm_poll_id IN (SELECT id FROM confirm_polls WHERE source_poll_id = ?)
         AND participant_name = ? COLLATE NOCASE`,
    ).bind('', pollId, name),
  ]);

  const updatedRows = await fetchResponseRows(c.env.DB, pollId);
  return c.json({
    responses: updatedRows.map(rowToResponse),
    claimedNames: updatedRows.filter((r) => Boolean(r.edit_token)).map((r) => r.participant_name),
  });
});

app.post('/api/polls/:id/roster', async (c) => {
  const pollId = c.req.param('id');
  const pollRow = await c.env.DB.prepare('SELECT admin_token, roster_json FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string; roster_json: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(pollRow.admin_token, adminHeader))) {
    return c.json({ error: 'Only the poll owner can modify the roster.' }, 403);
  }

  let body: { names?: string[] };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }
  const existing = JSON.parse(pollRow.roster_json || '[]') as string[];
  const merged = sanitizeRoster([...existing, ...(Array.isArray(body.names) ? body.names : [])]);

  await c.env.DB.prepare('UPDATE polls SET roster_json = ? WHERE id = ?')
    .bind(JSON.stringify(merged), pollId)
    .run();

  const updated = await c.env.DB.prepare(`SELECT ${POLL_SELECT_COLS} FROM polls WHERE id = ?`)
    .bind(pollId)
    .first<PollRow>();
  return c.json({ poll: rowToPoll(updated!) });
});

app.delete('/api/polls/:id/roster/:name', async (c) => {
  const pollId = c.req.param('id');
  const name = safeDecodeParam(c.req.param('name'));
  if (!name) return c.json({ error: 'Invalid roster name.' }, 400);
  const pollRow = await c.env.DB.prepare('SELECT admin_token, roster_json FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string; roster_json: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(pollRow.admin_token, adminHeader))) {
    return c.json({ error: 'Only the poll owner can modify the roster.' }, 403);
  }

  const existing = JSON.parse(pollRow.roster_json || '[]') as string[];
  const next = existing.filter((n) => n.toLowerCase() !== name.toLowerCase());

  await c.env.DB.prepare('UPDATE polls SET roster_json = ? WHERE id = ?')
    .bind(JSON.stringify(next), pollId)
    .run();

  const updated = await c.env.DB.prepare(`SELECT ${POLL_SELECT_COLS} FROM polls WHERE id = ?`)
    .bind(pollId)
    .first<PollRow>();
  return c.json({ poll: rowToPoll(updated!) });
});

app.post('/api/polls/:id/settle', async (c) => {
  const pollId = c.req.param('id');
  const pollRow = await c.env.DB.prepare('SELECT admin_token FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(pollRow.admin_token, adminHeader))) {
    return c.json({ error: 'Only the poll owner can settle meeting times.' }, 403);
  }

  let body: {
    windows?: Array<{ id?: string; label?: string; startUtc: number; endUtc: number }>;
    lock?: boolean;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const rawWindows = Array.isArray(body.windows) ? body.windows.slice(0, MAX_SETTLED_WINDOWS) : [];
  const cleaned: SettledWindow[] = [];

  for (const w of rawWindows) {
    if (
      !Number.isInteger(w?.startUtc) ||
      !Number.isInteger(w?.endUtc) ||
      w.endUtc <= w.startUtc
    ) {
      return c.json({ error: 'Invalid startUtc/endUtc in settled windows.' }, 400);
    }
    if (cleaned.some((x) => x.startUtc === w.startUtc && x.endUtc === w.endUtc)) continue;
    cleaned.push({
      id: w.id && String(w.id).trim() ? String(w.id).trim() : generateId(8),
      label: w.label ? String(w.label).trim().slice(0, 60) : undefined,
      startUtc: w.startUtc,
      endUtc: w.endUtc,
    });
  }
  cleaned.sort((a, b) => a.startUtc - b.startUtc);

  if (cleaned.length === 0) {
    await c.env.DB.prepare(
      `UPDATE polls
       SET status = 'open', is_locked = 0, settled_start_utc = NULL, settled_end_utc = NULL, settled_windows_json = '[]'
       WHERE id = ?`,
    )
      .bind(pollId)
      .run();
  } else {
    const lockSql = body.lock === undefined ? 'is_locked' : body.lock ? '1' : '0';
    await c.env.DB.prepare(
      `UPDATE polls
       SET status = 'settled',
           is_locked = ${lockSql},
           settled_start_utc = ?,
           settled_end_utc = ?,
           settled_windows_json = ?
       WHERE id = ?`,
    )
      .bind(cleaned[0].startUtc, cleaned[0].endUtc, JSON.stringify(cleaned), pollId)
      .run();
  }

  const updated = await c.env.DB.prepare(`SELECT ${POLL_SELECT_COLS} FROM polls WHERE id = ?`)
    .bind(pollId)
    .first<PollRow>();

  return c.json({ poll: rowToPoll(updated!) });
});

app.post('/api/polls/:id/lock', async (c) => {
  const pollId = c.req.param('id');
  const pollRow = await c.env.DB.prepare('SELECT admin_token FROM polls WHERE id = ?')
    .bind(pollId)
    .first<{ admin_token: string }>();
  if (!pollRow) return c.json({ error: 'Poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(pollRow.admin_token, adminHeader))) {
    return c.json({ error: 'Only the poll owner can lock or unlock this poll.' }, 403);
  }

  let body: { isLocked?: boolean };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }
  await c.env.DB.prepare('UPDATE polls SET is_locked = ? WHERE id = ?')
    .bind(body.isLocked ? 1 : 0, pollId)
    .run();

  const updated = await c.env.DB.prepare(`SELECT ${POLL_SELECT_COLS} FROM polls WHERE id = ?`)
    .bind(pollId)
    .first<PollRow>();

  return c.json({ poll: rowToPoll(updated!) });
});

/* ============================================================================
   CONFIRMATION POLLS (/api/confirm-polls)
   ============================================================================ */

app.post('/api/confirm-polls', async (c) => {
  let body: CreateConfirmPollPayload;
  try {
    body = await c.req.json<CreateConfirmPollPayload>();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const title = (body.title ?? '').trim();
  const description = (body.description ?? '').trim();
  const sourcePollId = body.sourcePollId ? String(body.sourcePollId).trim() : null;
  let roster = sanitizeRoster(body.roster);
  let rawAdminToken: string | undefined;
  let storedAdminToken: string;

  if (sourcePollId) {
    const sourcePoll = await c.env.DB.prepare(
      'SELECT admin_token, roster_json FROM polls WHERE id = ?',
    )
      .bind(sourcePollId)
      .first<{ admin_token: string; roster_json: string }>();

    if (!sourcePoll) {
      return c.json({ error: 'Source poll not found.' }, 404);
    }
    const adminHeader = c.req.header('X-Admin-Token') ?? '';
    if (!(await verifyToken(sourcePoll.admin_token, adminHeader))) {
      return c.json({ error: 'Only the poll owner can create a confirmation poll.' }, 403);
    }
    storedAdminToken = sourcePoll.admin_token;
    rawAdminToken = adminHeader;
    if (roster.length === 0) {
      roster = JSON.parse(sourcePoll.roster_json || '[]') as string[];
    }
  } else {
    const requiredSecret = c.env.CREATE_POLL_SECRET?.trim();
    if (requiredSecret) {
      const provided = c.req.header('X-Create-Secret') ?? '';
      if (!timingSafeEqualStrings(requiredSecret, provided)) {
        return c.json({ error: 'Invalid or missing team creation passcode.' }, 403);
      }
    }
    rawAdminToken = generateSecretToken(24);
    storedAdminToken = await hashToken(rawAdminToken);
  }

  if (!title || title.length > 120) {
    return c.json({ error: 'Title must be between 1 and 120 characters.' }, 400);
  }
  if (!Array.isArray(body.options) || body.options.length === 0 || body.options.length > 10) {
    return c.json({ error: 'Provide between 1 and 10 candidate time options.' }, 400);
  }

  const options: ConfirmOption[] = [];
  for (let i = 0; i < body.options.length; i++) {
    const opt = body.options[i];
    if (
      typeof opt?.startUtc !== 'number' ||
      typeof opt?.endUtc !== 'number' ||
      !Number.isInteger(opt.startUtc) ||
      !Number.isInteger(opt.endUtc) ||
      opt.endUtc <= opt.startUtc
    ) {
      return c.json({ error: 'Each option must have valid startUtc < endUtc.' }, 400);
    }
    options.push({
      id: `opt-${i + 1}`,
      startUtc: opt.startUtc,
      endUtc: opt.endUtc,
    });
  }

  const id = generateId(10);
  const createdAt = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `INSERT INTO confirm_polls (id, source_poll_id, title, description, options_json, roster_json, admin_token, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      sourcePollId,
      title,
      description,
      JSON.stringify(options),
      JSON.stringify(roster),
      storedAdminToken,
      createdAt,
    )
    .run();

  if (sourcePollId) {
    await c.env.DB.prepare('UPDATE polls SET active_confirm_poll_id = ? WHERE id = ?')
      .bind(id, sourcePollId)
      .run();
  }

  const confirmPoll: ConfirmPoll = {
    id,
    sourcePollId,
    title,
    description,
    options,
    roster,
    createdAt,
  };

  return c.json({ id, adminToken: rawAdminToken, confirmPoll }, 201);
});

app.get('/api/confirm-polls/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    `SELECT id, source_poll_id, title, description, options_json, roster_json, admin_token, created_at
     FROM confirm_polls WHERE id = ?`,
  )
    .bind(id)
    .first<ConfirmPollRow>();

  if (!row) {
    return c.json({ error: 'Confirmation poll not found.' }, 404);
  }

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  const editHeader = c.req.header('X-Edit-Token') ?? '';
  const isOwner = await verifyToken(row.admin_token, adminHeader);

  const voteRows = await fetchConfirmVoteRows(c.env.DB, id);
  const sourceResponseRows = row.source_poll_id
    ? await fetchResponseRows(c.env.DB, row.source_poll_id)
    : [];

  let myParticipantName: string | null = null;
  if (editHeader) {
    const myVoteRow = await findMatchingEditRow(voteRows, editHeader);
    const mySourceRow = await findMatchingEditRow(sourceResponseRows, editHeader);
    myParticipantName = myVoteRow?.participant_name ?? mySourceRow?.participant_name ?? null;
  }

  const claimedSet = new Set<string>();
  const claimedNames: string[] = [];
  for (const r of [...sourceResponseRows, ...voteRows]) {
    if (r.edit_token && !claimedSet.has(r.participant_name.toLowerCase())) {
      claimedSet.add(r.participant_name.toLowerCase());
      claimedNames.push(r.participant_name);
    }
  }

  return c.json({
    confirmPoll: rowToConfirmPoll(row),
    votes: voteRows.map(rowToConfirmVote),
    isOwner,
    myParticipantName,
    claimedNames,
  });
});

app.put('/api/confirm-polls/:id/votes', async (c) => {
  const confirmPollId = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, source_poll_id, options_json, roster_json, admin_token FROM confirm_polls WHERE id = ?',
  )
    .bind(confirmPollId)
    .first<Pick<ConfirmPollRow, 'id' | 'source_poll_id' | 'options_json' | 'roster_json' | 'admin_token'>>();

  if (!row) {
    return c.json({ error: 'Confirmation poll not found.' }, 404);
  }

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  const editHeader = c.req.header('X-Edit-Token') ?? '';
  const isOwner = await verifyToken(row.admin_token, adminHeader);

  let body: SaveConfirmVotePayload;
  try {
    body = await c.req.json<SaveConfirmVotePayload>();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const rawName = (body.participantName ?? '').trim();
  if (!rawName || rawName.length > 40) {
    return c.json({ error: 'Name must be between 1 and 40 characters.' }, 400);
  }
  const note = (body.note ?? '').trim().slice(0, 240);

  const roster = JSON.parse(row.roster_json || '[]') as string[];
  let participantName = rawName;
  if (roster.length > 0 && !isOwner) {
    const matched = roster.find((n) => n.toLowerCase() === rawName.toLowerCase());
    if (!matched) {
      return c.json({ error: 'Please select your name from the team roster.' }, 400);
    }
    participantName = matched;
  }

  const allVoteRows = await fetchConfirmVoteRows(c.env.DB, confirmPollId);
  const sourceResponseRows = row.source_poll_id
    ? await fetchResponseRows(c.env.DB, row.source_poll_id)
    : [];

  if (!isOwner && editHeader) {
    const myVoteClaim = await findMatchingEditRow(allVoteRows, editHeader);
    const mySourceClaim = await findMatchingEditRow(sourceResponseRows, editHeader);
    const lockedName = myVoteClaim?.participant_name ?? mySourceClaim?.participant_name ?? null;
    if (lockedName && lockedName.toLowerCase() !== participantName.toLowerCase()) {
      return c.json(
        {
          error: `You are signed in as ${lockedName} on this poll and cannot confirm as ${participantName}.`,
        },
        403,
      );
    }
  }

  const existing = allVoteRows.find(
    (r) => r.participant_name.toLowerCase() === participantName.toLowerCase(),
  );
  const existingSource = sourceResponseRows.find(
    (r) => r.participant_name.toLowerCase() === participantName.toLowerCase(),
  );

  const expectedStoredToken = existing?.edit_token || existingSource?.edit_token || '';
  if (expectedStoredToken && !isOwner && !(await verifyToken(expectedStoredToken, editHeader))) {
    return c.json(
      {
        error: `${participantName} has already been claimed on this poll. Use your personal edit link or ask the poll owner to release it.`,
      },
      403,
    );
  }

  const validOptionIds = new Set(
    (JSON.parse(row.options_json) as ConfirmOption[]).map((o) => o.id),
  );
  const cleanedVotes: Record<string, ConfirmVoteChoice> = {};
  if (body.votes && typeof body.votes === 'object') {
    for (const [optId, choice] of Object.entries(body.votes)) {
      if (validOptionIds.has(optId) && VALID_CONFIRM_CHOICES.has(choice)) {
        cleanedVotes[optId] = choice as ConfirmVoteChoice;
      }
    }
  }

  const now = Math.floor(Date.now() / 1000);
  let voteId: string;
  let storedTokenHash = expectedStoredToken;
  let rawIssuedToken: string | undefined;

  if (!storedTokenHash && (!isOwner || !existing)) {
    rawIssuedToken = generateSecretToken(20);
    storedTokenHash = await hashToken(rawIssuedToken);
  }

  if (existing) {
    voteId = existing.id;
    await c.env.DB.prepare(
      'UPDATE confirm_votes SET participant_name = ?, votes_json = ?, note = ?, edit_token = ?, updated_at = ? WHERE id = ?',
    )
      .bind(participantName, JSON.stringify(cleanedVotes), note, storedTokenHash, now, voteId)
      .run();
  } else {
    voteId = generateId(12);
    await c.env.DB.prepare(
      `INSERT INTO confirm_votes (id, confirm_poll_id, participant_name, votes_json, note, edit_token, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        voteId,
        confirmPollId,
        participantName,
        JSON.stringify(cleanedVotes),
        note,
        storedTokenHash,
        now,
      )
      .run();
  }

  const updatedRows = await fetchConfirmVoteRows(c.env.DB, confirmPollId);
  const votes = updatedRows.map(rowToConfirmVote);
  const vote = votes.find((v) => v.id === voteId);

  const claimedSet = new Set<string>();
  const claimedNames: string[] = [];
  for (const r of [...sourceResponseRows, ...updatedRows]) {
    if (r.edit_token && !claimedSet.has(r.participant_name.toLowerCase())) {
      claimedSet.add(r.participant_name.toLowerCase());
      claimedNames.push(r.participant_name);
    }
  }

  return c.json({
    vote,
    votes,
    claimedNames,
    editToken: rawIssuedToken,
  });
});

app.post('/api/confirm-polls/:id/release-claim', async (c) => {
  const confirmPollId = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT admin_token, source_poll_id FROM confirm_polls WHERE id = ?',
  )
    .bind(confirmPollId)
    .first<{ admin_token: string; source_poll_id: string | null }>();
  if (!row) return c.json({ error: 'Confirmation poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  if (!(await verifyToken(row.admin_token, adminHeader))) {
    return c.json({ error: 'Owner permission required.' }, 403);
  }

  let body: { participantName?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }
  const name = (body.participantName ?? '').trim();

  const statements = [
    c.env.DB.prepare(
      'UPDATE confirm_votes SET edit_token = ? WHERE confirm_poll_id = ? AND participant_name = ? COLLATE NOCASE',
    ).bind('', confirmPollId, name),
  ];
  if (row.source_poll_id) {
    statements.push(
      c.env.DB.prepare(
        'UPDATE responses SET edit_token = ? WHERE poll_id = ? AND participant_name = ? COLLATE NOCASE',
      ).bind('', row.source_poll_id, name),
    );
  }
  await c.env.DB.batch(statements);

  const updatedRows = await fetchConfirmVoteRows(c.env.DB, confirmPollId);
  return c.json({
    votes: updatedRows.map(rowToConfirmVote),
    claimedNames: updatedRows.filter((r) => Boolean(r.edit_token)).map((r) => r.participant_name),
  });
});

app.delete('/api/confirm-polls/:id/votes/:name', async (c) => {
  const confirmPollId = c.req.param('id');
  const name = safeDecodeParam(c.req.param('name'));
  if (!name) return c.json({ error: 'Invalid voter name.' }, 400);

  const row = await c.env.DB.prepare('SELECT admin_token FROM confirm_polls WHERE id = ?')
    .bind(confirmPollId)
    .first<{ admin_token: string }>();
  if (!row) return c.json({ error: 'Confirmation poll not found.' }, 404);

  const adminHeader = c.req.header('X-Admin-Token') ?? '';
  const editHeader = c.req.header('X-Edit-Token') ?? '';
  const isOwner = await verifyToken(row.admin_token, adminHeader);

  const target = await c.env.DB.prepare(
    'SELECT id, edit_token FROM confirm_votes WHERE confirm_poll_id = ? AND participant_name = ? COLLATE NOCASE',
  )
    .bind(confirmPollId, name)
    .first<{ id: string; edit_token: string }>();

  if (target && !isOwner && !(await verifyToken(target.edit_token, editHeader))) {
    return c.json({ error: 'Only the poll owner or the voter can delete this vote.' }, 403);
  }

  await c.env.DB.prepare(
    'DELETE FROM confirm_votes WHERE confirm_poll_id = ? AND participant_name = ? COLLATE NOCASE',
  )
    .bind(confirmPollId, name)
    .run();

  const updatedRows = await fetchConfirmVoteRows(c.env.DB, confirmPollId);
  return c.json({
    votes: updatedRows.map(rowToConfirmVote),
    claimedNames: updatedRows.filter((r) => Boolean(r.edit_token)).map((r) => r.participant_name),
  });
});

// Fallback to static SPA assets
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not found', 404);
});

export default {
  fetch: app.fetch,
  /** Optional scheduled cleanup for self-hosters who set RETENTION_DAYS + a Cloudflare Cron Trigger */
  async scheduled(_event: ScheduledEvent, env: Env) {
    const days = Number(env.RETENTION_DAYS);
    if (!Number.isFinite(days) || days <= 0) return;
    const cutoff = Math.floor(Date.now() / 1000) - Math.floor(days * 86400);
    await env.DB.batch([
      env.DB.prepare(
        'DELETE FROM confirm_votes WHERE confirm_poll_id IN (SELECT id FROM confirm_polls WHERE created_at < ?)',
      ).bind(cutoff),
      env.DB.prepare('DELETE FROM confirm_polls WHERE created_at < ?').bind(cutoff),
      env.DB.prepare(
        'DELETE FROM responses WHERE poll_id IN (SELECT id FROM polls WHERE created_at < ?)',
      ).bind(cutoff),
      env.DB.prepare('DELETE FROM polls WHERE created_at < ?').bind(cutoff),
    ]);
  },
};
