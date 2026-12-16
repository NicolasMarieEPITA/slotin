import type {
  ConfirmPoll,
  ConfirmPollWithVotes,
  ConfirmVote,
  CreateConfirmPollPayload,
  CreatePollPayload,
  LivePollSummary,
  ParticipantResponse,
  Poll,
  PollWithResponses,
  SaveConfirmVotePayload,
  SaveResponsePayload,
} from '../shared/types';

function authHeaders(opts?: { adminToken?: string | null; editToken?: string | null }): Record<string, string> {
  const headers: Record<string, string> = {};
  if (opts?.adminToken) headers['X-Admin-Token'] = opts.adminToken;
  if (opts?.editToken) headers['X-Edit-Token'] = opts.editToken;
  return headers;
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function getAppConfig(): Promise<{ requireCreateSecret: boolean }> {
  const res = await fetch('/api/config');
  return parseJson(res);
}

export async function createPoll(
  payload: CreatePollPayload,
  createSecret?: string,
): Promise<{ id: string; adminToken: string; poll: Poll }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (createSecret) headers['X-Create-Secret'] = createSecret;
  const res = await fetch('/api/polls', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJson<{ id: string; adminToken: string; poll: Poll }>(res);
}

export async function deletePoll(
  pollId: string,
  adminToken: string,
): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/polls/${encodeURIComponent(pollId)}`, {
    method: 'DELETE',
    headers: authHeaders({ adminToken }),
  });
  return parseJson(res);
}

export async function getPoll(
  id: string,
  tokens?: { adminToken?: string | null; editToken?: string | null },
): Promise<PollWithResponses> {
  const res = await fetch(`/api/polls/${encodeURIComponent(id)}`, {
    headers: authHeaders(tokens),
  });
  return parseJson<PollWithResponses>(res);
}

export async function saveResponse(
  pollId: string,
  payload: SaveResponsePayload,
  tokens?: { adminToken?: string | null; editToken?: string | null },
): Promise<{
  response: ParticipantResponse;
  responses: ParticipantResponse[];
  claimedNames: string[];
  editToken?: string;
}> {
  const res = await fetch(`/api/polls/${encodeURIComponent(pollId)}/responses`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(tokens) },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function deleteResponse(
  pollId: string,
  participantName: string,
  tokens?: { adminToken?: string | null; editToken?: string | null },
): Promise<{ responses: ParticipantResponse[]; claimedNames: string[] }> {
  const res = await fetch(
    `/api/polls/${encodeURIComponent(pollId)}/responses/${encodeURIComponent(participantName)}`,
    { method: 'DELETE', headers: authHeaders(tokens) },
  );
  return parseJson(res);
}

export async function releasePollClaim(
  pollId: string,
  participantName: string,
  adminToken: string,
): Promise<{ responses: ParticipantResponse[]; claimedNames: string[] }> {
  const res = await fetch(`/api/polls/${encodeURIComponent(pollId)}/release-claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify({ participantName }),
  });
  return parseJson(res);
}

export async function fetchPollSummaries(payload: {
  pollIds: string[];
  confirmPollIds: string[];
}): Promise<{ summaries: LivePollSummary[] }> {
  const res = await fetch('/api/polls/summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function addRosterMembers(
  pollId: string,
  names: string[],
  adminToken: string,
): Promise<{ poll: Poll }> {
  const res = await fetch(`/api/polls/${encodeURIComponent(pollId)}/roster`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify({ names }),
  });
  return parseJson(res);
}

export async function removeRosterMember(
  pollId: string,
  name: string,
  adminToken: string,
): Promise<{ poll: Poll }> {
  const res = await fetch(
    `/api/polls/${encodeURIComponent(pollId)}/roster/${encodeURIComponent(name)}`,
    { method: 'DELETE', headers: authHeaders({ adminToken }) },
  );
  return parseJson(res);
}

export async function settlePoll(
  pollId: string,
  payload: {
    windows: Array<{ id?: string; label?: string; startUtc: number; endUtc: number }>;
    lock?: boolean;
  },
  adminToken: string,
): Promise<{ poll: Poll }> {
  const res = await fetch(`/api/polls/${encodeURIComponent(pollId)}/settle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function lockPoll(
  pollId: string,
  isLocked: boolean,
  adminToken: string,
): Promise<{ poll: Poll }> {
  const res = await fetch(`/api/polls/${encodeURIComponent(pollId)}/lock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify({ isLocked }),
  });
  return parseJson(res);
}

export async function createConfirmPoll(
  payload: CreateConfirmPollPayload,
  adminToken?: string | null,
): Promise<{ id: string; adminToken: string; confirmPoll: ConfirmPoll }> {
  const res = await fetch('/api/confirm-polls', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function getConfirmPoll(
  id: string,
  tokens?: { adminToken?: string | null; editToken?: string | null },
): Promise<ConfirmPollWithVotes> {
  const res = await fetch(`/api/confirm-polls/${encodeURIComponent(id)}`, {
    headers: authHeaders(tokens),
  });
  return parseJson<ConfirmPollWithVotes>(res);
}

export async function saveConfirmVote(
  confirmPollId: string,
  payload: SaveConfirmVotePayload,
  tokens?: { adminToken?: string | null; editToken?: string | null },
): Promise<{
  vote: ConfirmVote;
  votes: ConfirmVote[];
  claimedNames: string[];
  editToken?: string;
}> {
  const res = await fetch(`/api/confirm-polls/${encodeURIComponent(confirmPollId)}/votes`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(tokens) },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function releaseConfirmClaim(
  confirmPollId: string,
  participantName: string,
  adminToken: string,
): Promise<{ votes: ConfirmVote[]; claimedNames: string[] }> {
  const res = await fetch(`/api/confirm-polls/${encodeURIComponent(confirmPollId)}/release-claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify({ participantName }),
  });
  return parseJson(res);
}

export async function deleteConfirmVote(
  confirmPollId: string,
  participantName: string,
  tokens?: { adminToken?: string | null; editToken?: string | null },
): Promise<{ votes: ConfirmVote[]; claimedNames: string[] }> {
  const res = await fetch(
    `/api/confirm-polls/${encodeURIComponent(confirmPollId)}/votes/${encodeURIComponent(participantName)}`,
    { method: 'DELETE', headers: authHeaders(tokens) },
  );
  return parseJson(res);
}
