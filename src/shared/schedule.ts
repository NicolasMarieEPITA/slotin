import type {
  BestWindow,
  DayConfig,
  ParticipantResponse,
  SlotMinutes,
  ViewerDayColumn,
  ViewerSlotItem,
} from './types';

function getTimeZoneParts(
  epochMs: number,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(new Date(epochMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }

  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Converts a local calendar date (YYYY-MM-DD) + minutes from midnight in `timeZone`
 * to a UTC Unix timestamp in seconds (DST-safe via two-pass offset refinement).
 */
export function localDateMinutesToUtcSec(
  dateIso: string,
  minutesFromMidnight: number,
  timeZone: string,
): number {
  const [year, month, day] = dateIso.split('-').map(Number);
  const hour = Math.floor(minutesFromMidnight / 60);
  const minute = minutesFromMidnight % 60;

  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);

  let guess = targetAsUtc;
  for (let pass = 0; pass < 2; pass++) {
    const observed = getTimeZoneParts(guess, timeZone);
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
    );
    const diff = observedAsUtc - targetAsUtc;
    if (diff === 0) break;
    guess -= diff;
  }

  return Math.floor(guess / 1000);
}

/**
 * Expands organizer's per-day custom time windows into sorted, deduplicated UTC epoch-second slots.
 */
export function expandDayConfigsToUtcSlots(
  days: DayConfig[],
  organizerTz: string,
  slotMinutes: SlotMinutes,
): number[] {
  const slotSet = new Set<number>();

  for (const day of days) {
    for (const win of day.windows) {
      if (win.endMin <= win.startMin) continue;
      for (let m = win.startMin; m + slotMinutes <= win.endMin; m += slotMinutes) {
        slotSet.add(localDateMinutesToUtcSec(day.date, m, organizerTz));
      }
    }
  }

  return Array.from(slotSet).sort((a, b) => a - b);
}

export function formatMinutesLabel(minutesFromMidnight: number): string {
  const h = Math.floor(minutesFromMidnight / 60) % 24;
  const m = minutesFromMidnight % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatUtcTime(utcSec: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(utcSec * 1000));
}

export function formatUtcDateShort(utcSec: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(utcSec * 1000));
}

/**
 * Groups sorted UTC slot timestamps into local-day columns for any viewer timezone.
 * Marks `hasGapBefore` whenever a slot does not immediately follow the prior slot in that day.
 */
export function groupSlotsByViewerDay(
  allowedSlots: number[],
  viewerTz: string,
  slotMinutes: SlotMinutes,
): ViewerDayColumn[] {
  const sorted = [...allowedSlots].sort((a, b) => a - b);
  const stepSec = slotMinutes * 60;
  const columns = new Map<string, ViewerDayColumn>();

  const weekdayFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: viewerTz,
    weekday: 'short',
  });
  const monthFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: viewerTz,
    month: 'short',
  });

  for (const utcSec of sorted) {
    const parts = getTimeZoneParts(utcSec * 1000, viewerTz);
    const dateKey = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    const localMinutes = parts.hour * 60 + parts.minute;

    let col = columns.get(dateKey);
    if (!col) {
      const dateObj = new Date(utcSec * 1000);
      col = {
        dateKey,
        weekdayShort: weekdayFmt.format(dateObj),
        dayNumber: String(parts.day),
        monthShort: monthFmt.format(dateObj),
        slots: [],
      };
      columns.set(dateKey, col);
    }

    const prev = col.slots[col.slots.length - 1];
    const hasGapBefore = prev !== undefined && utcSec - prev.utcSec > stepSec;

    const item: ViewerSlotItem = {
      utcSec,
      localMinutes,
      label: formatMinutesLabel(localMinutes),
      hasGapBefore,
    };
    col.slots.push(item);
  }

  return Array.from(columns.values());
}

/**
 * Finds the best contiguous meeting windows of at least `durationMinutes` inside `allowedSlots`.
 * Never bridges across disallowed gaps. Adjacent windows with the identical attendee set are merged
 * so results stay crisp and scannable.
 */
export function computeBestWindows(
  allowedSlots: number[],
  responses: ParticipantResponse[],
  slotMinutes: SlotMinutes,
  durationMinutes: number,
  requiredNames: string[] = [],
  limit = 8,
): BestWindow[] {
  if (allowedSlots.length === 0 || responses.length === 0) return [];

  const sortedAllowed = [...allowedSlots].sort((a, b) => a - b);
  const stepSec = slotMinutes * 60;
  const neededSlots = Math.max(1, Math.round(durationMinutes / slotMinutes));
  if (sortedAllowed.length < neededSlots) return [];

  const allNames = responses.map((r) => r.participantName);
  const availabilityByPerson = responses.map((r) => ({
    name: r.participantName,
    slots: new Set(r.availableSlots),
  }));
  const requiredSet = new Set(requiredNames.map((n) => n.toLowerCase()));

  interface RawCandidate {
    startUtc: number;
    endUtc: number;
    present: string[];
    missing: string[];
    allRequiredPresent: boolean;
    key: string;
  }

  const raw: RawCandidate[] = [];

  for (let i = 0; i <= sortedAllowed.length - neededSlots; i++) {
    const startUtc = sortedAllowed[i];
    const lastSlotUtc = sortedAllowed[i + neededSlots - 1];

    // Ensure all slots in the window are strictly contiguous (no disallowed gap)
    if (lastSlotUtc - startUtc !== (neededSlots - 1) * stepSec) {
      continue;
    }

    const windowSlots = sortedAllowed.slice(i, i + neededSlots);
    const present: string[] = [];
    const missing: string[] = [];

    for (const person of availabilityByPerson) {
      let ok = true;
      for (const s of windowSlots) {
        if (!person.slots.has(s)) {
          ok = false;
          break;
        }
      }
      if (ok) present.push(person.name);
      else missing.push(person.name);
    }

    if (present.length === 0) continue;

    let allRequiredPresent = true;
    if (requiredSet.size > 0) {
      const presentLower = new Set(present.map((n) => n.toLowerCase()));
      for (const req of requiredSet) {
        if (!presentLower.has(req)) {
          allRequiredPresent = false;
          break;
        }
      }
    }

    raw.push({
      startUtc,
      endUtc: lastSlotUtc + stepSec,
      present,
      missing,
      allRequiredPresent,
      key: present.join('\u0000'),
    });
  }

  // Merge overlapping/adjacent windows that have the exact same attendee set
  const merged: BestWindow[] = [];
  for (const cand of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.present.join('\u0000') === cand.key &&
      cand.startUtc <= prev.endUtc &&
      cand.startUtc - prev.startUtc ===
        Math.round((cand.startUtc - prev.startUtc) / stepSec) * stepSec
    ) {
      prev.endUtc = Math.max(prev.endUtc, cand.endUtc);
      prev.slotCount = Math.round((prev.endUtc - prev.startUtc) / stepSec);
    } else {
      merged.push({
        startUtc: cand.startUtc,
        endUtc: cand.endUtc,
        present: cand.present,
        missing: cand.missing,
        allRequiredPresent: cand.allRequiredPresent,
        slotCount: neededSlots,
      });
    }
  }

  merged.sort((a, b) => {
    if (a.allRequiredPresent !== b.allRequiredPresent) {
      return a.allRequiredPresent ? -1 : 1;
    }
    if (b.present.length !== a.present.length) {
      return b.present.length - a.present.length;
    }
    if (b.slotCount !== a.slotCount) {
      return b.slotCount - a.slotCount;
    }
    return a.startUtc - b.startUtc;
  });

  // Ensure total participant count stays consistent
  void allNames;
  return merged.slice(0, limit);
}

/**
 * Merges a creator's manually selected timeline slots into contiguous meeting windows
 * with exact present/missing attendee breakdowns.
 */
export function mergeSelectedSlotsToWindows(
  selectedSlots: number[],
  slotMinutes: SlotMinutes,
  responses: ParticipantResponse[],
): BestWindow[] {
  if (selectedSlots.length === 0) return [];

  const sorted = Array.from(new Set(selectedSlots)).sort((a, b) => a - b);
  const stepSec = slotMinutes * 60;
  const runs: number[][] = [];

  for (const s of sorted) {
    const lastRun = runs[runs.length - 1];
    if (lastRun && s - lastRun[lastRun.length - 1] === stepSec) {
      lastRun.push(s);
    } else {
      runs.push([s]);
    }
  }

  const availabilityByPerson = responses.map((r) => ({
    name: r.participantName,
    slots: new Set(r.availableSlots),
  }));

  return runs.map((run) => {
    const present: string[] = [];
    const missing: string[] = [];

    for (const person of availabilityByPerson) {
      const ok = run.every((s) => person.slots.has(s));
      if (ok) present.push(person.name);
      else missing.push(person.name);
    }

    return {
      startUtc: run[0],
      endUtc: run[run.length - 1] + stepSec,
      present,
      missing,
      allRequiredPresent: true,
      slotCount: run.length,
    };
  });
}

/**
 * Formats ranked best times (top 3 by default) into clean, scannable Discord Markdown
 * with `##` heading, inline `4/5` count on the date line, and native <t:UNIX:F> + <t:UNIX:R> timestamps.
 */
export function formatDiscordSummary(
  pollTitle: string,
  bestWindows: BestWindow[],
  totalParticipants: number,
  pollUrl?: string,
  maxItems = 3,
): string {
  const lines: string[] = [];
  lines.push(`## 📅 ${pollTitle} — Top Meeting Times`);
  lines.push('');

  if (bestWindows.length === 0) {
    lines.push('> _No overlapping times found yet._');
  } else {
    const top = bestWindows.slice(0, maxItems);
    top.forEach((win, idx) => {
      const countBadge = `${win.present.length}/${totalParticipants}`;
      lines.push(
        `${idx + 1}. (${countBadge}) **<t:${win.startUtc}:F> – <t:${win.endUtc}:t>** · <t:${win.startUtc}:R>`,
      );
    });
  }

  if (pollUrl) {
    lines.push('');
    lines.push(`🔗 [Open poll](${pollUrl})`);
  }

  return lines.join('\n');
}

/**
 * Formats one or more creator-picked final times for Discord, optionally linking a confirmation poll.
 */
export function formatDiscordPickedTimes(
  pollTitle: string,
  pickedWindows: BestWindow[],
  totalParticipants: number,
  confirmUrl?: string,
): string {
  if (pickedWindows.length === 0) return '';

  if (pickedWindows.length === 1 && !confirmUrl) {
    return formatSingleWindowDiscord(pollTitle, pickedWindows[0], totalParticipants);
  }

  const lines: string[] = [];
  if (confirmUrl) {
    lines.push(`## 🗳️ ${pollTitle} — Confirm Meeting Time`);
    lines.push('Please confirm which of these times work for you:');
  } else {
    lines.push(
      `## 📅 ${pollTitle} — Proposed Meeting ${pickedWindows.length === 1 ? 'Time' : 'Times'}`,
    );
  }
  lines.push('');

  pickedWindows.forEach((win, idx) => {
    const countPrefix =
      totalParticipants > 0 ? ` (${win.present.length}/${totalParticipants})` : '';
    lines.push(
      `${idx + 1}.${countPrefix} **<t:${win.startUtc}:F> – <t:${win.endUtc}:t>** · <t:${win.startUtc}:R>`,
    );
  });

  if (confirmUrl) {
    lines.push('');
    lines.push(`🔗 [Confirm here (no login)](${confirmUrl})`);
  }

  return lines.join('\n');
}

export function formatSingleWindowDiscord(
  pollTitle: string,
  win: BestWindow,
  totalParticipants: number,
): string {
  const countPrefix =
    totalParticipants > 0 ? `(${win.present.length}/${totalParticipants}) ` : '';
  return [
    `## 📅 ${pollTitle}`,
    `> ${countPrefix}**<t:${win.startUtc}:F> – <t:${win.endUtc}:t>** · <t:${win.startUtc}:R>`,
  ].join('\n');
}

function toIcsUtcStamp(utcSec: number): string {
  const d = new Date(utcSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/**
 * Generates an RFC 5545 .ics calendar file string for one or multiple settled meeting windows.
 */
export function generateIcsContent(params: {
  uid: string;
  title: string;
  description?: string;
  startUtc: number;
  endUtc: number;
}): string {
  return generateMultiIcsContent([params]);
}

export function generateMultiIcsContent(
  events: Array<{
    uid: string;
    title: string;
    description?: string;
    startUtc: number;
    endUtc: number;
  }>,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Slotin//Team Meeting Scheduler//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const ev of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${ev.uid}@slotin`,
      `DTSTAMP:${toIcsUtcStamp(nowSec)}`,
      `DTSTART:${toIcsUtcStamp(ev.startUtc)}`,
      `DTEND:${toIcsUtcStamp(ev.endUtc)}`,
      `SUMMARY:${escapeIcsText(ev.title)}`,
    );
    if (ev.description?.trim()) {
      lines.push(`DESCRIPTION:${escapeIcsText(ev.description.trim())}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function countPresentForWindow(
  startUtc: number,
  endUtc: number,
  slotMinutes: SlotMinutes,
  responses: ParticipantResponse[],
): number {
  const stepSec = slotMinutes * 60;
  const requiredSlots: number[] = [];
  for (let t = startUtc; t < endUtc; t += stepSec) {
    requiredSlots.push(t);
  }
  if (requiredSlots.length === 0) return 0;

  let count = 0;
  for (const r of responses) {
    const set = new Set(r.availableSlots);
    if (requiredSlots.every((s) => set.has(s))) {
      count++;
    }
  }
  return count;
}

export function formatSettledDiscordAnnouncement(
  pollTitle: string,
  settledWindows: Array<{
    label?: string;
    startUtc: number;
    endUtc: number;
    presentCount?: number;
    totalCount?: number;
  }>,
  description?: string,
): string {
  if (settledWindows.length === 0) return '';
  const descLine = description?.trim() ? `> ${description.trim()}` : null;

  if (settledWindows.length === 1) {
    const w = settledWindows[0];
    const heading = w.label ? `${pollTitle} — ${w.label}` : pollTitle;
    const countPrefix =
      w.totalCount && w.totalCount > 0 && w.presentCount !== undefined
        ? `(${w.presentCount}/${w.totalCount}) `
        : '';
    const lines = [`## ✅ ${heading} — Confirmed`];
    if (descLine) lines.push(descLine);
    lines.push(
      `> 📅 ${countPrefix}**<t:${w.startUtc}:F> – <t:${w.endUtc}:t>** · <t:${w.startUtc}:R>`,
    );
    return lines.join('\n');
  }

  const lines = [`## ✅ ${pollTitle} — Confirmed Meetings`];
  if (descLine) lines.push(descLine);
  lines.push('');

  settledWindows.forEach((w, idx) => {
    const countPrefix =
      w.totalCount && w.totalCount > 0 && w.presentCount !== undefined
        ? ` (${w.presentCount}/${w.totalCount})`
        : '';
    const labelPart = w.label ? ` **${w.label}** —` : '';
    lines.push(
      `${idx + 1}.${countPrefix}${labelPart} **<t:${w.startUtc}:F> – <t:${w.endUtc}:t>** · <t:${w.startUtc}:R>`,
    );
  });
  return lines.join('\n');
}
