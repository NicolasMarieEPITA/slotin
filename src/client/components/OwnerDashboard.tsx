import { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarCheck2,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  MessageSquare,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  countPresentForWindow,
  formatSettledDiscordAnnouncement,
  formatUtcDateShort,
  formatUtcTime,
  generateMultiIcsContent,
} from '../../shared/schedule';
import type {
  BestWindow,
  ParticipantResponse,
  Poll,
  SettledWindow,
  ViewerDayColumn,
} from '../../shared/types';

interface OwnerDashboardProps {
  poll: Poll;
  columns: ViewerDayColumn[];
  responses: ParticipantResponse[];
  viewerTz: string;
  adminToken: string;
  top3Windows: BestWindow[];
  pickedWindows: BestWindow[];
  onUpdateSettledWindows: (windows: SettledWindow[], lock?: boolean) => Promise<void>;
  onToggleLock: (isLocked: boolean) => Promise<void>;
  onAddRosterMembers: (names: string[]) => Promise<void>;
  onRemoveRosterMember: (name: string) => Promise<void>;
  onReleaseClaim: (participantName: string) => Promise<void>;
  onDeleteParticipant: (participantName: string) => Promise<void>;
  onDeletePoll: () => Promise<void>;
  onCreateConfirmPoll: (windows: BestWindow[]) => Promise<void>;
  onOpenConfirmPoll: (confirmPollId: string) => void;
  creatingConfirmPoll: boolean;
}

type ParticipantFilter = 'all' | 'responded' | 'waiting' | 'cant-attend' | 'has-note';

export function OwnerDashboard({
  poll,
  columns,
  responses,
  viewerTz,
  adminToken,
  top3Windows,
  pickedWindows,
  onUpdateSettledWindows,
  onToggleLock,
  onAddRosterMembers,
  onRemoveRosterMember,
  onReleaseClaim,
  onDeleteParticipant,
  onDeletePoll,
  onCreateConfirmPoll,
  onOpenConfirmPoll,
  creatingConfirmPoll,
}: OwnerDashboardProps) {
  const [copiedOwnerLink, setCopiedOwnerLink] = useState(false);
  const [copiedSettled, setCopiedSettled] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [newMemberInput, setNewMemberInput] = useState('');
  const [meetingLabelDraft, setMeetingLabelDraft] = useState('');
  const [filter, setFilter] = useState<ParticipantFilter>('all');
  const [inspectedUtc, setInspectedUtc] = useState<number | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const responseByLower = useMemo(() => {
    const map = new Map<string, ParticipantResponse>();
    for (const r of responses) {
      map.set(r.participantName.toLowerCase(), r);
    }
    return map;
  }, [responses]);

  const waitingRoster = useMemo(
    () => poll.roster.filter((name) => !responseByLower.has(name.toLowerCase())),
    [poll.roster, responseByLower],
  );

  const notesCount = useMemo(
    () => responses.filter((r) => r.note.trim().length > 0).length,
    [responses],
  );

  const slotCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of responses) {
      for (const s of r.availableSlots) {
        map.set(s, (map.get(s) ?? 0) + 1);
      }
    }
    return map;
  }, [responses]);

  const inspectedDetail = useMemo(() => {
    if (inspectedUtc === null) return null;
    const present: ParticipantResponse[] = [];
    const missing: ParticipantResponse[] = [];
    for (const r of responses) {
      if (r.availableSlots.includes(inspectedUtc)) present.push(r);
      else missing.push(r);
    }
    return { utcSec: inspectedUtc, present, missing };
  }, [inspectedUtc, responses]);

  const trackerRows = useMemo(() => {
    const seen = new Set<string>();
    const rows: Array<{
      name: string;
      inRoster: boolean;
      response: ParticipantResponse | null;
    }> = [];

    for (const name of poll.roster) {
      seen.add(name.toLowerCase());
      rows.push({
        name,
        inRoster: true,
        response: responseByLower.get(name.toLowerCase()) ?? null,
      });
    }
    for (const r of responses) {
      if (!seen.has(r.participantName.toLowerCase())) {
        rows.push({
          name: r.participantName,
          inRoster: false,
          response: r,
        });
      }
    }
    return rows;
  }, [poll.roster, responses, responseByLower]);

  const filteredRows = useMemo(() => {
    return trackerRows.filter(({ response }) => {
      if (filter === 'all') return true;
      if (filter === 'waiting') return response === null;
      if (filter === 'responded') return response !== null && !response.cantAttend;
      if (filter === 'cant-attend') return response !== null && response.cantAttend;
      if (filter === 'has-note') return Boolean(response?.note.trim());
      return true;
    });
  }, [trackerRows, filter]);

  const expectedTotal = poll.roster.length > 0 ? poll.roster.length : responses.length;
  const responseRatePct =
    expectedTotal > 0 ? Math.min(100, Math.round((responses.length / expectedTotal) * 100)) : 0;
  const peakWindow = top3Windows[0] ?? null;
  const candidatesToAdd = pickedWindows.length > 0 ? pickedWindows : top3Windows;

  async function runAction(key: string, fn: () => Promise<void>) {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  }

  function isAlreadySettled(startUtc: number, endUtc: number): boolean {
    return poll.settledWindows.some((w) => w.startUtc === startUtc && w.endUtc === endUtc);
  }

  async function handleAddSettledWindow(win: BestWindow) {
    if (isAlreadySettled(win.startUtc, win.endUtc)) return;
    const next: SettledWindow[] = [
      ...poll.settledWindows,
      {
        id: `m-${Math.random().toString(36).slice(2, 8)}`,
        label: meetingLabelDraft.trim() || undefined,
        startUtc: win.startUtc,
        endUtc: win.endUtc,
      },
    ];
    await runAction(`add-${win.startUtc}`, async () => {
      await onUpdateSettledWindows(next);
      setMeetingLabelDraft('');
    });
  }

  async function handleAddAllPicked() {
    const next: SettledWindow[] = [...poll.settledWindows];
    for (const win of pickedWindows) {
      if (!next.some((w) => w.startUtc === win.startUtc && w.endUtc === win.endUtc)) {
        next.push({
          id: `m-${Math.random().toString(36).slice(2, 8)}`,
          startUtc: win.startUtc,
          endUtc: win.endUtc,
        });
      }
    }
    await runAction('add-all', () => onUpdateSettledWindows(next));
  }

  async function handleRemoveSettledWindow(id: string) {
    const next = poll.settledWindows.filter((w) => w.id !== id);
    await runAction(`rm-${id}`, () => onUpdateSettledWindows(next));
  }

  async function handleAddTeammateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const names = newMemberInput
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;
    await runAction('add-roster', async () => {
      await onAddRosterMembers(names);
      setNewMemberInput('');
    });
  }

  async function handleCopyOwnerLink() {
    // Use URL hash fragment (#admin=...) so the secret token is NEVER sent to the server or logged
    const url = `${window.location.origin}/p/${poll.id}#admin=${encodeURIComponent(adminToken)}`;
    await navigator.clipboard.writeText(url);
    setCopiedOwnerLink(true);
    setTimeout(() => setCopiedOwnerLink(false), 2000);
  }

  async function handleCopyAllSettledDiscord() {
    const enriched = poll.settledWindows.map((w) => ({
      ...w,
      presentCount: countPresentForWindow(w.startUtc, w.endUtc, poll.slotMinutes, responses),
      totalCount: responses.length,
    }));
    const text = formatSettledDiscordAnnouncement(poll.title, enriched, poll.description);
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedSettled(true);
    setTimeout(() => setCopiedSettled(false), 2000);
  }

  function handleDownloadAllIcs() {
    if (poll.settledWindows.length === 0) return;
    const ics = generateMultiIcsContent(
      poll.settledWindows.map((w) => ({
        uid: `slotin-${poll.id}-${w.id}`,
        title: w.label ? `${poll.title} — ${w.label}` : poll.title,
        description: poll.description,
        startUtc: w.startUtc,
        endUtc: w.endUtc,
      })),
    );
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${poll.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'meetings'}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {/* Top Action & Owner Identity Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3 py-1 text-xs font-semibold text-white">
            <ShieldCheck className="h-3.5 w-3.5 text-blue-400" />
            Owner dashboard
          </span>
          <span
            className={[
              'rounded-full px-2.5 py-1 text-xs font-semibold',
              poll.settledWindows.length > 0
                ? 'bg-blue-100 text-blue-800'
                : poll.isLocked
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-blue-50 text-blue-700',
            ].join(' ')}
          >
            {poll.settledWindows.length > 0
              ? `${poll.settledWindows.length} ${poll.settledWindows.length === 1 ? 'meeting' : 'meetings'} confirmed`
              : poll.isLocked
                ? 'Locked'
                : 'Collecting responses'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {poll.activeConfirmPollId && (
            <button
              type="button"
              onClick={() => onOpenConfirmPoll(poll.activeConfirmPollId!)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open confirmation poll
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyOwnerLink}
            title="Private link that grants Owner access on another browser or device"
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100"
          >
            {copiedOwnerLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-blue-600" />
                Owner link copied
              </>
            ) : (
              <>
                <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                Copy private owner link
              </>
            )}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => runAction('lock', () => onToggleLock(!poll.isLocked))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
          >
            {poll.isLocked ? (
              <>
                <Unlock className="h-3.5 w-3.5" />
                Unlock voting
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5" />
                Lock voting
              </>
            )}
          </button>

          {confirmingDelete ? (
            <div className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2 py-1 text-xs">
              <span className="font-medium text-red-700">Delete poll?</span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => runAction('delete-poll', onDeletePoll)}
                className="rounded-lg bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700"
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="rounded-lg px-1.5 py-0.5 font-medium text-zinc-600 hover:bg-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              title="Permanently delete this poll and all responses"
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          )}
        </div>
      </div>

      {/* 4-Card KPI Metrics Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">Response rate</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-zinc-900 tabular-nums">
              {responses.length}
              {poll.roster.length > 0 ? `/${poll.roster.length}` : ''}
            </span>
            {poll.roster.length > 0 && (
              <span className="text-xs font-semibold text-blue-600 tabular-nums">
                {responseRatePct}%
              </span>
            )}
          </div>
          {poll.roster.length > 0 && (
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${responseRatePct}%` }}
              />
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">Best overlap</div>
          <div className="mt-1.5 text-2xl font-bold text-zinc-900 tabular-nums">
            {peakWindow ? `${peakWindow.present.length}/${responses.length}` : '—'}
          </div>
          <div className="mt-1 truncate text-xs text-zinc-500 tabular-nums">
            {peakWindow
              ? `${formatUtcDateShort(peakWindow.startUtc, viewerTz)} · ${formatUtcTime(peakWindow.startUtc, viewerTz)}`
              : 'Waiting for responses'}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">Confirmed meetings</div>
          <div className="mt-1.5 text-2xl font-bold text-blue-700 tabular-nums">
            {poll.settledWindows.length}
          </div>
          <div className="mt-1 text-xs text-zinc-500">
            {poll.settledWindows.length === 0
              ? 'Validate 1 or more dates below'
              : 'Pinned for all teammates'}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">Notes &amp; reasons</div>
          <div className="mt-1.5 text-2xl font-bold text-zinc-900 tabular-nums">{notesCount}</div>
          <div className="mt-1 text-xs text-zinc-500">
            {waitingRoster.length > 0
              ? `${waitingRoster.length} still waiting`
              : 'All roster members accounted for'}
          </div>
        </div>
      </div>

      {/* Confirmed Meetings Schedule (Multi-Date Support) */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <CalendarCheck2 className="h-4 w-4 text-blue-600" />
              Confirmed meetings schedule
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Validate one or multiple meetings from this poll (e.g. multiple syncs across the same
              week).
            </p>
          </div>

          {poll.settledWindows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadAllIcs}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Download all (.ics)
              </button>
              <button
                type="button"
                onClick={handleCopyAllSettledDiscord}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100"
              >
                {copiedSettled ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-blue-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-zinc-500" />
                    Copy all for Discord
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Active Confirmed Meetings List */}
        {poll.settledWindows.length > 0 && (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {poll.settledWindows.map((w, idx) => (
              <div
                key={w.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-blue-300 bg-blue-50/70 p-3.5"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                      #{idx + 1}
                    </span>
                    {w.label && (
                      <span className="text-xs font-semibold text-blue-900">{w.label}</span>
                    )}
                  </div>
                  <div className="mt-1 text-xs font-medium text-blue-800">
                    {formatUtcDateShort(w.startUtc, viewerTz)}
                  </div>
                  <div className="text-sm font-bold text-zinc-900 tabular-nums">
                    {formatUtcTime(w.startUtc, viewerTz)} – {formatUtcTime(w.endUtc, viewerTz)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleRemoveSettledWindow(w.id)}
                  title="Remove confirmed meeting"
                  className="rounded-md p-1 text-blue-700/70 hover:bg-blue-100 hover:text-red-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Add Candidate Times to Confirmed Schedule */}
        <div className="mt-5 border-t border-zinc-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-700">
                {pickedWindows.length > 0
                  ? 'Add from your picked timeline slots:'
                  : 'Add from Top 3 meeting times:'}
              </span>
              <input
                type="text"
                maxLength={60}
                placeholder="Optional label (e.g. Kickoff, Design)"
                value={meetingLabelDraft}
                onChange={(e) => setMeetingLabelDraft(e.target.value)}
                className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pickedWindows.length > 1 && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleAddAllPicked}
                  className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirm all {pickedWindows.length} picked
                </button>
              )}
              {candidatesToAdd.length > 0 && (
                <button
                  type="button"
                  disabled={creatingConfirmPoll}
                  onClick={() => onCreateConfirmPoll(candidatesToAdd)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {creatingConfirmPoll
                    ? 'Creating...'
                    : `Send confirmation poll (${candidatesToAdd.length})`}
                </button>
              )}
            </div>
          </div>

          {candidatesToAdd.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">
              No overlapping times yet. Collect responses or use &ldquo;Pick final time(s)&rdquo; on
              the Timeline tab.
            </p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {candidatesToAdd.map((win) => {
                const alreadyConfirmed = isAlreadySettled(win.startUtc, win.endUtc);
                return (
                  <div
                    key={`${win.startUtc}-${win.endUtc}`}
                    className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50/40 p-3.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-zinc-500">
                          {formatUtcDateShort(win.startUtc, viewerTz)}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-zinc-800 ring-1 ring-zinc-200 tabular-nums">
                          {win.present.length}/{responses.length}
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-bold text-zinc-900 tabular-nums">
                        {formatUtcTime(win.startUtc, viewerTz)} –{' '}
                        {formatUtcTime(win.endUtc, viewerTz)}
                      </div>
                      {win.missing.length > 0 ? (
                        <div className="mt-2 space-y-0.5">
                          {win.missing.map((name) => {
                            const resp = responseByLower.get(name.toLowerCase());
                            return (
                              <div key={name} className="text-[11px] text-zinc-600">
                                <span className="font-medium">{name}</span>
                                {resp?.note ? (
                                  <span className="text-zinc-500"> — &ldquo;{resp.note}&rdquo;</span>
                                ) : (
                                  <span className="text-zinc-400"> unavailable</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : responses.length > 0 ? (
                        <p className="mt-1.5 text-[11px] font-medium text-blue-700">
                          Everyone available
                        </p>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      disabled={busyAction !== null || alreadyConfirmed}
                      onClick={() => handleAddSettledWindow(win)}
                      className={[
                        'mt-3 inline-flex w-full items-center justify-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors',
                        alreadyConfirmed
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-zinc-900 text-white hover:bg-zinc-800',
                      ].join(' ')}
                    >
                      {alreadyConfirmed ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          Confirmed
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          Add to confirmed meetings
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Live Poll Results Heatmap Overview */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <BarChart3 className="h-4 w-4 text-blue-600" />
              Live availability overview
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Hover or click any slot to see who is available and why missing members can&apos;t
              make it.
            </p>
          </div>
          {inspectedDetail && (
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-700 tabular-nums">
              <span className="font-semibold text-zinc-900">
                {formatUtcDateShort(inspectedDetail.utcSec, viewerTz)}{' '}
                {formatUtcTime(inspectedDetail.utcSec, viewerTz)}
              </span>{' '}
              — {inspectedDetail.present.length}/{responses.length} available
            </div>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-8 lg:grid-cols-3">
            {columns.map((col) => (
              <div
                key={col.dateKey}
                className="rounded-xl border border-zinc-200 bg-zinc-50/40 p-3"
              >
                <div className="mb-2 text-xs font-semibold text-zinc-800">
                  {col.weekdayShort} {col.monthShort} {col.dayNumber}
                </div>
                <div className="space-y-1">
                  {col.slots.map((slot) => {
                    const count = slotCounts.get(slot.utcSec) ?? 0;
                    const pct = responses.length > 0 ? Math.round((count / responses.length) * 100) : 0;
                    const isSelected = inspectedUtc === slot.utcSec;
                    return (
                      <button
                        key={slot.utcSec}
                        type="button"
                        onMouseEnter={() => setInspectedUtc(slot.utcSec)}
                        onClick={() => setInspectedUtc(slot.utcSec)}
                        className={[
                          'relative flex w-full items-center justify-between overflow-hidden rounded-md border px-2 py-1 text-[11px] tabular-nums transition-colors',
                          isSelected
                            ? 'border-blue-500 bg-blue-50/40'
                            : 'border-zinc-200/80 bg-white hover:border-zinc-300',
                        ].join(' ')}
                      >
                        <div
                          className="pointer-events-none absolute inset-y-0 left-0 bg-blue-200/65"
                          style={{ width: `${pct}%` }}
                        />
                        <span className="relative font-medium text-zinc-800">{slot.label}</span>
                        <span className="relative font-semibold text-zinc-700">
                          {count}/{responses.length}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-4 lg:col-span-4">
            {!inspectedDetail ? (
              <p className="text-xs text-zinc-500">
                Select any time slot on the left to inspect exact attendance and notes.
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-zinc-500">
                    {formatUtcDateShort(inspectedDetail.utcSec, viewerTz)}
                  </div>
                  <div className="text-sm font-bold text-zinc-900 tabular-nums">
                    {formatUtcTime(inspectedDetail.utcSec, viewerTz)} –{' '}
                    {formatUtcTime(inspectedDetail.utcSec + poll.slotMinutes * 60, viewerTz)}
                  </div>
                </div>

                <div>
                  <div className="mb-1 font-semibold text-blue-700">
                    Available ({inspectedDetail.present.length})
                  </div>
                  {inspectedDetail.present.length === 0 ? (
                    <p className="text-zinc-400">Nobody</p>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {inspectedDetail.present.map((r) => (
                        <span
                          key={r.id}
                          className="rounded-md bg-blue-100 px-2 py-0.5 font-medium text-blue-900"
                        >
                          {r.participantName}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 font-semibold text-zinc-600">
                    Unavailable ({inspectedDetail.missing.length})
                  </div>
                  {inspectedDetail.missing.length === 0 ? (
                    <p className="text-zinc-400">None</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {inspectedDetail.missing.map((r) => (
                        <li key={r.id} className="text-zinc-700">
                          <span className="font-medium">{r.participantName}</span>
                          {r.note && (
                            <span className="block text-[11px] text-zinc-500">
                              &ldquo;{r.note}&rdquo;
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Participant & Roster Manager */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">
              Participant &amp; roster manager
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Add new teammates to the poll, review absence notes, or release a name claim.
            </p>
          </div>

          {/* Add new participant to roster */}
          <form onSubmit={handleAddTeammateSubmit} className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Add teammate(s), comma-separated"
              value={newMemberInput}
              onChange={(e) => setNewMemberInput(e.target.value)}
              className="w-56 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={busyAction !== null || !newMemberInput.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:bg-zinc-300"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add
            </button>
          </form>
        </div>

        {/* Filter pills */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {(
            [
              ['all', `All (${trackerRows.length})`],
              ['responded', `Responded (${responses.filter((r) => !r.cantAttend).length})`],
              ['waiting', `Waiting (${waitingRoster.length})`],
              ['cant-attend', `Can't attend (${responses.filter((r) => r.cantAttend).length})`],
              ['has-note', `Has note (${notesCount})`],
            ] as Array<[ParticipantFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={[
                'rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                filter === key
                  ? 'bg-zinc-900 text-white'
                  : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-900',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredRows.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">No participants match this filter.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="pb-2.5 pr-4 font-semibold">Member</th>
                  <th className="pb-2.5 pr-4 font-semibold">Status</th>
                  <th className="pb-2.5 pr-4 font-semibold">Availability</th>
                  <th className="pb-2.5 pr-4 font-semibold">Note / Reason</th>
                  <th className="pb-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {filteredRows.map(({ name, inRoster, response }) => {
                  const slotPct =
                    response && poll.allowedSlots.length > 0
                      ? Math.round((response.availableSlots.length / poll.allowedSlots.length) * 100)
                      : 0;
                  return (
                    <tr key={name} className="align-top">
                      <td className="py-3 pr-4 font-semibold text-zinc-900">{name}</td>
                      <td className="py-3 pr-4">
                        {!response ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600">
                            Waiting
                          </span>
                        ) : response.cantAttend ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
                            <UserX className="h-3 w-3" />
                            Can&apos;t attend
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                            <UserCheck className="h-3 w-3" />
                            Responded
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        {response ? (
                          <div className="w-28">
                            <div className="text-[11px] text-zinc-600 tabular-nums">
                              {response.availableSlots.length}/{poll.allowedSlots.length} ({slotPct}%)
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                              <div
                                className="h-full rounded-full bg-blue-500"
                                style={{ width: `${slotPct}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="max-w-xs py-3 pr-4 text-zinc-700">
                        {response?.note ? (
                          <span className="inline-flex items-start gap-1.5">
                            <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            <span>{response.note}</span>
                          </span>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {response?.isClaimed && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() =>
                                runAction(`release-${name}`, () => onReleaseClaim(name))
                              }
                              title="Unlock this teammate's identity so they can re-claim"
                              className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                            >
                              Release claim
                            </button>
                          )}
                          {response ? (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() =>
                                runAction(`del-${name}`, () => onDeleteParticipant(name))
                              }
                              title="Delete response"
                              className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : inRoster ? (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() =>
                                runAction(`rm-roster-${name}`, () => onRemoveRosterMember(name))
                              }
                              title="Remove from roster"
                              className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
