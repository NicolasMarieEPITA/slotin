import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Filter,
  MessageSquare,
  Pin,
  Plus,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  formatDiscordPickedTimes,
  formatDiscordSummary,
  formatSingleWindowDiscord,
  formatUtcDateShort,
  formatUtcTime,
} from '../../shared/schedule';
import type { BestWindow, ParticipantResponse, SlotMinutes } from '../../shared/types';

interface BestTimesPanelProps {
  pollTitle: string;
  slotMinutes: SlotMinutes;
  viewerTz: string;
  isOwner: boolean;
  myParticipantName: string | null;
  showTeamAvailability: boolean;
  onEnableTeamAvailability: () => void;
  responses: ParticipantResponse[];
  durationMinutes: number;
  onChangeDuration: (minutes: number) => void;
  bestWindows: BestWindow[];
  pickedWindows: BestWindow[];
  onToggleWindowPicked: (win: BestWindow) => void;
  onClearPickedWindows: () => void;
  onSettleWindow: (win: BestWindow) => void;
  onCreateConfirmPoll: (windows: BestWindow[]) => void;
  creatingConfirmPoll: boolean;
  requiredNames: string[];
  onToggleRequired: (name: string) => void;
  focusedParticipant: string | null;
  onHoverParticipant: (name: string | null) => void;
  onEditParticipant: (response: ParticipantResponse) => void;
  onDeleteParticipant: (name: string) => void;
  onHoverWindow: (win: BestWindow | null) => void;
  inspectedSlot: { utcSec: number; present: string[]; missing: string[] } | null;
}

function buildDurationOptions(slotMinutes: SlotMinutes): number[] {
  if (slotMinutes === 15) return [15, 30, 45, 60, 90, 120];
  if (slotMinutes === 30) return [30, 60, 90, 120, 180];
  return [60, 120, 180, 240];
}

function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function BestTimesPanel({
  pollTitle,
  slotMinutes,
  viewerTz,
  isOwner,
  myParticipantName,
  showTeamAvailability,
  onEnableTeamAvailability,
  responses,
  durationMinutes,
  onChangeDuration,
  bestWindows,
  pickedWindows,
  onToggleWindowPicked,
  onClearPickedWindows,
  onSettleWindow,
  onCreateConfirmPoll,
  creatingConfirmPoll,
  requiredNames,
  onToggleRequired,
  focusedParticipant,
  onHoverParticipant,
  onEditParticipant,
  onDeleteParticipant,
  onHoverWindow,
  inspectedSlot,
}: BestTimesPanelProps) {
  const [showAllBest, setShowAllBest] = useState(false);
  const [copiedTop3, setCopiedTop3] = useState(false);
  const [copiedPicked, setCopiedPicked] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  if (!showTeamAvailability) {
    return (
      <aside className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
          <EyeOff className="h-4 w-4 text-zinc-400" />
          Team availability is hidden
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-500">
          Others&apos; time frames stay hidden by default so everyone marks their real availability
          without bias.
        </p>
        <p className="mt-2 text-xs text-zinc-500 tabular-nums">
          {responses.length === 0
            ? 'No responses submitted yet.'
            : `${responses.length} ${responses.length === 1 ? 'person has' : 'people have'} responded so far.`}
        </p>
        <button
          type="button"
          onClick={onEnableTeamAvailability}
          className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100"
        >
          <Eye className="h-3.5 w-3.5 text-zinc-500" />
          Show team availability &amp; top times
        </button>
      </aside>
    );
  }

  const durationOptions = buildDurationOptions(slotMinutes);
  const requiredSet = new Set(requiredNames.map((n) => n.toLowerCase()));
  const visibleBest = showAllBest ? bestWindows : bestWindows.slice(0, 3);
  const top3Windows = bestWindows.slice(0, 3);

  function isWindowPicked(win: BestWindow): boolean {
    return pickedWindows.some(
      (p) => p.startUtc <= win.startUtc && p.endUtc >= win.endUtc,
    );
  }

  async function handleCopyDiscordTop3() {
    const text = formatDiscordSummary(
      pollTitle,
      top3Windows,
      responses.length,
      window.location.href,
      3,
    );
    await navigator.clipboard.writeText(text);
    setCopiedTop3(true);
    setTimeout(() => setCopiedTop3(false), 2000);
  }

  async function handleCopyDiscordPicked() {
    const text = formatDiscordPickedTimes(pollTitle, pickedWindows, responses.length);
    await navigator.clipboard.writeText(text);
    setCopiedPicked(true);
    setTimeout(() => setCopiedPicked(false), 2000);
  }

  async function handleCopySingle(win: BestWindow, idx: number) {
    const text = formatSingleWindowDiscord(pollTitle, win, responses.length);
    await navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1800);
  }

  return (
    <aside className="space-y-4">
      {/* Owner-Only Picked Final Time(s) Card */}
      {isOwner && pickedWindows.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/60 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
              <Pin className="h-4 w-4 text-amber-600" />
              Selected final {pickedWindows.length === 1 ? 'time' : `times (${pickedWindows.length})`}
            </h2>
            <button
              type="button"
              onClick={onClearPickedWindows}
              className="text-xs font-medium text-zinc-500 hover:text-zinc-900"
            >
              Clear
            </button>
          </div>

          <div className="mt-3 space-y-2">
            {pickedWindows.map((win) => (
              <div
                key={`${win.startUtc}-${win.endUtc}`}
                onMouseEnter={() => onHoverWindow(win)}
                onMouseLeave={() => onHoverWindow(null)}
                className="flex items-start justify-between gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2.5"
              >
                <div>
                  <div className="text-xs font-medium text-zinc-500">
                    {formatUtcDateShort(win.startUtc, viewerTz)}
                  </div>
                  <div className="text-sm font-semibold text-zinc-900 tabular-nums">
                    {formatUtcTime(win.startUtc, viewerTz)} – {formatUtcTime(win.endUtc, viewerTz)}
                  </div>
                  {responses.length > 0 && (
                    <div className="mt-0.5 text-[11px] text-zinc-600">
                      {win.present.length}/{responses.length}{' '}
                      {win.missing.length === 0
                        ? 'everyone available'
                        : `— missing: ${win.missing.join(', ')}`}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {pickedWindows.length === 1 && (
                    <button
                      type="button"
                      onClick={() => onSettleWindow(win)}
                      title="Pin this as a confirmed meeting time for everyone"
                      className="rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                    >
                      Confirm time
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleWindowPicked(win)}
                    title="Remove from selection"
                    className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 space-y-2">
            <button
              type="button"
              onClick={handleCopyDiscordPicked}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50"
            >
              {copiedPicked ? (
                <>
                  <Check className="h-3.5 w-3.5 text-blue-600" />
                  Copied for Discord
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-zinc-500" />
                  Copy selected for Discord
                </>
              )}
            </button>

            <button
              type="button"
              disabled={creatingConfirmPoll}
              onClick={() => onCreateConfirmPoll(pickedWindows)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:bg-zinc-400"
            >
              <Send className="h-3.5 w-3.5" />
              {creatingConfirmPoll
                ? 'Creating confirmation poll...'
                : 'Create confirmation poll'}
            </button>
          </div>
        </div>
      )}

      {/* Top 3 Best Times Card */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-900">Top 3 meeting times</h2>
          <div className="flex items-center gap-1.5">
            <label htmlFor="duration-select" className="text-xs text-zinc-500">
              Length
            </label>
            <select
              id="duration-select"
              value={durationMinutes}
              onChange={(e) => onChangeDuration(Number(e.target.value))}
              className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-900 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              {durationOptions.map((m) => (
                <option key={m} value={m}>
                  {formatDurationLabel(m)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {responses.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">
            No responses yet. Paint your availability on the grid and click Save to see the top 3
            times.
          </p>
        ) : bestWindows.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">
            No contiguous {formatDurationLabel(durationMinutes)} window has overlapping
            availability yet. Try a shorter meeting length.
          </p>
        ) : (
          <>
            <div className="mt-3.5 space-y-2">
              {visibleBest.map((win, idx) => {
                const everyone = win.present.length === responses.length;
                const picked = isWindowPicked(win);
                return (
                  <div
                    key={`${win.startUtc}-${win.endUtc}`}
                    onMouseEnter={() => onHoverWindow(win)}
                    onMouseLeave={() => onHoverWindow(null)}
                    className={[
                      'group rounded-xl border p-3 transition-colors',
                      idx === 0 && win.allRequiredPresent
                        ? 'border-blue-200 bg-blue-50/50'
                        : 'border-zinc-200 bg-white hover:border-zinc-300',
                    ].join(' ')}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-medium text-zinc-500">
                          {formatUtcDateShort(win.startUtc, viewerTz)}
                        </div>
                        <div className="text-sm font-semibold text-zinc-900 tabular-nums">
                          {formatUtcTime(win.startUtc, viewerTz)} –{' '}
                          {formatUtcTime(win.endUtc, viewerTz)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <span
                          className={[
                            'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                            everyone
                              ? 'bg-blue-600 text-white'
                              : 'bg-zinc-100 text-zinc-700',
                          ].join(' ')}
                        >
                          {win.present.length}/{responses.length}
                        </span>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => onToggleWindowPicked(win)}
                            title={picked ? 'Remove from final selection' : 'Pick as final candidate'}
                            className={[
                              'inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors',
                              picked
                                ? 'bg-amber-500 text-white'
                                : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900',
                            ].join(' ')}
                          >
                            {picked ? <Pin className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                            {picked ? 'Picked' : 'Pick'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopySingle(win, idx)}
                          title="Copy this time for Discord"
                          className="rounded-md p-1 text-zinc-400 opacity-70 transition-colors hover:bg-zinc-100 hover:text-zinc-800 group-hover:opacity-100"
                        >
                          {copiedIdx === idx ? (
                            <Check className="h-3.5 w-3.5 text-blue-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-zinc-600">
                      <span>
                        {everyone ? (
                          <span className="font-medium text-blue-700">Everyone available</span>
                        ) : (
                          <span>Missing: {win.missing.join(', ')}</span>
                        )}
                      </span>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => onSettleWindow(win)}
                          title="Pin this time as confirmed for everyone"
                          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-zinc-500 hover:text-zinc-900"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Confirm
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {bestWindows.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllBest((v) => !v)}
                className="mt-2.5 w-full text-center text-xs font-medium text-zinc-500 hover:text-zinc-900"
              >
                {showAllBest ? 'Show top 3 only' : `Show ${bestWindows.length - 3} more`}
              </button>
            )}

            <div className="mt-3.5 space-y-2">
              <button
                type="button"
                onClick={handleCopyDiscordTop3}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100"
              >
                {copiedTop3 ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-blue-600" />
                    Copied top 3 for Discord
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-zinc-500" />
                    Copy top 3 for Discord
                  </>
                )}
              </button>

              {isOwner && (
                <button
                  type="button"
                  disabled={creatingConfirmPoll}
                  onClick={() => onCreateConfirmPoll(top3Windows)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100/70 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {creatingConfirmPoll
                    ? 'Creating confirmation poll...'
                    : `Confirm top ${top3Windows.length} as poll`}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Participants Card */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
            <Users className="h-4 w-4 text-zinc-400" />
            Participants ({responses.length})
          </h2>
          {requiredNames.length > 0 && (
            <span className="text-[11px] font-medium text-blue-600">
              {requiredNames.length} required
            </span>
          )}
        </div>

        {responses.length === 0 ? (
          <p className="mt-3 text-xs text-zinc-500">Be the first to add your availability.</p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {responses.map((r) => {
              const isRequired = requiredSet.has(r.participantName.toLowerCase());
              const isFocused = focusedParticipant === r.participantName;
              const isMe =
                myParticipantName !== null &&
                myParticipantName.toLowerCase() === r.participantName.toLowerCase();
              const canModify = isOwner || isMe;
              return (
                <li
                  key={r.id}
                  onMouseEnter={() => onHoverParticipant(r.participantName)}
                  onMouseLeave={() => onHoverParticipant(null)}
                  className={[
                    'rounded-lg border px-2.5 py-2 text-xs transition-colors',
                    isFocused
                      ? 'border-blue-300 bg-blue-50/50'
                      : 'border-zinc-100 bg-zinc-50/60 hover:border-zinc-200',
                  ].join(' ')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-medium text-zinc-900">
                        <span>{r.participantName}</span>
                        {isMe && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                            You
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500 tabular-nums">
                        {r.cantAttend
                          ? "Can't attend"
                          : `${r.availableSlots.length} ${r.availableSlots.length === 1 ? 'slot' : 'slots'}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onToggleRequired(r.participantName)}
                        title={
                          isRequired
                            ? 'Remove from required attendees'
                            : 'Require this person in Best Times'
                        }
                        className={[
                          'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                          isRequired
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800',
                        ].join(' ')}
                      >
                        <Filter className="h-3 w-3" />
                        Must
                      </button>
                      {canModify && (
                        <>
                          <button
                            type="button"
                            onClick={() => onEditParticipant(r)}
                            title="Edit availability"
                            className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteParticipant(r.participantName)}
                            title="Remove response"
                            className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {r.note && (
                    <div className="mt-1.5 flex items-start gap-1 text-[11px] text-zinc-600">
                      <MessageSquare className="mt-0.5 h-3 w-3 shrink-0 text-zinc-400" />
                      <span>{r.note}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Live hovered slot inspector pinned at bottom — zero layout shift on Top 3 */}
      {responses.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          {inspectedSlot ? (
            <>
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span>{formatUtcDateShort(inspectedSlot.utcSec, viewerTz)}</span>
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {formatUtcTime(inspectedSlot.utcSec, viewerTz)} –{' '}
                  {formatUtcTime(inspectedSlot.utcSec + slotMinutes * 60, viewerTz)}
                </span>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="mb-1 font-medium text-blue-700">
                    Available ({inspectedSlot.present.length})
                  </div>
                  {inspectedSlot.present.length === 0 ? (
                    <p className="text-zinc-400">Nobody</p>
                  ) : (
                    <ul className="space-y-0.5 text-zinc-700">
                      {inspectedSlot.present.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <div className="mb-1 font-medium text-zinc-500">
                    Unavailable ({inspectedSlot.missing.length})
                  </div>
                  {inspectedSlot.missing.length === 0 ? (
                    <p className="text-zinc-400">None</p>
                  ) : (
                    <ul className="space-y-0.5 text-zinc-400">
                      {inspectedSlot.missing.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-zinc-400">
              Hover any time slot on the grid to inspect who is available.
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
