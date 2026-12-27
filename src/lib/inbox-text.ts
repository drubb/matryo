import type { InboxItem } from './types.js';

/** Says what has happened, without the title of the entry. */
export function describeInboxItem(item: InboxItem): string {
  switch (item.kind) {
    case 'assigned':
      return `${item.person} assigned you`;
    case 'commented':
      return item.count > 1
        ? `${item.count} new comments, the last one by ${item.person}`
        : `${item.person} commented`;
    case 'shared':
      return `${item.person} shared this ${item.entry.type} with you`;
    case 'access':
      return `${item.person} changed your access, you can ${item.canEdit ? 'edit' : 'view'} this ${item.entry.type} now`;
  }
}
