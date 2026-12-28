import { m } from '#lib/paraglide/messages.js';
import type { BoardVoting, EntrySummary } from './types.js';

/** The highest number of votes that a board can give to each person. */
export const MAX_VOTES = 100;

/** What one person can do with votes on the board on screen. */
export interface VotingState {
  /** Whether an entry can get several votes from the same person. */
  stackable: boolean;
  /** Votes for each person on this board, or null without a limit. */
  limit: number | null;
  /** Below zero if the limit was lowered, or if entries with votes have been added. */
  left: number | null;
}

/** `entries` are the ones directly on the board, without archived ones. */
export function toVotingState(
  { enabled, limit, stackable }: BoardVoting,
  entries: Array<Pick<EntrySummary, 'myVotes'>>,
): VotingState | undefined {
  if (!enabled) return undefined;
  const used = entries.reduce((sum, e) => sum + e.myVotes, 0);
  return { stackable, limit, left: limit === null ? null : limit - used };
}

export const canAddVotes = ({ left }: VotingState, votes = 1): boolean =>
  left === null || left >= votes;

export function describeVotesLeft({ limit, left }: VotingState): string {
  if (limit === null || left === null) return '';
  return left < 0
    ? m.used_of_limit_votes_used({ used: limit - left, limit })
    : m.left_of_limit_votes_left({ left, limit });
}
