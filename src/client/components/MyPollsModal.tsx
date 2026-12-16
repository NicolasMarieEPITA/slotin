import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  FolderClock,
  Lock,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { LivePollSummary, SavedPollRecord } from '../../shared/types';
import { fetchPollSummaries } from '../api';
import { getSavedPolls, removeSavedPoll } from '../storage';

interface MyPollsModalProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
}

type ModalFilter = 'all' | 'owner' | 'visited';

function formatRelativeTime(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function MyPollsModal({ open, onClose, onNavigate }: MyPollsModalProps) {
  const [records, setRecords] = useState<SavedPollRecord[]>([]);
  const [liveMap, setLiveMap] = useState<Map<string, LivePollSummary>>(() => new Map());
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<ModalFilter>('all');

  useEffect(() => {
    if (!open) return;
    const saved = getSavedPolls();
    setRecords(saved);

    if (saved.length === 0) {
      setLiveMap(new Map());
      return;
    }

    const pollIds = saved.filter((r) => r.kind === 'poll').map((r) => r.id);
    const confirmPollIds = saved.filter((r) => r.kind === 'confirm').map((r) => r.id);

    setLoading(true);
    fetchPollSummaries({ pollIds, confirmPollIds })
      .then((res) => {
        const map = new Map<string, LivePollSummary>();
        for (const s of res.summaries) {
          map.set(`${s.kind}:${s.id}`, s);
        }
        setLiveMap(map);

        // Prune local entries that no longer exist on the server
        const alive = saved.filter((r) => map.has(`${r.kind}:${r.id}`));
        for (const dead of saved) {
          if (!map.has(`${dead.kind}:${dead.id}`)) {
            removeSavedPoll(dead.id, dead.kind);
          }
        }
        setRecords(alive);
      })
      .catch(() => {
        // Keep local list visible if offline
      })
      .finally(() => setLoading(false));
  }, [open]);

  const filtered = useMemo(() => {
    return records.filter((r) => {
      if (filter === 'all') return true;
      if (filter === 'owner') return r.role === 'owner';
      return r.role !== 'owner';
    });
  }, [records, filter]);

  if (!open) return null;

  function handleRemove(id: string, kind: 'poll' | 'confirm') {
    removeSavedPoll(id, kind);
    setRecords((prev) => prev.filter((r) => !(r.id === id && r.kind === kind)));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700">
              <FolderClock className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-zinc-900">My polls</h2>
              <p className="text-xs text-zinc-500">
                Live status of polls you created, voted in, or opened on this browser.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filter bar */}
        <div className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-6 py-2.5">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['all', `All (${records.length})`],
                ['owner', `Created by me (${records.filter((r) => r.role === 'owner').length})`],
                ['visited', `Voted / Visited (${records.filter((r) => r.role !== 'owner').length})`],
              ] as Array<[ModalFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={[
                  'rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors',
                  filter === key
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900',
                ].join(' ')}
              >
                {label}
              </button>
            ))}
          </div>

          {loading && <span className="text-[11px] text-zinc-400">Syncing live status...</span>}
        </div>

        {/* Poll cards */}
        <div className="flex-1 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-200 py-12 text-center">
              <p className="text-sm font-medium text-zinc-700">No polls here yet</p>
              <p className="mt-1 text-xs text-zinc-500">
                Any poll you create or open will appear here automatically with live response
                counts.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filtered.map((item) => {
                const live = liveMap.get(`${item.kind}:${item.id}`);
                const title = live?.title ?? item.title;
                const path = item.kind === 'poll' ? `/p/${item.id}` : `/c/${item.id}`;

                return (
                  <div
                    key={`${item.kind}-${item.id}`}
                    className="group flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-white p-4 transition-all hover:border-blue-300 hover:bg-blue-50/20"
                  >
                    <button
                      type="button"
                      onClick={() => onNavigate(path)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-bold text-zinc-900 group-hover:text-blue-700">
                          {title}
                        </span>

                        {item.role === 'owner' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                            <ShieldCheck className="h-3 w-3 text-blue-400" />
                            Owner
                          </span>
                        ) : item.participantName ? (
                          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                            {item.participantName}
                          </span>
                        ) : (
                          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600">
                            Visited
                          </span>
                        )}

                        {live && live.settledCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                            <CalendarCheck2 className="h-3 w-3" />
                            {live.settledCount} confirmed
                          </span>
                        )}

                        {live?.isLocked && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            <Lock className="h-2.5 w-2.5" />
                            Locked
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="h-3.5 w-3.5 text-zinc-400" />
                          {live
                            ? `${live.responseCount}${live.rosterCount > 0 ? `/${live.rosterCount}` : ''} responded`
                            : 'Open to sync'}
                        </span>
                        <span>·</span>
                        <span>{item.kind === 'confirm' ? 'Confirmation poll' : 'Availability poll'}</span>
                        <span>·</span>
                        <span>Opened {formatRelativeTime(item.updatedAt)}</span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onNavigate(path)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:border-blue-300 hover:bg-blue-600 hover:text-white"
                      >
                        Open
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemove(item.id, item.kind)}
                        title="Remove from My polls"
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
