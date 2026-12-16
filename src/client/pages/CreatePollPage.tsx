import { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, Globe, KeyRound, Plus, Users, X } from 'lucide-react';
import { expandDayConfigsToUtcSlots } from '../../shared/schedule';
import type { DayConfig, SlotMinutes, TimeWindow } from '../../shared/types';
import { createPoll, getAppConfig } from '../api';
import { CalendarPicker } from '../components/CalendarPicker';
import { DayWindowsEditor } from '../components/DayWindowsEditor';
import { setAdminToken, upsertSavedPoll } from '../storage';
import { detectBrowserTimeZone, getAvailableTimeZones } from '../timezones';

interface CreatePollPageProps {
  onCreated: (pollId: string) => void;
}

function defaultWindowsForNewDay(): TimeWindow[] {
  return [{ id: `w-${Math.random().toString(36).slice(2, 8)}`, startMin: 540, endMin: 1020 }];
}

function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function CreatePollPage({ onCreated }: CreatePollPageProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [organizerTz, setOrganizerTz] = useState(() => detectBrowserTimeZone());
  const [slotMinutes, setSlotMinutes] = useState<SlotMinutes>(30);
  const [days, setDays] = useState<DayConfig[]>(() => [
    { date: tomorrowIso(), windows: defaultWindowsForNewDay() },
  ]);
  const [roster, setRoster] = useState<string[]>([]);
  const [rosterInput, setRosterInput] = useState('');
  const [requireCreateSecret, setRequireCreateSecret] = useState(false);
  const [createSecret, setCreateSecret] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAppConfig()
      .then((cfg) => setRequireCreateSecret(cfg.requireCreateSecret))
      .catch(() => {
        // default false if config unavailable
      });
  }, []);

  const timeZones = useMemo(() => getAvailableTimeZones(), []);
  const selectedDates = useMemo(() => days.map((d) => d.date), [days]);

  const allowedSlots = useMemo(
    () => expandDayConfigsToUtcSlots(days, organizerTz, slotMinutes),
    [days, organizerTz, slotMinutes],
  );

  function addRosterNames(raw: string) {
    const parts = raw
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setRoster((prev) => {
      const seen = new Set(prev.map((n) => n.toLowerCase()));
      const next = [...prev];
      for (const p of parts) {
        const clean = p.slice(0, 40);
        if (!seen.has(clean.toLowerCase()) && next.length < 50) {
          seen.add(clean.toLowerCase());
          next.push(clean);
        }
      }
      return next;
    });
    setRosterInput('');
  }

  function removeRosterName(name: string) {
    setRoster((prev) => prev.filter((n) => n !== name));
  }

  function toggleDate(isoDate: string) {
    setDays((prev) => {
      const exists = prev.some((d) => d.date === isoDate);
      if (exists) {
        return prev.filter((d) => d.date !== isoDate);
      }
      const next = [...prev, { date: isoDate, windows: defaultWindowsForNewDay() }];
      next.sort((a, b) => a.date.localeCompare(b.date));
      return next;
    });
  }

  function updateDayWindows(date: string, windows: TimeWindow[]) {
    setDays((prev) => prev.map((d) => (d.date === date ? { ...d, windows } : d)));
  }

  function removeDay(date: string) {
    setDays((prev) => prev.filter((d) => d.date !== date));
  }

  function copyWindowsToAll(templateWindows: TimeWindow[]) {
    setDays((prev) =>
      prev.map((d) => ({
        ...d,
        windows: templateWindows.map((w) => ({
          id: `w-${Math.random().toString(36).slice(2, 8)}`,
          startMin: w.startMin,
          endMin: w.endMin,
        })),
      })),
    );
  }

  function handleSlotMinutesChange(nextStep: SlotMinutes) {
    setSlotMinutes(nextStep);
    setDays((prev) =>
      prev.map((d) => ({
        ...d,
        windows: d.windows.map((w) => {
          const snappedStart = Math.floor(w.startMin / nextStep) * nextStep;
          const snappedEnd = Math.max(
            snappedStart + nextStep,
            Math.min(1440, Math.ceil(w.endMin / nextStep) * nextStep),
          );
          return { ...w, startMin: snappedStart, endMin: snappedEnd };
        }),
      })),
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Capture any pending roster text not yet added with Enter
    let finalRoster = roster;
    if (rosterInput.trim()) {
      const extra = rosterInput
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const seen = new Set(finalRoster.map((n) => n.toLowerCase()));
      finalRoster = [...finalRoster];
      for (const p of extra) {
        if (!seen.has(p.toLowerCase())) {
          seen.add(p.toLowerCase());
          finalRoster.push(p.slice(0, 40));
        }
      }
    }

    if (!title.trim()) {
      setError('Give your meeting a title so teammates know what it is for.');
      return;
    }
    if (allowedSlots.length === 0) {
      setError('Pick at least one date and valid time window.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createPoll(
        {
          title: title.trim(),
          description: description.trim(),
          organizerTz,
          slotMinutes,
          allowedSlots,
          roster: finalRoster,
        },
        requireCreateSecret ? createSecret.trim() : undefined,
      );
      setAdminToken(res.id, res.adminToken);
      upsertSavedPoll({
        id: res.id,
        kind: 'poll',
        title: res.poll.title,
        role: 'owner',
        updatedAt: Math.floor(Date.now() / 1000),
      });
      onCreated(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create poll.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-8 max-w-2xl">
        <h1 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
          Find a time that works for the team
        </h1>
        <p className="mt-2 text-sm text-zinc-600">
          Set the exact days and time windows where a meeting could happen. Share one link — no
          accounts required.
        </p>
      </div>

      {/* Poll details card */}
      <section className="mb-6 rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="poll-title" className="block text-sm font-medium text-zinc-800">
              Meeting title
            </label>
            <input
              id="poll-title"
              type="text"
              required
              maxLength={120}
              placeholder="e.g. Sprint planning, Design review, Project kickoff"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="poll-desc" className="block text-sm font-medium text-zinc-800">
              Notes <span className="font-normal text-zinc-400">(optional)</span>
            </label>
            <input
              id="poll-desc"
              type="text"
              maxLength={500}
              placeholder="Agenda, Discord channel, or link to GitHub issue"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
            />
          </div>

          {/* Preselected Team Roster */}
          <div className="sm:col-span-2">
            <label htmlFor="poll-roster" className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
              <Users className="h-4 w-4 text-zinc-400" />
              Preselect team roster <span className="font-normal text-zinc-400">(optional, recommended)</span>
            </label>
            <p className="mt-0.5 text-xs text-zinc-500">
              Teammates click their name once to claim it and can&apos;t vote for anyone else. You&apos;ll also see who hasn&apos;t responded yet.
            </p>
            <div className="mt-2 flex gap-2">
              <input
                id="poll-roster"
                type="text"
                placeholder="Type names separated by commas (e.g. Alex, Sam, Maya, Leo) and press Enter"
                value={rosterInput}
                onChange={(e) => setRosterInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addRosterNames(rosterInput);
                  }
                }}
                className="flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addRosterNames(rosterInput)}
                className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
            {roster.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {roster.map((name) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-900"
                  >
                    {name}
                    <button
                      type="button"
                      onClick={() => removeRosterName(name)}
                      aria-label={`Remove ${name}`}
                      className="text-blue-500 hover:text-blue-900"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="poll-tz" className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
              <Globe className="h-4 w-4 text-zinc-400" />
              Your timezone
            </label>
            <select
              id="poll-tz"
              value={organizerTz}
              onChange={(e) => setOrganizerTz(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              {timeZones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-800">
              <Clock className="h-4 w-4 text-zinc-400" />
              Time slot step
            </span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 p-1">
              {([15, 30, 60] as SlotMinutes[]).map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => handleSlotMinutesChange(step)}
                  className={[
                    'rounded-lg py-1.5 text-sm font-medium tabular-nums transition-colors',
                    slotMinutes === step
                      ? 'bg-white text-zinc-900 shadow-xs ring-1 ring-zinc-200'
                      : 'text-zinc-500 hover:text-zinc-900',
                  ].join(' ')}
                >
                  {step} min
                </button>
              ))}
            </div>
          </div>

          {requireCreateSecret && (
            <div className="sm:col-span-2">
              <label
                htmlFor="poll-create-secret"
                className="flex items-center gap-1.5 text-sm font-medium text-zinc-800"
              >
                <KeyRound className="h-4 w-4 text-zinc-400" />
                Team creation passcode
              </label>
              <input
                id="poll-create-secret"
                type="password"
                required
                placeholder="Enter the passcode configured for this server"
                value={createSecret}
                onChange={(e) => setCreateSecret(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
              />
            </div>
          )}
        </div>
      </section>

      {/* Date & per-day windows builder */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-zinc-900">
            <Calendar className="h-4 w-4 text-zinc-500" />
            Select possible days
          </div>
          <CalendarPicker selectedDates={selectedDates} onToggleDate={toggleDate} />
        </div>

        <div className="lg:col-span-7">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-sm font-semibold text-zinc-900">
              Allowed time frames per day
            </span>
            <span className="text-xs text-zinc-500 tabular-nums">
              {days.length} {days.length === 1 ? 'day' : 'days'} · {allowedSlots.length}{' '}
              {allowedSlots.length === 1 ? 'slot' : 'slots'}
            </span>
          </div>
          <DayWindowsEditor
            days={days}
            slotMinutes={slotMinutes}
            onUpdateDayWindows={updateDayWindows}
            onRemoveDay={removeDay}
            onCopyWindowsToAll={copyWindowsToAll}
          />
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {/* Footer action bar */}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-200 pt-5">
        <p className="text-xs text-zinc-500">
          You&apos;ll automatically be saved as the poll owner on this browser.
        </p>
        <button
          type="submit"
          disabled={submitting || allowedSlots.length === 0}
          className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-zinc-300"
        >
          {submitting ? 'Creating poll...' : 'Create poll link'}
        </button>
      </div>
    </form>
  );
}
