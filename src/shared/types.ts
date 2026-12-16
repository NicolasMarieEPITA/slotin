export type SlotMinutes = 15 | 30 | 60;

export type PollStatus = 'open' | 'settled';

export interface TimeWindow {
  id: string;
  /** Minutes from midnight (0..1440), e.g. 600 = 10:00 */
  startMin: number;
  /** Minutes from midnight (0..1440), must be > startMin */
  endMin: number;
}

export interface DayConfig {
  /** ISO calendar date YYYY-MM-DD in organizer's timezone */
  date: string;
  windows: TimeWindow[];
}

export interface SettledWindow {
  id: string;
  label?: string;
  startUtc: number;
  endUtc: number;
}

export interface Poll {
  id: string;
  title: string;
  description: string;
  organizerTz: string;
  slotMinutes: SlotMinutes;
  /** Sorted unique UTC Unix timestamps in seconds */
  allowedSlots: number[];
  /** Optional preselected roster of expected teammate names */
  roster: string[];
  status: PollStatus;
  isLocked: boolean;
  /** Multiple confirmed meeting windows (e.g. multiple meetings in a week) */
  settledWindows: SettledWindow[];
  activeConfirmPollId: string | null;
  createdAt: number;
}

export interface ParticipantResponse {
  id: string;
  pollId: string;
  participantName: string;
  /** Sorted unique UTC Unix timestamps in seconds (subset of poll.allowedSlots) */
  availableSlots: number[];
  note: string;
  cantAttend: boolean;
  isClaimed: boolean;
  updatedAt: number;
}

export interface PollWithResponses {
  poll: Poll;
  responses: ParticipantResponse[];
  isOwner: boolean;
  myParticipantName: string | null;
  claimedNames: string[];
}

export interface ViewerSlotItem {
  utcSec: number;
  /** Minutes from midnight in viewer's timezone */
  localMinutes: number;
  label: string;
  /** True if there is a gap between the previous allowed slot and this one */
  hasGapBefore: boolean;
}

export interface ViewerDayColumn {
  /** YYYY-MM-DD in viewer's timezone */
  dateKey: string;
  weekdayShort: string;
  dayNumber: string;
  monthShort: string;
  slots: ViewerSlotItem[];
}

export interface BestWindow {
  startUtc: number;
  /** Exclusive end timestamp in UTC seconds */
  endUtc: number;
  present: string[];
  missing: string[];
  allRequiredPresent: boolean;
  slotCount: number;
}

export interface CreatePollPayload {
  title: string;
  description?: string;
  organizerTz: string;
  slotMinutes: SlotMinutes;
  allowedSlots: number[];
  roster?: string[];
}

export interface SaveResponsePayload {
  participantName: string;
  availableSlots: number[];
  note?: string;
  cantAttend?: boolean;
}

/* Confirmation Polls (/c/:id) */

export type ConfirmVoteChoice = 'yes' | 'maybe' | 'no';

export interface ConfirmOption {
  id: string;
  startUtc: number;
  endUtc: number;
}

export interface ConfirmPoll {
  id: string;
  sourcePollId: string | null;
  title: string;
  description: string;
  options: ConfirmOption[];
  roster: string[];
  createdAt: number;
}

export interface ConfirmVote {
  id: string;
  confirmPollId: string;
  participantName: string;
  votes: Record<string, ConfirmVoteChoice>;
  note: string;
  isClaimed: boolean;
  updatedAt: number;
}

export interface ConfirmPollWithVotes {
  confirmPoll: ConfirmPoll;
  votes: ConfirmVote[];
  isOwner: boolean;
  myParticipantName: string | null;
  claimedNames: string[];
}

export interface CreateConfirmPollPayload {
  sourcePollId?: string;
  title: string;
  description?: string;
  options: Array<{ startUtc: number; endUtc: number }>;
  roster?: string[];
}

export interface SaveConfirmVotePayload {
  participantName: string;
  votes: Record<string, ConfirmVoteChoice>;
  note?: string;
}

export interface SavedPollRecord {
  id: string;
  kind: 'poll' | 'confirm';
  title: string;
  role: 'owner' | 'participant' | 'viewer';
  participantName?: string;
  updatedAt: number;
}

export interface LivePollSummary {
  id: string;
  kind: 'poll' | 'confirm';
  title: string;
  status: PollStatus;
  isLocked: boolean;
  responseCount: number;
  rosterCount: number;
  settledCount: number;
  createdAt: number;
}
