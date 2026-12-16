import type { SavedPollRecord } from '../shared/types';

const ADMIN_PREFIX = 'slotin:admin:';
const EDIT_PREFIX = 'slotin:edit:';
const HISTORY_KEY = 'slotin:my-polls';

export function getAdminToken(pollId: string): string | null {
  try {
    return localStorage.getItem(`${ADMIN_PREFIX}${pollId}`);
  } catch {
    return null;
  }
}

export function setAdminToken(pollId: string, token: string): void {
  try {
    localStorage.setItem(`${ADMIN_PREFIX}${pollId}`, token);
  } catch {
    // ignore storage errors
  }
}

export function getEditToken(pollId: string): string | null {
  try {
    return localStorage.getItem(`${EDIT_PREFIX}${pollId}`);
  } catch {
    return null;
  }
}

export function setEditToken(pollId: string, token: string): void {
  try {
    localStorage.setItem(`${EDIT_PREFIX}${pollId}`, token);
  } catch {
    // ignore storage errors
  }
}

export function clearEditToken(pollId: string): void {
  try {
    localStorage.removeItem(`${EDIT_PREFIX}${pollId}`);
  } catch {
    // ignore storage errors
  }
}

export function getSavedPolls(): SavedPollRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedPollRecord[];
    return Array.isArray(parsed) ? parsed.sort((a, b) => b.updatedAt - a.updatedAt) : [];
  } catch {
    return [];
  }
}

export function upsertSavedPoll(record: SavedPollRecord): void {
  try {
    const current = getSavedPolls();
    const idx = current.findIndex((r) => r.id === record.id && r.kind === record.kind);
    if (idx >= 0) {
      const existing = current[idx];
      const rank = { owner: 3, participant: 2, viewer: 1 } as const;
      const mergedRole = rank[existing.role] >= rank[record.role] ? existing.role : record.role;
      current[idx] = {
        ...existing,
        ...record,
        role: mergedRole,
        participantName: record.participantName ?? existing.participantName,
      };
    } else {
      current.unshift(record);
    }
    localStorage.setItem(HISTORY_KEY, JSON.stringify(current.slice(0, 50)));
  } catch {
    // ignore storage errors
  }
}

export function removeSavedPoll(id: string, kind: 'poll' | 'confirm'): void {
  try {
    const current = getSavedPolls().filter((r) => !(r.id === id && r.kind === kind));
    localStorage.setItem(HISTORY_KEY, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}
