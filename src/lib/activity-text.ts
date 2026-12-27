import type { ActivityItem } from './types.js';

const TYPE_NAMES: Record<ActivityItem['type'], string> = {
  card: 'card',
  link: 'link',
  board: 'board',
  collection: 'collection',
  column: 'column',
};

function joinWords(words: string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** Describes an activity as the text before and after the title of what it is about. */
export function describeActivity(item: ActivityItem): { before: string; after: string } {
  const { detail } = item;
  const type = TYPE_NAMES[item.type];
  const column = detail.column ? `“${detail.column}”` : '';
  switch (item.kind) {
    case 'created':
      return { before: `added the ${type}`, after: column && `to ${column}` };
    case 'edited':
      return { before: `changed the ${joinWords(detail.fields ?? ['content'])} of`, after: '' };
    case 'assigned':
      return { before: 'assigned', after: `to ${joinWords(detail.people ?? [])}` };
    case 'commented':
      return { before: 'commented on', after: '' };
    case 'attached':
      return { before: 'added a file to', after: '' };
    case 'detached':
      return { before: 'removed a file from', after: '' };
    case 'moved':
      return { before: 'moved', after: `to ${column}` };
    case 'moved_in':
      return { before: 'moved', after: column ? `to this board, into ${column}` : 'in here' };
    case 'moved_out':
      return { before: 'moved', after: 'away' };
    case 'archived':
      return { before: 'archived', after: '' };
    case 'unarchived':
      return { before: 'restored', after: 'from the archive' };
    case 'deleted':
      return { before: `deleted the ${type}`, after: '' };
    case 'restored':
      return { before: `restored the ${type}`, after: 'from the trash' };
    case 'converted':
      return { before: 'converted', after: `to a ${type}` };
    case 'renamed':
      return { before: `renamed the ${type} “${detail.from ?? ''}” to`, after: '' };
  }
}
