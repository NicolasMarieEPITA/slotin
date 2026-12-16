import { Copy, Plus, Trash2 } from 'lucide-react';
import { formatMinutesLabel } from '../../shared/schedule';
import type { DayConfig, SlotMinutes, TimeWindow } from '../../shared/types';

interface DayWindowsEditorProps {
  days: DayConfig[];
  slotMinutes: SlotMinutes;
  onUpdateDayWindows: (date: string, windows: TimeWindow[]) => void;
  onRemoveDay: (date: string) => void;
  onCopyWindowsToAll: (windows: TimeWindow[]) => void;
}

function formatDayHeading(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(y, m - 1, d));
}

function buildTimeOptions(slotMinutes: SlotMinutes, includeEndOfDay: boolean): number[] {
  const opts: number[] = [];
  const max = includeEndOfDay ? 1440 : 1440 - slotMinutes;
  for (let m = 0; m <= max; m += slotMinutes) {
    opts.push(m);
  }
  return opts;
}

function makeWindowId(): string {
  return `w-${Math.random().toString(36).slice(2, 8)}`;
}

export function DayWindowsEditor({
  days,
  slotMinutes,
  onUpdateDayWindows,
  onRemoveDay,
  onCopyWindowsToAll,
}: DayWindowsEditorProps) {
  const startOptions = buildTimeOptions(slotMinutes, false);
  const endOptions = buildTimeOptions(slotMinutes, true);

  if (days.length === 0) {
    return (
      <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-white/70 p-6 text-center">
        <p className="text-sm font-medium text-zinc-700">No dates selected yet</p>
        <p className="mt-1 max-w-xs text-xs text-zinc-500">
          Pick one or more dates on the calendar to set custom possible time frames for each day.
        </p>
      </div>
    );
  }

  function addWindow(day: DayConfig) {
    const last = day.windows[day.windows.length - 1];
    const nextStart = last ? Math.min(last.endMin + 60, 1440 - slotMinutes * 2) : 540;
    const nextEnd = Math.min(nextStart + 120, 1440);
    onUpdateDayWindows(day.date, [
      ...day.windows,
      { id: makeWindowId(), startMin: nextStart, endMin: Math.max(nextEnd, nextStart + slotMinutes) },
    ]);
  }

  function updateWindow(day: DayConfig, winId: string, patch: Partial<TimeWindow>) {
    const next = day.windows.map((w) => {
      if (w.id !== winId) return w;
      const merged = { ...w, ...patch };
      if (merged.endMin <= merged.startMin) {
        merged.endMin = Math.min(1440, merged.startMin + slotMinutes);
      }
      return merged;
    });
    onUpdateDayWindows(day.date, next);
  }

  function removeWindow(day: DayConfig, winId: string) {
    const remaining = day.windows.filter((w) => w.id !== winId);
    if (remaining.length === 0) {
      onRemoveDay(day.date);
    } else {
      onUpdateDayWindows(day.date, remaining);
    }
  }

  function applyPreset(day: DayConfig, startMin: number, endMin: number) {
    onUpdateDayWindows(day.date, [{ id: makeWindowId(), startMin, endMin }]);
  }

  return (
    <div className="space-y-3">
      {days.map((day) => (
        <div
          key={day.date}
          className="rounded-xl border border-zinc-200 bg-white p-4 transition-colors"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-zinc-900">
                {formatDayHeading(day.date)}
              </span>
              <span className="text-xs text-zinc-400 tabular-nums">{day.date}</span>
            </div>

            <div className="flex items-center gap-1.5">
              {days.length > 1 && (
                <button
                  type="button"
                  onClick={() => onCopyWindowsToAll(day.windows)}
                  title="Apply these time frames to every selected day"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Apply to all
                </button>
              )}
              <button
                type="button"
                onClick={() => onRemoveDay(day.date)}
                aria-label={`Remove ${day.date}`}
                className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {day.windows.map((win) => (
              <div key={win.id} className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Start time"
                  value={win.startMin}
                  onChange={(e) => updateWindow(day, win.id, { startMin: Number(e.target.value) })}
                  className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-sm font-medium text-zinc-900 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                >
                  {startOptions.map((m) => (
                    <option key={m} value={m}>
                      {formatMinutesLabel(m)}
                    </option>
                  ))}
                </select>

                <span className="text-xs text-zinc-400">to</span>

                <select
                  aria-label="End time"
                  value={win.endMin}
                  onChange={(e) => updateWindow(day, win.id, { endMin: Number(e.target.value) })}
                  className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-sm font-medium text-zinc-900 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                >
                  {endOptions
                    .filter((m) => m > win.startMin)
                    .map((m) => (
                      <option key={m} value={m}>
                        {m === 1440 ? '24:00' : formatMinutesLabel(m)}
                      </option>
                    ))}
                </select>

                {day.windows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeWindow(day, win.id)}
                    aria-label="Remove window"
                    className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2.5">
            <button
              type="button"
              onClick={() => addWindow(day)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add another window
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => applyPreset(day, 540, 720)}
                className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
              >
                09–12
              </button>
              <button
                type="button"
                onClick={() => applyPreset(day, 840, 1080)}
                className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
              >
                14–18
              </button>
              <button
                type="button"
                onClick={() => applyPreset(day, 1080, 1260)}
                className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
              >
                18–21
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
