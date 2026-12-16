import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  LayoutDashboard,
  Lock,
  Pin,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  computeBestWindows,
  countPresentForWindow,
  formatSettledDiscordAnnouncement,
  formatUtcDateShort,
  formatUtcTime,
  generateIcsContent,
  generateMultiIcsContent,
  groupSlotsByViewerDay,
  mergeSelectedSlotsToWindows,
} from '../../shared/schedule';
import type { BestWindow, ParticipantResponse, Poll, SettledWindow } from '../../shared/types';
import {
  addRosterMembers,
  createConfirmPoll,
  deletePoll,
  deleteResponse,
  getPoll,
  lockPoll,
  releasePollClaim,
  removeRosterMember,
  saveResponse,
  settlePoll,
} from '../api';
import {
  AvailabilityGrid,
  type GridInteractionMode,
} from '../components/AvailabilityGrid';
import { BestTimesPanel } from '../components/BestTimesPanel';
import { HeaderPortal } from '../components/HeaderPortal';
import { OwnerDashboard } from '../components/OwnerDashboard';
import {
  clearEditToken,
  getAdminToken,
  getEditToken,
  removeSavedPoll,
  setAdminToken,
  setEditToken,
  upsertSavedPoll,
} from '../storage';
import { detectBrowserTimeZone, getAvailableTimeZones } from '../timezones';

interface PollPageProps {
  pollId: string;
  onGoHome: () => void;
  onOpenConfirmPoll: (confirmPollId: string) => void;
}

export function PollPage({ pollId, onGoHome, onOpenConfirmPoll }: PollPageProps) {
  const [poll, setPoll] = useState<Poll | null>(null);
  const [responses, setResponses] = useState<ParticipantResponse[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [myParticipantName, setMyParticipantName] = useState<string | null>(null);
  const [claimedNames, setClaimedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'timeline' | 'dashboard'>(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    return tab === 'dashboard' ? 'dashboard' : 'timeline';
  });
  const [viewerTz, setViewerTz] = useState(() => detectBrowserTimeZone());
  const [durationMinutes, setDurationMinutes] = useState<number>(60);
  const [requiredNames, setRequiredNames] = useState<string[]>([]);

  // Privacy switch: hidden by default so teammates don't see others' time frames
  const [showTeamAvailability, setShowTeamAvailability] = useState(false);
  const [interactionMode, setInteractionMode] = useState<GridInteractionMode>('availability');

  // Availability editor state
  const [participantName, setParticipantName] = useState('');
  const [note, setNote] = useState('');
  const [editingOriginalName, setEditingOriginalName] = useState<string | null>(null);
  const [selectedSlots, setSelectedSlots] = useState<Set<number>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ text: string; isError?: boolean } | null>(null);

  // Creator final-time picker state
  const [pickedFinalSlots, setPickedFinalSlots] = useState<Set<number>>(() => new Set());
  const [creatingConfirmPoll, setCreatingConfirmPoll] = useState(false);

  // Interactive inspection state
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedEditLink, setCopiedEditLink] = useState(false);
  const [copiedSettledDiscord, setCopiedSettledDiscord] = useState(false);
  const [hoveredWindow, setHoveredWindow] = useState<BestWindow | null>(null);
  const [focusedParticipant, setFocusedParticipant] = useState<string | null>(null);
  const [inspectedUtc, setInspectedUtc] = useState<number | null>(null);

  const timeZones = useMemo(() => getAvailableTimeZones(), []);

  // Ingest #admin=... or #edit=... from URL hash fragment (never sent to server/logs),
  // with backward-compatible fallback for legacy ?admin= / ?edit= query strings.
  useEffect(() => {
    const hashRaw = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(hashRaw);
    const queryParams = new URLSearchParams(window.location.search);
    let dirty = false;

    const urlAdmin = hashParams.get('admin') || queryParams.get('admin');
    const urlEdit = hashParams.get('edit') || queryParams.get('edit');
    if (urlAdmin) {
      setAdminToken(pollId, urlAdmin);
      hashParams.delete('admin');
      queryParams.delete('admin');
      dirty = true;
    }
    if (urlEdit) {
      setEditToken(pollId, urlEdit);
      hashParams.delete('edit');
      queryParams.delete('edit');
      dirty = true;
    }
    if (dirty) {
      const qs = queryParams.toString();
      const hs = hashParams.toString();
      const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${hs ? `#${hs}` : ''}`;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, [pollId]);

  const loadPoll = useCallback(async () => {
    try {
      const adminToken = getAdminToken(pollId);
      const editToken = getEditToken(pollId);
      const data = await getPoll(pollId, { adminToken, editToken });
      setPoll(data.poll);
      setResponses(data.responses);
      setIsOwner(data.isOwner);
      setMyParticipantName(data.myParticipantName);
      setClaimedNames(data.claimedNames);

      // If the user already has a claimed identity on this poll, prefill their form automatically
      if (data.myParticipantName) {
        const mine = data.responses.find(
          (r) => r.participantName.toLowerCase() === data.myParticipantName!.toLowerCase(),
        );
        if (mine) {
          setParticipantName(mine.participantName);
          setEditingOriginalName(mine.participantName);
          setSelectedSlots(new Set(mine.availableSlots));
          setNote(mine.note || '');
        }
      }

      // Record EVERY opened poll in "My Polls" so it always reflects polls this user opened
      upsertSavedPoll({
        id: data.poll.id,
        kind: 'poll',
        title: data.poll.title,
        role: data.isOwner ? 'owner' : data.myParticipantName ? 'participant' : 'viewer',
        participantName: data.myParticipantName ?? undefined,
        updatedAt: Math.floor(Date.now() / 1000),
      });

      setDurationMinutes((prev) =>
        prev % data.poll.slotMinutes === 0 ? prev : Math.max(60, data.poll.slotMinutes),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load poll.');
    } finally {
      setLoading(false);
    }
  }, [pollId]);

  useEffect(() => {
    loadPoll();
  }, [loadPoll]);

  const columns = useMemo(() => {
    if (!poll) return [];
    return groupSlotsByViewerDay(poll.allowedSlots, viewerTz, poll.slotMinutes);
  }, [poll, viewerTz]);

  const bestWindows = useMemo(() => {
    if (!poll) return [];
    return computeBestWindows(
      poll.allowedSlots,
      responses,
      poll.slotMinutes,
      durationMinutes,
      requiredNames,
    );
  }, [poll, responses, durationMinutes, requiredNames]);

  const pickedWindows = useMemo(() => {
    if (!poll) return [];
    return mergeSelectedSlotsToWindows(
      Array.from(pickedFinalSlots),
      poll.slotMinutes,
      responses,
    );
  }, [poll, pickedFinalSlots, responses]);

  const inspectedSlot = useMemo(() => {
    if (!showTeamAvailability || inspectedUtc === null) return null;
    const present: string[] = [];
    const missing: string[] = [];
    for (const r of responses) {
      if (r.availableSlots.includes(inspectedUtc)) present.push(r.participantName);
      else missing.push(r.participantName);
    }
    return { utcSec: inspectedUtc, present, missing };
  }, [showTeamAvailability, inspectedUtc, responses]);

  const claimedSet = useMemo(
    () => new Set(claimedNames.map((n) => n.toLowerCase())),
    [claimedNames],
  );

  function handleToggleTeamAvailability(next: boolean) {
    setShowTeamAvailability(next);
    if (!next) {
      setInteractionMode('availability');
      setInspectedUtc(null);
      setHoveredWindow(null);
      setFocusedParticipant(null);
    }
  }

  function handleSetSelectedSlots(next: Set<number>) {
    if (poll?.isLocked && !isOwner) return;
    setSelectedSlots(next);
  }

  function handleSetPickedFinalSlots(next: Set<number>) {
    if (!isOwner) return;
    setPickedFinalSlots(next);
  }

  function handleToggleWindowPicked(win: BestWindow) {
    if (!poll || !isOwner) return;
    const stepSec = poll.slotMinutes * 60;
    const windowSlots: number[] = [];
    for (let t = win.startUtc; t < win.endUtc; t += stepSec) {
      windowSlots.push(t);
    }
    setPickedFinalSlots((prev) => {
      const next = new Set(prev);
      const allAlreadyPicked = windowSlots.every((s) => next.has(s));
      for (const s of windowSlots) {
        if (allAlreadyPicked) next.delete(s);
        else next.add(s);
      }
      return next;
    });
  }

  async function handleSaveResponseInternal(cantAttend: boolean) {
    if (!poll) return;
    const trimmed = participantName.trim();
    if (!trimmed) {
      setSaveMessage({
        text: poll.roster.length > 0 ? 'Select your name from the team list first.' : 'Enter your name first.',
        isError: true,
      });
      return;
    }

    setSaving(true);
    setSaveMessage(null);
    try {
      const adminToken = getAdminToken(poll.id);
      const editToken = getEditToken(poll.id);
      const res = await saveResponse(
        poll.id,
        {
          participantName: trimmed,
          availableSlots: cantAttend ? [] : Array.from(selectedSlots).sort((a, b) => a - b),
          note: note.trim(),
          cantAttend,
        },
        { adminToken, editToken },
      );

      if (res.editToken) {
        setEditToken(poll.id, res.editToken);
        setMyParticipantName(trimmed);
      }
      if (cantAttend) {
        setSelectedSlots(new Set());
      }
      setResponses(res.responses);
      setClaimedNames(res.claimedNames);
      setEditingOriginalName(trimmed);

      upsertSavedPoll({
        id: poll.id,
        kind: 'poll',
        title: poll.title,
        role: isOwner ? 'owner' : 'participant',
        participantName: trimmed,
        updatedAt: Math.floor(Date.now() / 1000),
      });

      setSaveMessage({
        text: cantAttend
          ? `Marked ${trimmed} as unable to attend.`
          : `Saved availability for ${trimmed}.`,
      });
      setTimeout(() => setSaveMessage(null), 3500);
    } catch (err) {
      setSaveMessage({
        text: err instanceof Error ? err.message : 'Failed to save.',
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAvailability(e: React.FormEvent) {
    e.preventDefault();
    await handleSaveResponseInternal(false);
  }

  async function handleDeleteParticipant(name: string) {
    if (!poll) return;
    try {
      const res = await deleteResponse(poll.id, name, {
        adminToken: getAdminToken(poll.id),
        editToken: getEditToken(poll.id),
      });
      setResponses(res.responses);
      setClaimedNames(res.claimedNames);
      setRequiredNames((prev) => prev.filter((n) => n.toLowerCase() !== name.toLowerCase()));
      if (myParticipantName?.toLowerCase() === name.toLowerCase()) {
        clearEditToken(poll.id);
        setMyParticipantName(null);
        setParticipantName('');
        setEditingOriginalName(null);
        setSelectedSlots(new Set());
        setNote('');
      }
    } catch (err) {
      setSaveMessage({
        text: err instanceof Error ? err.message : 'Failed to delete response.',
        isError: true,
      });
    }
  }

  async function handleReleaseClaim(name: string) {
    if (!poll) return;
    const adminToken = getAdminToken(poll.id);
    if (!adminToken) return;
    const res = await releasePollClaim(poll.id, name, adminToken);
    setResponses(res.responses);
    setClaimedNames(res.claimedNames);
    if (myParticipantName?.toLowerCase() === name.toLowerCase()) {
      clearEditToken(poll.id);
      setMyParticipantName(null);
    }
  }

  async function handleUpdateSettledWindows(windows: SettledWindow[], lock?: boolean) {
    if (!poll) return;
    const adminToken = getAdminToken(poll.id);
    if (!adminToken) return;
    const res = await settlePoll(poll.id, { windows, lock }, adminToken);
    setPoll(res.poll);
  }

  async function handleAddSettledWindow(win: BestWindow) {
    if (!poll) return;
    if (poll.settledWindows.some((w) => w.startUtc === win.startUtc && w.endUtc === win.endUtc)) {
      return;
    }
    const next: SettledWindow[] = [
      ...poll.settledWindows,
      {
        id: `m-${Math.random().toString(36).slice(2, 8)}`,
        startUtc: win.startUtc,
        endUtc: win.endUtc,
      },
    ];
    await handleUpdateSettledWindows(next);
  }

  async function handleAddRosterMembers(names: string[]) {
    if (!poll) return;
    const adminToken = getAdminToken(poll.id);
    if (!adminToken) return;
    const res = await addRosterMembers(poll.id, names, adminToken);
    setPoll(res.poll);
  }

  async function handleRemoveRosterMember(name: string) {
    if (!poll) return;
    const adminToken = getAdminToken(poll.id);
    if (!adminToken) return;
    const res = await removeRosterMember(poll.id, name, adminToken);
    setPoll(res.poll);
  }

  async function handleToggleLock(isLocked: boolean) {
    if (!poll) return;
    const adminToken = getAdminToken(poll.id);
    if (!adminToken) return;
    const res = await lockPoll(poll.id, isLocked, adminToken);
    setPoll(res.poll);
  }

  async function handleDeletePoll() {
    if (!poll) return;
    const adminToken = getAdminToken(poll.id);
    if (!adminToken) return;
    await deletePoll(poll.id, adminToken);
    removeSavedPoll(poll.id, 'poll');
    if (poll.activeConfirmPollId) {
      removeSavedPoll(poll.activeConfirmPollId, 'confirm');
    }
    onGoHome();
  }

  async function handleCreateConfirmPoll(windows: BestWindow[]) {
    if (!poll || !isOwner || windows.length === 0) return;
    const adminToken = getAdminToken(poll.id);
    setCreatingConfirmPoll(true);
    try {
      const res = await createConfirmPoll(
        {
          sourcePollId: poll.id,
          title: poll.title,
          description: poll.description,
          options: windows.slice(0, 10).map((w) => ({
            startUtc: w.startUtc,
            endUtc: w.endUtc,
          })),
          roster: poll.roster,
        },
        adminToken,
      );
      setAdminToken(res.id, res.adminToken);
      upsertSavedPoll({
        id: res.id,
        kind: 'confirm',
        title: `${poll.title} (Confirm)`,
        role: 'owner',
        updatedAt: Math.floor(Date.now() / 1000),
      });
      onOpenConfirmPoll(res.id);
    } catch (err) {
      setSaveMessage({
        text: err instanceof Error ? err.message : 'Could not create confirmation poll.',
        isError: true,
      });
    } finally {
      setCreatingConfirmPoll(false);
    }
  }

  function handleEditParticipant(r: ParticipantResponse) {
    setActiveTab('timeline');
    setInteractionMode('availability');
    setParticipantName(r.participantName);
    setEditingOriginalName(r.participantName);
    setSelectedSlots(new Set(r.availableSlots));
    setNote(r.note || '');
    setSaveMessage(null);
  }

  function handleDownloadAllIcs() {
    if (!poll || poll.settledWindows.length === 0) return;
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

  function handleDownloadSingleIcs(w: SettledWindow) {
    if (!poll) return;
    const ics = generateIcsContent({
      uid: `slotin-${poll.id}-${w.id}`,
      title: w.label ? `${poll.title} — ${w.label}` : poll.title,
      description: poll.description,
      startUtc: w.startUtc,
      endUtc: w.endUtc,
    });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(w.label || poll.title).toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'meeting'}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopySettledDiscord() {
    if (!poll || poll.settledWindows.length === 0) return;
    const enriched = poll.settledWindows.map((w) => ({
      ...w,
      presentCount: countPresentForWindow(w.startUtc, w.endUtc, poll.slotMinutes, responses),
      totalCount: responses.length,
    }));
    const text = formatSettledDiscordAnnouncement(poll.title, enriched, poll.description);
    await navigator.clipboard.writeText(text);
    setCopiedSettledDiscord(true);
    setTimeout(() => setCopiedSettledDiscord(false), 2000);
  }

  async function handleCopyMyEditLink() {
    if (!poll) return;
    const token = getEditToken(poll.id);
    if (!token) return;
    const url = `${window.location.origin}/p/${poll.id}#edit=${encodeURIComponent(token)}`;
    await navigator.clipboard.writeText(url);
    setCopiedEditLink(true);
    setTimeout(() => setCopiedEditLink(false), 2000);
  }

  async function handleCopyLink() {
    if (!poll) return;
    const cleanUrl = `${window.location.origin}/p/${poll.id}`;
    await navigator.clipboard.writeText(cleanUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  function handleToggleRequired(name: string) {
    setRequiredNames((prev) => {
      const exists = prev.some((n) => n.toLowerCase() === name.toLowerCase());
      if (exists) return prev.filter((n) => n.toLowerCase() !== name.toLowerCase());
      return [...prev, name];
    });
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 text-center text-sm text-zinc-500">
        Loading poll...
      </div>
    );
  }

  if (error || !poll) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-lg font-semibold text-zinc-900">Poll not found</h1>
        <p className="mt-2 text-sm text-zinc-500">
          {error ?? 'Check the link or create a new poll.'}
        </p>
        <button
          type="button"
          onClick={onGoHome}
          className="mt-5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          Create a new poll
        </button>
      </div>
    );
  }

  const identityLockedForNonOwner = !isOwner && myParticipantName !== null;
  const adminToken = getAdminToken(poll.id) ?? '';

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-6">
      {/* Contextual Top Header Bar: Title + Owner Tabs + Timezone + Share */}
      <HeaderPortal slotId="header-left-slot">
        <span className="mx-1 text-zinc-300">/</span>
        <span className="max-w-[160px] truncate text-sm font-semibold text-zinc-900 sm:max-w-[240px]">
          {poll.title}
        </span>
        {isOwner && (
          <span className="ml-2 hidden items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-white md:inline-flex">
            <ShieldCheck className="h-3 w-3 text-blue-300" />
            Owner
          </span>
        )}
        {poll.isLocked && (
          <span className="ml-1.5 hidden items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 md:inline-flex">
            <Lock className="h-2.5 w-2.5" />
            Locked
          </span>
        )}
      </HeaderPortal>

      {(isOwner || poll.activeConfirmPollId) && (
        <HeaderPortal slotId="header-center-slot">
          <div className="flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('timeline')}
              className={[
                'rounded-md px-2.5 py-1 transition-colors',
                activeTab === 'timeline'
                  ? 'bg-white text-zinc-950 shadow-xs'
                  : 'text-zinc-500 hover:text-zinc-900',
              ].join(' ')}
            >
              Timeline
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className={[
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors',
                  activeTab === 'dashboard'
                    ? 'bg-white text-zinc-950 shadow-xs'
                    : 'text-zinc-500 hover:text-zinc-900',
                ].join(' ')}
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Dashboard
              </button>
            )}
            {poll.activeConfirmPollId && (
              <button
                type="button"
                onClick={() => onOpenConfirmPoll(poll.activeConfirmPollId!)}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-blue-700 transition-colors hover:bg-blue-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Confirm poll
              </button>
            )}
          </div>
        </HeaderPortal>
      )}

      <HeaderPortal slotId="header-actions-slot">
        <div className="hidden items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 lg:flex">
          <Globe className="h-3.5 w-3.5 text-zinc-400" />
          <select
            aria-label="Viewer timezone"
            value={viewerTz}
            onChange={(e) => setViewerTz(e.target.value)}
            className="max-w-[130px] bg-transparent text-xs font-medium text-zinc-700 focus:outline-none"
          >
            {timeZones.map((tz) => (
              <option key={tz} value={tz}>
                {tz.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={loadPoll}
          title="Refresh responses"
          className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 transition-colors hover:bg-zinc-50 hover:text-zinc-900"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={handleCopyLink}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800"
        >
          {copiedLink ? (
            <>
              <Check className="h-3.5 w-3.5 text-blue-300" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Share link</span>
            </>
          )}
        </button>
      </HeaderPortal>

      {/* Settled Final Meetings Banner (supports multiple confirmed meetings per poll) */}
      {poll.settledWindows.length > 0 && (
        <div className="mb-5 rounded-2xl border border-blue-200 bg-blue-50/70 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-blue-700" />
              <span className="text-sm font-bold text-zinc-950">
                {poll.settledWindows.length === 1
                  ? 'Meeting time confirmed'
                  : `${poll.settledWindows.length} meeting times confirmed`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadAllIcs}
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                {poll.settledWindows.length === 1 ? 'Add to Calendar (.ics)' : 'Download all (.ics)'}
              </button>
              <button
                type="button"
                onClick={handleCopySettledDiscord}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-900 hover:bg-blue-50"
              >
                {copiedSettledDiscord ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-blue-700" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy for Discord
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {poll.settledWindows.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-white px-3 py-2"
              >
                <div>
                  {w.label && (
                    <div className="text-[11px] font-semibold text-blue-700">{w.label}</div>
                  )}
                  <div className="text-xs font-medium text-zinc-500">
                    {formatUtcDateShort(w.startUtc, viewerTz)}
                  </div>
                  <div className="text-sm font-bold text-zinc-900 tabular-nums">
                    {formatUtcTime(w.startUtc, viewerTz)} – {formatUtcTime(w.endUtc, viewerTz)}
                  </div>
                </div>
                {poll.settledWindows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDownloadSingleIcs(w)}
                    title="Download .ics for this meeting"
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100"
                  >
                    .ics
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact sub-bar: description + Team Availability switch (only when on Timeline) */}
      {(poll.description || activeTab === 'timeline') && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-zinc-600">{poll.description}</p>

          {activeTab === 'timeline' && (
            <label className="ml-auto inline-flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 select-none">
              <span>Show team availability</span>
              <button
                type="button"
                role="switch"
                aria-checked={showTeamAvailability}
                onClick={() => handleToggleTeamAvailability(!showTeamAvailability)}
                className={[
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
                  showTeamAvailability ? 'bg-blue-700' : 'bg-zinc-300',
                ].join(' ')}
              >
                <span
                  className={[
                    'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform',
                    showTeamAvailability ? 'translate-x-4.5' : 'translate-x-1',
                  ].join(' ')}
                />
              </button>
            </label>
          )}
        </div>
      )}

      {/* Owner Dashboard Tab */}
      {isOwner && activeTab === 'dashboard' ? (
        <OwnerDashboard
          poll={poll}
          columns={columns}
          responses={responses}
          viewerTz={viewerTz}
          adminToken={adminToken}
          top3Windows={bestWindows.slice(0, 3)}
          pickedWindows={pickedWindows}
          onUpdateSettledWindows={handleUpdateSettledWindows}
          onToggleLock={handleToggleLock}
          onAddRosterMembers={handleAddRosterMembers}
          onRemoveRosterMember={handleRemoveRosterMember}
          onReleaseClaim={handleReleaseClaim}
          onDeleteParticipant={handleDeleteParticipant}
          onDeletePoll={handleDeletePoll}
          onCreateConfirmPoll={handleCreateConfirmPoll}
          onOpenConfirmPoll={onOpenConfirmPoll}
          creatingConfirmPoll={creatingConfirmPoll}
        />
      ) : (
        /* Main 2-column Timeline layout */
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            {/* Owner-Only Mode Bar when team availability is visible */}
            {isOwner && showTeamAvailability && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200 bg-white p-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setInteractionMode('availability')}
                    className={[
                      'rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors',
                      interactionMode === 'availability'
                        ? 'bg-blue-600 text-white'
                        : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900',
                    ].join(' ')}
                  >
                    Mark my availability
                  </button>
                  <button
                    type="button"
                    onClick={() => setInteractionMode('pick-final')}
                    className={[
                      'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors',
                      interactionMode === 'pick-final'
                        ? 'bg-amber-500 text-white'
                        : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900',
                    ].join(' ')}
                  >
                    <Pin className="h-3.5 w-3.5" />
                    Pick final time(s)
                  </button>
                </div>

                {interactionMode === 'pick-final' && (
                  <span className="px-2 text-xs text-zinc-500">
                    Drag on the timeline to pick final time(s) to settle, copy, or confirm.
                  </span>
                )}
              </div>
            )}

            {/* Teammate Identification, Note & Save Card */}
            {interactionMode === 'availability' && (
              <form
                onSubmit={handleSaveAvailability}
                className="rounded-2xl border border-zinc-200 bg-white p-4"
              >
                {poll.isLocked && !isOwner ? (
                  <div className="flex items-center gap-2 text-xs font-medium text-amber-800">
                    <Lock className="h-4 w-4" />
                    Voting is locked by the poll owner.
                  </div>
                ) : (
                  <>
                    {/* Identity area: locked-in pill OR roster quick-claim OR free text */}
                    {identityLockedForNonOwner ? (
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/60 px-3.5 py-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
                          <UserCheck className="h-4 w-4 text-blue-600" />
                          Signed in as <span>{myParticipantName}</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyMyEditLink}
                          title="Open this link on another device to edit your availability"
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          {copiedEditLink ? (
                            <>
                              <Check className="h-3 w-3 text-blue-600" />
                              Edit link copied
                            </>
                          ) : (
                            <>
                              <KeyRound className="h-3 w-3" />
                              Copy my edit link
                            </>
                          )}
                        </button>
                      </div>
                    ) : poll.roster.length > 0 ? (
                      <div className="mb-3">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-semibold text-zinc-800">
                            Who are you? Click your name once to claim it
                          </span>
                          {isOwner && (
                            <span className="text-[11px] text-zinc-400">
                              Owner can select any member
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {poll.roster.map((name) => {
                            const isClaimedByOther =
                              !isOwner &&
                              claimedSet.has(name.toLowerCase()) &&
                              myParticipantName?.toLowerCase() !== name.toLowerCase();
                            const isSelectedName =
                              participantName.toLowerCase() === name.toLowerCase();

                            return (
                              <button
                                key={name}
                                type="button"
                                disabled={isClaimedByOther}
                                onClick={() => {
                                  setParticipantName(name);
                                  const existing = responses.find(
                                    (r) => r.participantName.toLowerCase() === name.toLowerCase(),
                                  );
                                  if (existing) {
                                    setEditingOriginalName(existing.participantName);
                                    setSelectedSlots(new Set(existing.availableSlots));
                                    setNote(existing.note || '');
                                  } else {
                                    setEditingOriginalName(null);
                                  }
                                }}
                                title={
                                  isClaimedByOther
                                    ? `${name} is already claimed. Ask the owner to release it if this is you.`
                                    : `Select ${name}`
                                }
                                className={[
                                  'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                                  isSelectedName
                                    ? 'border-blue-600 bg-blue-600 text-white'
                                    : isClaimedByOther
                                      ? 'cursor-not-allowed border-zinc-200 bg-zinc-100 text-zinc-400'
                                      : 'border-zinc-200 bg-zinc-50 text-zinc-800 hover:border-blue-400 hover:bg-blue-50',
                                ].join(' ')}
                              >
                                {isClaimedByOther && <Lock className="h-3 w-3" />}
                                {name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="mb-3">
                        <input
                          type="text"
                          maxLength={40}
                          placeholder="Enter your name to mark availability"
                          value={participantName}
                          onChange={(e) => setParticipantName(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                        />
                      </div>
                    )}

                    {/* Optional note / absence reason + Save actions */}
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        type="text"
                        maxLength={240}
                        placeholder="Optional note or reason if unavailable (e.g. Lab until 17:00 Thu)"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        className="min-w-[200px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                      />

                      <button
                        type="submit"
                        disabled={saving || !participantName.trim()}
                        className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-zinc-300"
                      >
                        {saving
                          ? 'Saving...'
                          : editingOriginalName
                            ? 'Update availability'
                            : 'Save availability'}
                      </button>

                      <button
                        type="button"
                        disabled={saving || !participantName.trim()}
                        onClick={() => handleSaveResponseInternal(true)}
                        title="Let the owner know you saw the poll but cannot make any of these times"
                        className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-600 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Can&apos;t make any
                      </button>

                      {isOwner && editingOriginalName && (
                        <button
                          type="button"
                          onClick={() => {
                            setParticipantName('');
                            setEditingOriginalName(null);
                            setSelectedSlots(new Set());
                            setNote('');
                          }}
                          title="Clear form"
                          className="rounded-xl border border-zinc-200 p-2 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
                      <span>
                        Click or drag across allowed time slots below ({selectedSlots.size}{' '}
                        selected).
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedSlots(new Set(poll.allowedSlots))}
                          className="font-medium text-blue-600 hover:text-blue-700"
                        >
                          Select all
                        </button>
                        <span className="text-zinc-300">|</span>
                        <button
                          type="button"
                          onClick={() => setSelectedSlots(new Set())}
                          className="font-medium text-zinc-600 hover:text-zinc-900"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    {saveMessage && (
                      <p
                        className={[
                          'mt-2.5 text-xs font-medium',
                          saveMessage.isError ? 'text-red-600' : 'text-blue-700',
                        ].join(' ')}
                      >
                        {saveMessage.text}
                      </p>
                    )}
                  </>
                )}
              </form>
            )}

            {/* Availability Grid */}
            <AvailabilityGrid
              columns={columns}
              responses={responses}
              showTeamAvailability={showTeamAvailability}
              interactionMode={isOwner ? interactionMode : 'availability'}
              selectedSlots={selectedSlots}
              pickedFinalSlots={pickedFinalSlots}
              editingName={editingOriginalName ?? (participantName.trim() || null)}
              highlightedWindow={hoveredWindow}
              focusedParticipant={focusedParticipant}
              onSetSelectedSlots={handleSetSelectedSlots}
              onSetPickedFinalSlots={handleSetPickedFinalSlots}
              onInspectSlot={setInspectedUtc}
            />
          </div>

          {/* Right sidebar */}
          <div className="lg:col-span-4">
            <BestTimesPanel
              pollTitle={poll.title}
              slotMinutes={poll.slotMinutes}
              viewerTz={viewerTz}
              isOwner={isOwner}
              myParticipantName={myParticipantName}
              showTeamAvailability={showTeamAvailability}
              onEnableTeamAvailability={() => handleToggleTeamAvailability(true)}
              responses={responses}
              durationMinutes={durationMinutes}
              onChangeDuration={setDurationMinutes}
              bestWindows={bestWindows}
              pickedWindows={pickedWindows}
              onToggleWindowPicked={handleToggleWindowPicked}
              onClearPickedWindows={() => setPickedFinalSlots(new Set())}
              onSettleWindow={handleAddSettledWindow}
              onCreateConfirmPoll={handleCreateConfirmPoll}
              creatingConfirmPoll={creatingConfirmPoll}
              requiredNames={requiredNames}
              onToggleRequired={handleToggleRequired}
              focusedParticipant={focusedParticipant}
              onHoverParticipant={setFocusedParticipant}
              onEditParticipant={handleEditParticipant}
              onDeleteParticipant={handleDeleteParticipant}
              onHoverWindow={setHoveredWindow}
              inspectedSlot={inspectedSlot}
            />
          </div>
        </div>
      )}
    </div>
  );
}
