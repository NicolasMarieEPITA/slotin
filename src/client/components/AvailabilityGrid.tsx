import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Pin } from 'lucide-react';
import type { BestWindow, ParticipantResponse, ViewerDayColumn } from '../../shared/types';

export type GridInteractionMode = 'availability' | 'pick-final';

interface AvailabilityGridProps {
  columns: ViewerDayColumn[];
  responses: ParticipantResponse[];
  showTeamAvailability: boolean;
  interactionMode: GridInteractionMode;
  /** Currently drafted availability selection of UTC slots for the active user */
  selectedSlots: Set<number>;
  /** Creator-picked final meeting candidate slots on the timeline */
  pickedFinalSlots: Set<number>;
  editingName: string | null;
  highlightedWindow: BestWindow | null;
  focusedParticipant: string | null;
  onSetSelectedSlots: (next: Set<number>) => void;
  onSetPickedFinalSlots: (next: Set<number>) => void;
  onInspectSlot: (utcSec: number | null) => void;
}

interface DragState {
  mode: 'add' | 'remove';
  target: GridInteractionMode;
  anchorCol: number;
  anchorSlotIdx: number;
  anchorLocalMin: number;
  baseSnapshot: Set<number>;
}

function getHeatClass(ratio: number, isFocusedMatch: boolean): string {
  if (isFocusedMatch) return 'slot-focused';
  if (ratio <= 0) return 'heat-0';
  if (ratio < 0.34) return 'heat-1';
  if (ratio < 0.67) return 'heat-2';
  if (ratio < 1) return 'heat-3';
  return 'heat-4';
}

export function AvailabilityGrid({
  columns,
  responses,
  showTeamAvailability,
  interactionMode,
  selectedSlots,
  pickedFinalSlots,
  editingName,
  highlightedWindow,
  focusedParticipant,
  onSetSelectedSlots,
  onSetPickedFinalSlots,
  onInspectSlot,
}: AvailabilityGridProps) {
  const dragRef = useRef<DragState | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    function handlePointerUp() {
      dragRef.current = null;
      setIsDragging(false);
    }
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, []);

  const slotCounts = useMemo(() => {
    const counts = new Map<number, number>();
    if (!showTeamAvailability) return counts;

    const otherResponses = editingName
      ? responses.filter(
          (r) => r.participantName.toLowerCase() !== editingName.toLowerCase(),
        )
      : responses;

    for (const r of otherResponses) {
      for (const s of r.availableSlots) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
    }

    if (interactionMode === 'availability') {
      for (const s of selectedSlots) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
    } else if (editingName) {
      const existing = responses.find(
        (r) => r.participantName.toLowerCase() === editingName.toLowerCase(),
      );
      if (existing) {
        for (const s of existing.availableSlots) {
          counts.set(s, (counts.get(s) ?? 0) + 1);
        }
      }
    }

    return counts;
  }, [responses, showTeamAvailability, editingName, interactionMode, selectedSlots]);

  const totalForHeatmap = useMemo(() => {
    if (!showTeamAvailability) return 0;
    if (interactionMode === 'pick-final') return responses.length;
    const exists =
      editingName &&
      responses.some((r) => r.participantName.toLowerCase() === editingName.toLowerCase());
    return exists ? responses.length : responses.length + (selectedSlots.size > 0 ? 1 : 0);
  }, [responses, showTeamAvailability, interactionMode, editingName, selectedSlots.size]);

  const focusedSet = useMemo(() => {
    if (!showTeamAvailability || !focusedParticipant) return null;
    const match = responses.find(
      (r) => r.participantName.toLowerCase() === focusedParticipant.toLowerCase(),
    );
    return match ? new Set(match.availableSlots) : null;
  }, [showTeamAvailability, focusedParticipant, responses]);

  function applyDragRange(curCol: number, curSlotIdx: number, curLocalMin: number) {
    const drag = dragRef.current;
    if (!drag) return;

    const next = new Set(drag.baseSnapshot);
    const minCol = Math.min(drag.anchorCol, curCol);
    const maxCol = Math.max(drag.anchorCol, curCol);

    if (minCol === maxCol) {
      // Same-day drag: interpolate every slot index between anchor and current (never skips!)
      const col = columns[minCol];
      const minIdx = Math.min(drag.anchorSlotIdx, curSlotIdx);
      const maxIdx = Math.max(drag.anchorSlotIdx, curSlotIdx);
      for (let idx = minIdx; idx <= maxIdx; idx++) {
        const slot = col.slots[idx];
        if (!slot) continue;
        if (drag.mode === 'add') next.add(slot.utcSec);
        else next.delete(slot.utcSec);
      }
    } else {
      // Cross-day drag: interpolate rectangular time-of-day region across all spanned days
      const minMin = Math.min(drag.anchorLocalMin, curLocalMin);
      const maxMin = Math.max(drag.anchorLocalMin, curLocalMin);
      for (let c = minCol; c <= maxCol; c++) {
        for (const slot of columns[c].slots) {
          if (slot.localMinutes >= minMin && slot.localMinutes <= maxMin) {
            if (drag.mode === 'add') next.add(slot.utcSec);
            else next.delete(slot.utcSec);
          }
        }
      }
    }

    if (drag.target === 'pick-final') {
      onSetPickedFinalSlots(next);
    } else {
      onSetSelectedSlots(next);
    }
  }

  function startDrag(colIdx: number, slotIdx: number, utcSec: number, localMinutes: number) {
    const target: GridInteractionMode =
      interactionMode === 'pick-final' && showTeamAvailability ? 'pick-final' : 'availability';
    const currentSet = target === 'pick-final' ? pickedFinalSlots : selectedSlots;
    const mode = currentSet.has(utcSec) ? 'remove' : 'add';

    dragRef.current = {
      mode,
      target,
      anchorCol: colIdx,
      anchorSlotIdx: slotIdx,
      anchorLocalMin: localMinutes,
      baseSnapshot: new Set(currentSet),
    };
    setIsDragging(true);
    applyDragRange(colIdx, slotIdx, localMinutes);
  }

  function enterCell(colIdx: number, slotIdx: number, utcSec: number, localMinutes: number) {
    if (showTeamAvailability) {
      onInspectSlot(utcSec);
    }
    if (dragRef.current) {
      applyDragRange(colIdx, slotIdx, localMinutes);
    }
  }

  return (
    <div
      className="no-select overflow-x-auto pb-2"
      onMouseLeave={() => {
        if (!isDragging) onInspectSlot(null);
      }}
    >
      <div className="inline-flex min-w-full gap-3">
        {columns.map((col, colIdx) => (
          <div
            key={col.dateKey}
            className="min-w-[132px] flex-1 rounded-xl border border-zinc-200 bg-white p-3"
          >
            {/* Day column header */}
            <div className="mb-3 border-b border-zinc-100 pb-2 text-center">
              <div className="text-xs font-medium text-zinc-500">{col.weekdayShort}</div>
              <div className="text-base font-bold text-zinc-900 tabular-nums">
                {col.monthShort} {col.dayNumber}
              </div>
            </div>

            {/* Allowed slots for this day */}
            <div className="space-y-1.5">
              {col.slots.map((slot, slotIdx) => {
                const isSelected = selectedSlots.has(slot.utcSec);
                const isPickedFinal = showTeamAvailability && pickedFinalSlots.has(slot.utcSec);
                const count = slotCounts.get(slot.utcSec) ?? 0;
                const ratio = totalForHeatmap > 0 ? count / totalForHeatmap : 0;
                const isHighlighted =
                  showTeamAvailability &&
                  highlightedWindow !== null &&
                  slot.utcSec >= highlightedWindow.startUtc &&
                  slot.utcSec < highlightedWindow.endUtc;
                const isFocusedMatch = focusedSet !== null && focusedSet.has(slot.utcSec);
                const isDimmedByFocus = focusedSet !== null && !isFocusedMatch;

                const surfaceClass = showTeamAvailability
                  ? getHeatClass(ratio, isFocusedMatch)
                  : isSelected
                    ? 'slot-own-blind'
                    : 'heat-0';

                return (
                  <div key={slot.utcSec}>
                    {slot.hasGapBefore && (
                      <div className="my-2 flex items-center gap-2 text-[10px] text-zinc-400">
                        <div className="h-px flex-1 bg-zinc-200" />
                        <span>gap</span>
                        <div className="h-px flex-1 bg-zinc-200" />
                      </div>
                    )}

                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        startDrag(colIdx, slotIdx, slot.utcSec, slot.localMinutes);
                      }}
                      onPointerEnter={() =>
                        enterCell(colIdx, slotIdx, slot.utcSec, slot.localMinutes)
                      }
                      onFocus={() => {
                        if (showTeamAvailability) onInspectSlot(slot.utcSec);
                      }}
                      className={[
                        'group relative flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-medium tabular-nums transition-colors',
                        surfaceClass,
                        isSelected && showTeamAvailability && interactionMode === 'availability'
                          ? 'ring-2 ring-zinc-900 ring-offset-1'
                          : '',
                        isPickedFinal ? 'ring-2 ring-amber-500 ring-offset-1' : '',
                        isHighlighted && !isPickedFinal ? 'ring-2 ring-zinc-900/70 ring-offset-1' : '',
                        isDimmedByFocus ? 'opacity-40' : '',
                      ].join(' ')}
                    >
                      <span>{slot.label}</span>

                      <span className="flex items-center gap-1">
                        {showTeamAvailability && totalForHeatmap > 0 && (
                          <span className="text-[11px] opacity-85">
                            {count}/{totalForHeatmap}
                          </span>
                        )}
                        {isPickedFinal ? (
                          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-white">
                            <Pin className="h-2.5 w-2.5" />
                          </span>
                        ) : isSelected && (!showTeamAvailability || interactionMode === 'availability') ? (
                          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-zinc-900 text-white">
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
