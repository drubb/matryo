import { m } from '#lib/paraglide/messages.js';
import { formatDueDate } from './due-date.js';
import type { InboxItem } from './types.js';

/** Says what has happened, without the title of the entry. */
export function describeInboxItem(item: InboxItem): string {
  switch (item.kind) {
    case 'due':
      return m.due_on_date({ date: formatDueDate(item.dueDate!) });
    case 'assigned':
      return m.person_assigned_you({ person: item.person });
    case 'commented':
      return item.count > 1
        ? m.count_new_comments_the_last_one_by({ count: item.count, person: item.person })
        : m.person_commented({ person: item.person });
    case 'shared':
      return m.person_shared_this_type_with_you({ person: item.person, type: item.entry.type });
    case 'access':
      return (item.canEdit ? m.person_changed_your_access_edit : m.person_changed_your_access_view)(
        { person: item.person, type: item.entry.type },
      );
  }
}
