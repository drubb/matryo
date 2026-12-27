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

export const canAddVotes = ({ left }: VotingState, votes = 1): boolean =>
  left === null || left >= votes;

export function describeVotesLeft({ limit, left }: VotingState): string {
  if (limit === null || left === null) return '';
  const total = `${limit} ${limit === 1 ? 'vote' : 'votes'}`;
  return left < 0 ? `${limit - left} of ${total} used` : `${left} of ${total} left`;
}

export const NO_VOTES_LEFT = 'You have no votes left on this board. Take one back first.';
