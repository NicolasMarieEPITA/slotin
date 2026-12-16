import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CalendarPickerProps {
  selectedDates: string[];
  onToggleDate: (isoDate: string) => void;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function toIsoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function CalendarPicker({ selectedDates, onToggleDate }: CalendarPickerProps) {
  const today = useMemo(() => new Date(), []);
  const todayIso = toIsoDate(today.getFullYear(), today.getMonth(), today.getDate());

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);

  const monthLabel = useMemo(() => {
    return new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
    }).format(new Date(viewYear, viewMonth, 1));
  }, [viewYear, viewMonth]);

  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    // Monday = 0 ... Sunday = 6
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    const grid: Array<{ iso: string; day: number } | null> = [];
    for (let i = 0; i < startOffset; i++) {
      grid.push(null);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      grid.push({ iso: toIsoDate(viewYear, viewMonth, d), day: d });
    }
    return grid;
  }, [viewYear, viewMonth]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold text-zinc-900">{monthLabel}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="Previous month"
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={nextMonth}
            aria-label="Next month"
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mb-1.5 grid grid-cols-7 text-center">
        {WEEKDAYS.map((wd) => (
          <div key={wd} className="py-1 text-xs font-medium text-zinc-400">
            {wd}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((cell, idx) => {
          if (!cell) {
            return <div key={`empty-${idx}`} className="h-9" />;
          }
          const isSelected = selectedSet.has(cell.iso);
          const isToday = cell.iso === todayIso;
          const isPast = cell.iso < todayIso;

          return (
            <button
              key={cell.iso}
              type="button"
              onClick={() => onToggleDate(cell.iso)}
              className={[
                'relative flex h-9 items-center justify-center rounded-lg text-sm font-medium tabular-nums transition-colors',
                isSelected
                  ? 'bg-blue-600 text-white shadow-xs hover:bg-blue-700'
                  : isPast
                    ? 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700'
                    : 'text-zinc-800 hover:bg-zinc-100',
                isToday && !isSelected ? 'ring-1 ring-inset ring-blue-300' : '',
              ].join(' ')}
            >
              {cell.day}
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-xs text-zinc-500">
        Click any dates where the meeting could happen.
      </p>
    </div>
  );
}
