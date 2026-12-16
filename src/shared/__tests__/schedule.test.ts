import { describe, expect, it } from 'vitest';
import {
  computeBestWindows,
  expandDayConfigsToUtcSlots,
  formatDiscordPickedTimes,
  formatDiscordSummary,
  formatSettledDiscordAnnouncement,
  generateIcsContent,
  generateMultiIcsContent,
  groupSlotsByViewerDay,
  localDateMinutesToUtcSec,
  mergeSelectedSlotsToWindows,
} from '../schedule';
import type { DayConfig, ParticipantResponse } from '../types';

function makeResponse(
  id: string,
  participantName: string,
  availableSlots: number[],
): ParticipantResponse {
  return {
    id,
    pollId: 'p',
    participantName,
    availableSlots,
    note: '',
    cantAttend: false,
    isClaimed: true,
    updatedAt: 0,
  };
}

describe('schedule utilities', () => {
  it('expands custom per-day disjoint windows into sorted UTC slots', () => {
    const days: DayConfig[] = [
      {
        date: '2026-12-16',
        windows: [
          { id: 'w1', startMin: 600, endMin: 660 },
          { id: 'w2', startMin: 1080, endMin: 1140 },
        ],
      },
      {
        date: '2026-12-17',
        windows: [{ id: 'w3', startMin: 840, endMin: 900 }],
      },
    ];

    const slots = expandDayConfigsToUtcSlots(days, 'UTC', 30);
    expect(slots).toHaveLength(6);
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i]).toBeGreaterThan(slots[i - 1]);
    }
    expect(slots[2] - slots[1]).toBe(7.5 * 3600);
  });

  it('converts timezones cleanly and marks disjoint gaps in viewer columns', () => {
    const days: DayConfig[] = [
      {
        date: '2026-12-16',
        windows: [
          { id: 'w1', startMin: 600, endMin: 660 },
          { id: 'w2', startMin: 960, endMin: 1020 },
        ],
      },
    ];
    const slots = expandDayConfigsToUtcSlots(days, 'Europe/Paris', 30);

    const nyCols = groupSlotsByViewerDay(slots, 'America/New_York', 30);
    expect(nyCols).toHaveLength(1);
    expect(nyCols[0].slots.map((s) => s.label)).toEqual([
      '04:00',
      '04:30',
      '10:00',
      '10:30',
    ]);
    expect(nyCols[0].slots[0].hasGapBefore).toBe(false);
    expect(nyCols[0].slots[1].hasGapBefore).toBe(false);
    expect(nyCols[0].slots[2].hasGapBefore).toBe(true);
    expect(nyCols[0].slots[3].hasGapBefore).toBe(false);
  });

  it('never bridges disallowed gaps when computing best windows', () => {
    const s1 = localDateMinutesToUtcSec('2026-12-16', 600, 'UTC');
    const s2 = localDateMinutesToUtcSec('2026-12-16', 630, 'UTC');
    const s3 = localDateMinutesToUtcSec('2026-12-16', 840, 'UTC');
    const s4 = localDateMinutesToUtcSec('2026-12-16', 870, 'UTC');
    const s5 = localDateMinutesToUtcSec('2026-12-16', 900, 'UTC');

    const allowed = [s1, s2, s3, s4, s5];
    const responses: ParticipantResponse[] = [
      makeResponse('1', 'Alex', [s1, s2, s3, s4, s5]),
      makeResponse('2', 'Sam', [s2, s3, s4]),
    ];

    const best1h = computeBestWindows(allowed, responses, 30, 60);
    expect(best1h[0].startUtc).toBe(s3);
    expect(best1h[0].endUtc).toBe(s4 + 1800);
    expect(best1h[0].present).toEqual(['Alex', 'Sam']);

    const best90m = computeBestWindows(allowed, responses, 30, 90);
    expect(best90m).toHaveLength(1);
    expect(best90m[0].startUtc).toBe(s3);
    expect(best90m[0].endUtc).toBe(s5 + 1800);
    expect(best90m[0].present).toEqual(['Alex']);
  });

  it('prioritizes windows that include required participants', () => {
    const s1 = localDateMinutesToUtcSec('2026-12-16', 600, 'UTC');
    const s2 = localDateMinutesToUtcSec('2026-12-16', 630, 'UTC');
    const allowed = [s1, s2];
    const responses: ParticipantResponse[] = [
      makeResponse('1', 'Alex', [s1]),
      makeResponse('2', 'Sam', [s1]),
      makeResponse('3', 'Maya', [s2]),
    ];

    const best = computeBestWindows(allowed, responses, 30, 30, ['Maya']);
    expect(best[0].startUtc).toBe(s2);
    expect(best[0].allRequiredPresent).toBe(true);
    expect(best[1].startUtc).toBe(s1);
    expect(best[1].allRequiredPresent).toBe(false);
  });

  it('formats Discord summary with native Unix timestamp tags', () => {
    const startUtc = 1797415200;
    const endUtc = 1797418800;
    const text = formatDiscordSummary(
      'Weekly Sync',
      [
        {
          startUtc,
          endUtc,
          present: ['Alex', 'Sam'],
          missing: ['Maya'],
          allRequiredPresent: true,
          slotCount: 2,
        },
      ],
      3,
      'https://slotin.example/p/abc123',
    );

    expect(text).toContain('## 📅 Weekly Sync — Top Meeting Times');
    expect(text).toContain(`1. (2/3) **<t:${startUtc}:F> – <t:${endUtc}:t>** · <t:${startUtc}:R>`);
    expect(text).not.toContain('Missing:');
    expect(text).not.toContain('Everyone available');
    expect(text).toContain('[Open poll](https://slotin.example/p/abc123)');
  });

  it('merges creator-picked timeline slots into contiguous final windows with attendees', () => {
    const s1 = localDateMinutesToUtcSec('2026-12-16', 600, 'UTC');
    const s2 = localDateMinutesToUtcSec('2026-12-16', 630, 'UTC');
    const s3 = localDateMinutesToUtcSec('2026-12-16', 840, 'UTC');

    const responses: ParticipantResponse[] = [
      makeResponse('1', 'Alex', [s1, s2, s3]),
      makeResponse('2', 'Sam', [s1, s3]),
    ];

    const picked = mergeSelectedSlotsToWindows([s3, s1, s2], 30, responses);
    expect(picked).toHaveLength(2);
    expect(picked[0].startUtc).toBe(s1);
    expect(picked[0].endUtc).toBe(s2 + 1800);
    expect(picked[0].present).toEqual(['Alex']);
    expect(picked[0].missing).toEqual(['Sam']);

    expect(picked[1].startUtc).toBe(s3);
    expect(picked[1].endUtc).toBe(s3 + 1800);
    expect(picked[1].present).toEqual(['Alex', 'Sam']);

    const discordMsg = formatDiscordPickedTimes(
      'Weekly Sync',
      picked,
      2,
      'https://slotin.example/c/xyz999',
    );
    expect(discordMsg).toContain('## 🗳️ Weekly Sync — Confirm Meeting Time');
    expect(discordMsg).toContain('[Confirm here (no login)](https://slotin.example/c/xyz999)');
  });

  it('generates valid RFC 5545 .ics calendar content', () => {
    const ics = generateIcsContent({
      uid: 'poll-abc',
      title: 'Team Sync',
      description: 'Agenda: roadmap',
      startUtc: 1797415200,
      endUtc: 1797418800,
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('SUMMARY:Team Sync');
    expect(ics).toContain('DESCRIPTION:Agenda: roadmap');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('generates multi-event .ics and multi-meeting Discord announcements', () => {
    const ics = generateMultiIcsContent([
      { uid: 'w1', title: 'Week 51 — Design', startUtc: 1797415200, endUtc: 1797418800 },
      { uid: 'w2', title: 'Week 51 — Review', startUtc: 1797588000, endUtc: 1797591600 },
    ]);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain('SUMMARY:Week 51 — Design');
    expect(ics).toContain('SUMMARY:Week 51 — Review');

    const msg = formatSettledDiscordAnnouncement(
      'Week 51',
      [
        { label: 'Design', startUtc: 1797415200, endUtc: 1797418800, presentCount: 5, totalCount: 5 },
        { label: 'Review', startUtc: 1797588000, endUtc: 1797591600, presentCount: 4, totalCount: 5 },
      ],
      'Weekly sprint syncs',
    );
    expect(msg).toContain('## ✅ Week 51 — Confirmed Meetings');
    expect(msg).toContain('> Weekly sprint syncs');
    expect(msg).toContain('1. (5/5) **Design** — **<t:1797415200:F> – <t:1797418800:t>**');
    expect(msg).toContain('2. (4/5) **Review** — **<t:1797588000:F> – <t:1797591600:t>**');
  });
});
