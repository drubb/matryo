import { m } from '#lib/paraglide/messages.js';
import type { ActivityItem } from './types.js';

/** The server stores these words. */
const FIELDS: Record<string, () => string> = {
  content: m.field_content,
  title: m.field_title,
  description: m.field_description,
  'due date': m.field_due_date,
  link: m.field_link,
  labels: m.field_labels,
  people: m.field_people,
  voting: m.field_voting,
  votes: m.field_votes,
};

function joinWords(words: string[]): string {
  if (words.length < 2) return words.join('');
  return m.list_and_last({ list: words.slice(0, -1).join(', '), last: words.at(-1)! });
}

/** Stands for the title, whose place in the sentence depends on the language. */
const TITLE = '\u0000';

function sentence({ kind, type, detail }: ActivityItem): string {
  const title = TITLE;
  const { column = '' } = detail;
  switch (kind) {
    case 'created':
      return column
        ? m.activity_created_in({ type, title, column })
        : m.activity_created({ type, title });
    case 'edited': {
      const fields = (detail.fields ?? ['content']).map((field) => FIELDS[field]?.() ?? field);
      return m.activity_edited({ title, fields: joinWords(fields) });
    }
    case 'assigned':
      return m.activity_assigned({ title, people: joinWords(detail.people ?? []) });
    case 'moved':
      return m.activity_moved({ title, column });
    case 'moved_in':
      return column
        ? m.activity_moved_in_column({ title, column })
        : m.activity_moved_in({ title });
    case 'renamed':
      return m.activity_renamed({ type, title, from: detail.from ?? '' });
    case 'commented':
      return m.activity_commented({ title });
    case 'attached':
      return m.activity_attached({ title });
    case 'detached':
      return m.activity_detached({ title });
    case 'moved_out':
      return m.activity_moved_out({ title });
    case 'completed':
      return m.activity_completed({ type, title });
    case 'reopened':
      return m.activity_reopened({ title });
    case 'archived':
      return m.activity_archived({ title });
    case 'unarchived':
      return m.activity_unarchived({ title });
    case 'deleted':
      return m.activity_deleted({ type, title });
    case 'restored':
      return m.activity_restored({ type, title });
    case 'converted':
      return m.activity_converted({ type, title });
  }
}

/** Describes an activity as the text before and after the title of what it is about. */
export function describeActivity(item: ActivityItem): { before: string; after: string } {
  const [before, after] = sentence(item).split(TITLE);
  return { before: before.trim(), after: after.trim() };
}
