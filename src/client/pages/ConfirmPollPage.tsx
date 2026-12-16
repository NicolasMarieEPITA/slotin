import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Globe,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  Lock,
  MessageSquare,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  formatDiscordPickedTimes,
  formatUtcDateShort,
  formatUtcTime,
  generateIcsContent,
} from '../../shared/schedule';
import type {
  BestWindow,
  ConfirmPoll,
  ConfirmVote,
  ConfirmVoteChoice,
} from '../../shared/types';
import {
  deleteConfirmVote,
  getConfirmPoll,
  getPoll,
  releaseConfirmClaim,
  saveConfirmVote,
  settlePoll,
} from '../api';
import {
  clearEditToken,
  getAdminToken,
  getEditToken,
  setAdminToken,
  setEditToken,
  upsertSavedPoll,
} from '../storage';
import { HeaderPortal } from '../components/HeaderPortal';
import { detectBrowserTimeZone, getAvailableTimeZones } from '../timezones';

interface ConfirmPollPageProps {
  confirmPollId: string;
  onGoHome: () => void;
  onOpenSourcePoll: (pollId: string, tab?: 'timeline' | 'dashboard') => void;
}

export function ConfirmPollPage({
  confirmPollId,
  onGoHome,
  onOpenSourcePoll,
}: ConfirmPollPageProps) {
  const [confirmPoll, setConfirmPoll] = useState<ConfirmPoll | null>(null);
  const [votes, setVotes] = useState<ConfirmVote[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [myParticipantName, setMyParticipantName] = useState<string | null>(null);
  const [claimedNames, setClaimedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewerTz, setViewerTz] = useState(() => detectBrowserTimeZone());
  const [participantName, setParticipantName] = useState('');
  const [note, setNote] = useState('');
  const [editingOriginalName, setEditingOriginalName] = useState<string | null>(null);
  const [draftVotes, setDraftVotes] = useState<Record<string, ConfirmVoteChoice>>({});
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ text: string; isError?: boolean } | null>(null);

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedEditLink, setCopiedEditLink] = useState(false);
  const [copiedOptionId, setCopiedOptionId] = useState<string | null>(null);
  const [confirmedOptionIds, setConfirmedOptionIds] = useState<Set<string>>(() => new Set());
  const [togglingOptionId, setTogglingOptionId] = useState<string | null>(null);

  const timeZones = useMemo(() => getAvailableTimeZones(), []);

  useEffect(() => {
    const hashRaw = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(hashRaw);
    const queryParams = new URLSearchParams(window.location.search);
    let dirty = false;

    const urlAdmin = hashParams.get('admin') || queryParams.get('admin');
    const urlEdit = hashParams.get('edit') || queryParams.get('edit');
    if (urlAdmin) {
      setAdminToken(confirmPollId, urlAdmin);
      hashParams.delete('admin');
      queryParams.delete('admin');
      dirty = true;
    }
    if (urlEdit) {
      setEditToken(confirmPollId, urlEdit);
      hashParams.delete('edit');
      queryParams.delete('edit');
      dirty = true;
    }
    if (dirty) {
      const qs = queryParams.toString();
      const hs = hashParams.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${qs ? `?${qs}` : ''}${hs ? `#${hs}` : ''}`,
      );
    }
  }, [confirmPollId]);

  const loadData = useCallback(async () => {
    try {
      let adminToken = getAdminToken(confirmPollId);
      let editToken = getEditToken(confirmPollId);

      let data = await getConfirmPoll(confirmPollId, { adminToken, editToken });

      // If linked to a source availability poll, automatically reuse its admin/edit tokens
      // so the same teammate identity carries over seamlessly without re-selecting!
      if (data.confirmPoll.sourcePollId) {
        const srcAdmin = getAdminToken(data.confirmPoll.sourcePollId);
        const srcEdit = getEditToken(data.confirmPoll.sourcePollId);
        let shouldRefetch = false;
        if (srcAdmin && !adminToken) {
          setAdminToken(confirmPollId, srcAdmin);
          adminToken = srcAdmin;
          shouldRefetch = true;
        }
        if (srcEdit && !editToken) {
          setEditToken(confirmPollId, srcEdit);
          editToken = srcEdit;
          shouldRefetch = true;
        }
        if (shouldRefetch) {
          data = await getConfirmPoll(confirmPollId, { adminToken, editToken });
        }
      }

      setConfirmPoll(data.confirmPoll);
      setVotes(data.votes);
      setIsOwner(data.isOwner);
      setMyParticipantName(data.myParticipantName);
      setClaimedNames(data.claimedNames);

      if (data.myParticipantName) {
        setParticipantName(data.myParticipantName);
        const mine = data.votes.find(
          (v) => v.participantName.toLowerCase() === data.myParticipantName!.toLowerCase(),
        );
        if (mine) {
          setEditingOriginalName(mine.participantName);
          setDraftVotes({ ...mine.votes });
          setNote(mine.note || '');
        }
      }

      upsertSavedPoll({
        id: data.confirmPoll.id,
        kind: 'confirm',
        title: `${data.confirmPoll.title} (Confirm)`,
        role: data.isOwner ? 'owner' : data.myParticipantName ? 'participant' : 'viewer',
        participantName: data.myParticipantName ?? undefined,
        updatedAt: Math.floor(Date.now() / 1000),
      });

      // Sync which options are already confirmed on the linked source poll
      if (data.confirmPoll.sourcePollId) {
        try {
          const src = await getPoll(data.confirmPoll.sourcePollId, {
            adminToken: getAdminToken(data.confirmPoll.sourcePollId),
          });
          const matched = new Set<string>();
          for (const opt of data.confirmPoll.options) {
            if (
              src.poll.settledWindows.some(
                (w) => w.startUtc === opt.startUtc && w.endUtc === opt.endUtc,
              )
            ) {
              matched.add(opt.id);
            }
          }
          setConfirmedOptionIds(matched);
        } catch {
          // ignore if source poll cannot be fetched
        }
      }

      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load confirmation poll.');
    } finally {
      setLoading(false);
    }
  }, [confirmPollId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const claimedSet = useMemo(
    () => new Set(claimedNames.map((n) => n.toLowerCase())),
    [claimedNames],
  );

  const optionTallies = useMemo(() => {
    if (!confirmPoll) return [];
    const list = confirmPoll.options.map((opt) => {
      const yes: string[] = [];
      const maybe: string[] = [];
      const no: string[] = [];
      for (const v of votes) {
        const choice = v.votes[opt.id];
        if (choice === 'yes') yes.push(v.participantName);
        else if (choice === 'maybe') maybe.push(v.participantName);
        else if (choice === 'no') no.push(v.participantName);
      }
      return { opt, yes, maybe, no };
    });

    const maxYes = Math.max(0, ...list.map((t) => t.yes.length));
    return list.map((t) => ({
      ...t,
      isLeader: maxYes > 0 && t.yes.length === maxYes,
    }));
  }, [confirmPoll, votes]);

  function setChoice(optionId: string, choice: ConfirmVoteChoice) {
    setDraftVotes((prev) => {
      const next = { ...prev };
      if (next[optionId] === choice) {
        delete next[optionId];
      } else {
        next[optionId] = choice;
      }
      return next;
    });
  }

  async function handleSaveVote(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmPoll) return;
    const trimmed = participantName.trim();
    if (!trimmed) {
      setSaveMessage({
        text: confirmPoll.roster.length > 0 ? 'Select your name first.' : 'Enter your name first.',
        isError: true,
      });
      return;
    }

    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await saveConfirmVote(
        confirmPoll.id,
        {
          participantName: trimmed,
          votes: draftVotes,
          note: note.trim(),
        },
        {
          adminToken: getAdminToken(confirmPoll.id),
          editToken: getEditToken(confirmPoll.id),
        },
      );
      if (res.editToken) {
        setEditToken(confirmPoll.id, res.editToken);
        if (confirmPoll.sourcePollId) {
          setEditToken(confirmPoll.sourcePollId, res.editToken);
        }
        setMyParticipantName(trimmed);
      }
      setVotes(res.votes);
      setClaimedNames(res.claimedNames);
      setEditingOriginalName(trimmed);

      upsertSavedPoll({
        id: confirmPoll.id,
        kind: 'confirm',
        title: `${confirmPoll.title} (Confirm)`,
        role: isOwner ? 'owner' : 'participant',
        participantName: trimmed,
        updatedAt: Math.floor(Date.now() / 1000),
      });

      setSaveMessage({ text: `Saved confirmation for ${trimmed}.` });
      setTimeout(() => setSaveMessage(null), 3000);
    } catch (err) {
      setSaveMessage({
        text: err instanceof Error ? err.message : 'Failed to save vote.',
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  function handleEditVoter(v: ConfirmVote) {
    setParticipantName(v.participantName);
    setEditingOriginalName(v.participantName);
    setDraftVotes({ ...v.votes });
    setNote(v.note || '');
    setSaveMessage(null);
  }

  async function handleDeleteVoter(name: string) {
    if (!confirmPoll) return;
    const res = await deleteConfirmVote(confirmPoll.id, name, {
      adminToken: getAdminToken(confirmPoll.id),
      editToken: getEditToken(confirmPoll.id),
    });
    setVotes(res.votes);
    setClaimedNames(res.claimedNames);
    if (myParticipantName?.toLowerCase() === name.toLowerCase()) {
      clearEditToken(confirmPoll.id);
      setMyParticipantName(null);
      setParticipantName('');
      setEditingOriginalName(null);
      setDraftVotes({});
      setNote('');
    }
  }

  async function handleReleaseClaim(name: string) {
    if (!confirmPoll) return;
    const token = getAdminToken(confirmPoll.id);
    if (!token) return;
    const res = await releaseConfirmClaim(confirmPoll.id, name, token);
    setVotes(res.votes);
    setClaimedNames(res.claimedNames);
  }

  async function handleToggleConfirmOnSourcePoll(
    optId: string,
    startUtc: number,
    endUtc: number,
  ) {
    if (!confirmPoll?.sourcePollId) return;
    const token = getAdminToken(confirmPoll.sourcePollId) ?? getAdminToken(confirmPoll.id);
    if (!token) return;
    setTogglingOptionId(optId);
    try {
      const current = await getPoll(confirmPoll.sourcePollId, { adminToken: token });
      const existing = current.poll.settledWindows;
      const alreadyConfirmed = existing.some(
        (w) => w.startUtc === startUtc && w.endUtc === endUtc,
      );
      const next = alreadyConfirmed
        ? existing.filter((w) => !(w.startUtc === startUtc && w.endUtc === endUtc))
        : [...existing, { startUtc, endUtc }];

      await settlePoll(confirmPoll.sourcePollId, { windows: next }, token);
      setConfirmedOptionIds((prev) => {
        const updated = new Set(prev);
        if (alreadyConfirmed) updated.delete(optId);
        else updated.add(optId);
        return updated;
      });
    } finally {
      setTogglingOptionId(null);
    }
  }

  function handleDownloadIcs(startUtc: number, endUtc: number) {
    if (!confirmPoll) return;
    const ics = generateIcsContent({
      uid: `slotin-confirm-${confirmPoll.id}-${startUtc}`,
      title: confirmPoll.title,
      description: confirmPoll.description,
      startUtc,
      endUtc,
    });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${confirmPoll.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'meeting'}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyLink() {
    if (!confirmPoll) return;
    await navigator.clipboard.writeText(`${window.location.origin}/c/${confirmPoll.id}`);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  async function handleCopyMyEditLink() {
    if (!confirmPoll) return;
    const token = getEditToken(confirmPoll.id);
    if (!token) return;
    const url = `${window.location.origin}/c/${confirmPoll.id}#edit=${encodeURIComponent(token)}`;
    await navigator.clipboard.writeText(url);
    setCopiedEditLink(true);
    setTimeout(() => setCopiedEditLink(false), 2000);
  }

  async function handleCopyDiscordInvite() {
    if (!confirmPoll) return;
    const windows: BestWindow[] = confirmPoll.options.map((opt) => ({
      startUtc: opt.startUtc,
      endUtc: opt.endUtc,
      present: [],
      missing: [],
      allRequiredPresent: true,
      slotCount: 1,
    }));
    const text = formatDiscordPickedTimes(
      confirmPoll.title,
      windows,
      0,
      `${window.location.origin}/c/${confirmPoll.id}`,
    );
    await navigator.clipboard.writeText(text);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  }

  async function handleCopyConfirmedOption(
    optId: string,
    startUtc: number,
    endUtc: number,
    yesNames: string[],
  ) {
    if (!confirmPoll) return;
    const countPrefix = votes.length > 0 ? `(${yesNames.length}/${votes.length}) ` : '';
    const lines = [`## ✅ ${confirmPoll.title} — Confirmed`];
    if (confirmPoll.description.trim()) {
      lines.push(`> ${confirmPoll.description.trim()}`);
    }
    lines.push(
      `> 📅 ${countPrefix}**<t:${startUtc}:F> – <t:${endUtc}:t>** · <t:${startUtc}:R>`,
    );
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedOptionId(optId);
    setTimeout(() => setCopiedOptionId(null), 2000);
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center text-sm text-zinc-500">
        Loading confirmation poll...
      </div>
    );
  }

  if (error || !confirmPoll) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-lg font-semibold text-zinc-900">Confirmation poll not found</h1>
        <p className="mt-2 text-sm text-zinc-500">{error ?? 'Check the link or start a new poll.'}</p>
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

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <HeaderPortal slotId="header-left-slot">
        <span className="mx-1 text-zinc-300">/</span>
        <span className="max-w-[160px] truncate text-sm font-semibold text-zinc-900 sm:max-w-[240px]">
          {confirmPoll.title}
        </span>
        {isOwner && (
          <span className="ml-2 hidden items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-white md:inline-flex">
            <ShieldCheck className="h-3 w-3 text-blue-300" />
            Owner
          </span>
        )}
      </HeaderPortal>

      {confirmPoll.sourcePollId && (
        <HeaderPortal slotId="header-center-slot">
          <div className="flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => onOpenSourcePoll(confirmPoll.sourcePollId!, 'timeline')}
              className="rounded-md px-2.5 py-1 text-zinc-500 transition-colors hover:text-zinc-900"
            >
              Timeline
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => onOpenSourcePoll(confirmPoll.sourcePollId!, 'dashboard')}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-zinc-500 transition-colors hover:text-zinc-900"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Dashboard
              </button>
            )}
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-zinc-950 shadow-xs"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" />
              Confirm poll
            </button>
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
          onClick={handleCopyDiscordInvite}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50"
        >
          {copiedInvite ? (
            <>
              <Check className="h-3.5 w-3.5 text-blue-700" />
              <span className="hidden sm:inline">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5 text-zinc-500" />
              <span className="hidden sm:inline">Discord invite</span>
            </>
          )}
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

      {confirmPoll.description && (
        <p className="mb-5 text-sm text-zinc-600">{confirmPoll.description}</p>
      )}

      {/* Voter Identity, Note & Save bar */}
      <form
        onSubmit={handleSaveVote}
        className="mb-5 rounded-2xl border border-zinc-200 bg-white p-4"
      >
        {identityLockedForNonOwner ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/60 px-3.5 py-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
              <UserCheck className="h-4 w-4 text-blue-600" />
              Signed in as <span>{myParticipantName}</span>
            </div>
            <button
              type="button"
              onClick={handleCopyMyEditLink}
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
        ) : confirmPoll.roster.length > 0 ? (
          <div className="mb-3">
            <div className="mb-2 text-xs font-semibold text-zinc-800">
              Who are you? Click your name once to claim it
            </div>
            <div className="flex flex-wrap gap-1.5">
              {confirmPoll.roster.map((name) => {
                const isClaimedByOther =
                  !isOwner &&
                  claimedSet.has(name.toLowerCase()) &&
                  myParticipantName?.toLowerCase() !== name.toLowerCase();
                const isSelectedName = participantName.toLowerCase() === name.toLowerCase();
                return (
                  <button
                    key={name}
                    type="button"
                    disabled={isClaimedByOther}
                    onClick={() => {
                      setParticipantName(name);
                      const existing = votes.find(
                        (v) => v.participantName.toLowerCase() === name.toLowerCase(),
                      );
                      if (existing) {
                        setEditingOriginalName(existing.participantName);
                        setDraftVotes({ ...existing.votes });
                        setNote(existing.note || '');
                      } else {
                        setEditingOriginalName(null);
                      }
                    }}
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
              placeholder="Your name"
              value={participantName}
              onChange={(e) => setParticipantName(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            maxLength={240}
            placeholder="Optional note or reason (e.g. Can join 10 min late)"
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
                ? 'Update confirmation'
                : 'Save confirmation'}
          </button>
        </div>
        {saveMessage && (
          <p
            className={[
              'mt-2 text-xs font-medium',
              saveMessage.isError ? 'text-red-600' : 'text-blue-700',
            ].join(' ')}
          >
            {saveMessage.text}
          </p>
        )}
      </form>

      {/* Candidate Options List */}
      <div className="space-y-3">
        {optionTallies.map(({ opt, yes, maybe, no, isLeader }) => {
          const myChoice = draftVotes[opt.id];
          const isConfirmedFinal = confirmedOptionIds.has(opt.id);
          const isToggling = togglingOptionId === opt.id;
          return (
            <div
              key={opt.id}
              className={[
                'rounded-2xl border bg-white p-4 sm:p-5 transition-colors',
                isConfirmedFinal
                  ? 'border-blue-500 ring-1 ring-blue-200'
                  : isLeader
                    ? 'border-blue-200'
                    : 'border-zinc-200',
              ].join(' ')}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-zinc-500">
                      {formatUtcDateShort(opt.startUtc, viewerTz)}
                    </span>
                    {isConfirmedFinal && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                        <Check className="h-3 w-3" />
                        Confirmed
                      </span>
                    )}
                    {isLeader && !isConfirmedFinal && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                        Leading
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-lg font-bold text-zinc-900 tabular-nums">
                    {formatUtcTime(opt.startUtc, viewerTz)} – {formatUtcTime(opt.endUtc, viewerTz)}
                  </div>
                </div>

                {/* Yes / Maybe / Not available selector */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setChoice(opt.id, 'yes')}
                    className={[
                      'inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors',
                      myChoice === 'yes'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-800',
                    ].join(' ')}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Available
                  </button>
                  <button
                    type="button"
                    onClick={() => setChoice(opt.id, 'maybe')}
                    className={[
                      'inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors',
                      myChoice === 'maybe'
                        ? 'border-amber-500 bg-amber-500 text-white'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-amber-200 hover:bg-amber-50 hover:text-amber-800',
                    ].join(' ')}
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    If needed
                  </button>
                  <button
                    type="button"
                    onClick={() => setChoice(opt.id, 'no')}
                    className={[
                      'inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors',
                      myChoice === 'no'
                        ? 'border-red-600 bg-red-600 text-white'
                        : 'border-red-200 bg-red-50/60 text-red-700 hover:border-red-300 hover:bg-red-100/80',
                    ].join(' ')}
                  >
                    <X className="h-3.5 w-3.5" />
                    Not available
                  </button>
                </div>
              </div>

              {/* Tally & actions */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-zinc-600">
                  <span className="font-semibold text-blue-700 tabular-nums">
                    {yes.length} available
                    {yes.length > 0 ? `: ${yes.join(', ')}` : ''}
                  </span>
                  {maybe.length > 0 && (
                    <span className="text-amber-700 tabular-nums">
                      {maybe.length} if needed: {maybe.join(', ')}
                    </span>
                  )}
                  {no.length > 0 && (
                    <span className="font-medium text-red-600 tabular-nums">
                      {no.length} not available: {no.join(', ')}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleDownloadIcs(opt.startUtc, opt.endUtc)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" />
                    .ics
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyConfirmedOption(opt.id, opt.startUtc, opt.endUtc, yes)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    {copiedOptionId === opt.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-blue-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy for Discord
                      </>
                    )}
                  </button>
                  {isOwner && confirmPoll.sourcePollId && (
                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() =>
                        handleToggleConfirmOnSourcePoll(opt.id, opt.startUtc, opt.endUtc)
                      }
                      title={
                        isConfirmedFinal
                          ? 'Click to remove from confirmed meetings'
                          : 'Add this time to confirmed meetings on the main poll'
                      }
                      className={[
                        'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50',
                        isConfirmedFinal
                          ? 'border border-blue-600 bg-blue-50 text-blue-800 hover:bg-blue-100'
                          : 'bg-zinc-900 text-white hover:bg-zinc-800',
                      ].join(' ')}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {isConfirmedFinal ? 'Confirmed ✓' : 'Confirm as final'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Responded list + notes & Owner claim management */}
      {votes.length > 0 && (
        <div className="mt-6 rounded-2xl border border-zinc-200 bg-white p-4">
          <h2 className="text-xs font-semibold text-zinc-700">
            Responses ({votes.length})
          </h2>
          <div className="mt-3 space-y-2">
            {votes.map((v) => {
              const isMe =
                myParticipantName !== null &&
                myParticipantName.toLowerCase() === v.participantName.toLowerCase();
              const canModify = isOwner || isMe;
              return (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-100 bg-zinc-50/70 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-zinc-900">
                      <span>{v.participantName}</span>
                      {isMe && (
                        <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                          You
                        </span>
                      )}
                    </div>
                    {v.note && (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-600">
                        <MessageSquare className="h-3 w-3 text-zinc-400" />
                        <span>{v.note}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isOwner && v.isClaimed && (
                      <button
                        type="button"
                        onClick={() => handleReleaseClaim(v.participantName)}
                        className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100"
                      >
                        Release claim
                      </button>
                    )}
                    {canModify && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleEditVoter(v)}
                          title="Edit response"
                          className="rounded-md p-1 text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-900"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteVoter(v.participantName)}
                          title="Delete response"
                          className="rounded-md p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
