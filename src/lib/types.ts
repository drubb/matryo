import type { z } from 'zod';
import { LABEL_COLORS, type LabelColor } from './label-colors.js';
import type {
  bulkSchema,
  createEntrySchema,
  importEntrySchema,
  importSchema,
  updateEntrySchema,
} from './server/schemas.js';

export { LABEL_COLORS, type LabelColor };

export type EntryType = 'card' | 'board' | 'link' | 'collection';

export interface AuthStatus {
  needsSetup: boolean;
  authenticated: boolean;
  username: string | null;
}

export const USER_ROLES = ['admin', 'user'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** The signed-in user as shown in the app. */
export interface CurrentUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
}

/** What signed-in users can see of other accounts. */
export interface Person {
  id: number;
  username: string;
  displayName: string;
}

export const MEMBER_ROLES = ['viewer', 'editor'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type BoardAccess = MemberRole | 'owner';

export interface BoardMember {
  person: Person;
  role: MemberRole;
  /** True if the access was given on a board around this one. */
  inherited: boolean;
  /** Title of that board, unless the reader has no access to it. */
  via: string | null;
}

export interface BoardMembers {
  owner: Person;
  members: BoardMember[];
}

/** An account in the user management for admins. */
export interface UserAccount extends CurrentUser {
  id: number;
  disabled: boolean;
  /** Always stays an active admin, and can reset the instance. */
  isFirstAdmin: boolean;
  /** Number of this user's boards that other people can open. */
  sharedBoards: number;
  sharedTemplates: number;
  createdAt: string;
}

export interface AccountInvite {
  id: string;
  role: UserRole;
  note: string;
  /** UTC time as YYYY-MM-DD HH:MM:SS. */
  expiresAt: string;
}

export interface EntrySummary {
  id: string;
  columnId: string | null;
  type: EntryType;
  title: string;
  description: string;
  position: number;
  isFavorite?: boolean;
  url?: string | null;
  previewImage?: string | null;
  siteName?: string | null;
  embedUrl?: string | null;
  /** Calendar date as YYYY-MM-DD. */
  dueDate: string | null;
  isDone: boolean;
  archivedAt: string | null;
  labelIds: string[];
  /** People who take care of this entry. */
  assignees: Person[];
  commentCount: number;
  attachmentCount: number;
  /** Votes from all people. Only shown where voting is turned on. */
  voteCount: number;
  /** Votes from the user. */
  myVotes: number;
  /** Increases with every content change; used to detect conflicting edits. */
  revision: number;
  createdAt: string;
  updatedAt: string;
  cardCount?: number;
  boardCount?: number;
  /** Set on boards and collections that are shared directly, not through a board around them. */
  isShared?: boolean;
  /** Set on board pages, where `description` is shortened. Load the entry before editing it. */
  summary?: MarkdownSummary | null;
  /** Set on links on public boards, whose visitors cannot ask for the icon of any site. */
  siteIconUrl?: string;
}

/** Numbers on a card that change without a change of the entry itself. */
export type EntryCounts = Partial<
  Pick<EntrySummary, 'commentCount' | 'attachmentCount' | 'voteCount' | 'myVotes'>
>;

export interface MarkdownSummary {
  plainSnippet: string;
  hasMermaid: boolean;
  hasCode: boolean;
  imageCount: number;
  firstImageUrl: string | null;
  tasksTotal: number;
  tasksDone: number;
}

export interface Label {
  id: string;
  name: string;
  color: LabelColor;
  usageCount: number;
}

/** What is needed to show a label. */
export type EntryLabel = Pick<Label, 'id' | 'name' | 'color'>;

/** A file attached to a card or link. */
export interface Attachment {
  id: string;
  name: string;
  /** In bytes. */
  size: number;
  createdAt: string;
}

export interface EntryComment {
  id: string;
  /** Name to show, also for accounts that no longer exist. */
  author: string;
  body: string;
  /** UTC time as YYYY-MM-DD HH:MM:SS. */
  createdAt: string;
  isEdited: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export type ActivityKind =
  | 'created'
  | 'edited'
  | 'assigned'
  | 'commented'
  | 'attached'
  | 'detached'
  | 'moved'
  | 'moved_in'
  | 'moved_out'
  | 'completed'
  | 'reopened'
  | 'archived'
  | 'unarchived'
  | 'deleted'
  | 'restored'
  | 'converted'
  | 'renamed';

export interface ActivityDetail {
  /** What was edited, such as `title` or `due date`. */
  fields?: string[];
  /** Names of people who were assigned. */
  people?: string[];
  /** Title of the column something was created in or moved to. */
  column?: string;
  /** Earlier title of a renamed column. */
  from?: string;
}

/** The text of an entry from before a change. */
export interface EntryVersion {
  id: number;
  title: string;
  description: string;
  url: string | null;
  /** When and by whom this text was replaced. */
  replacedAt: string;
  replacedBy: string;
  /** Name of the API token that was used for that. */
  tokenName: string | null;
}

export interface ActivityItem {
  id: number;
  person: string;
  kind: ActivityKind;
  type: EntryType | 'column';
  /** Title at that time. */
  title: string;
  detail: ActivityDetail;
  boardId: string;
  /** Title of the board, if it is one inside the board that was asked for. */
  board: string | null;
  /** Set as long as the entry is still on that board. */
  entryId: string | null;
  createdAt: string;
}

export const API_TOKEN_SCOPES = ['extension', 'read', 'write', 'calendar'] as const;
/** What a token can be used for. `src/lib/server/api-scopes.ts` lists the endpoints. */
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export interface ApiToken {
  id: string;
  name: string;
  scope: ApiTokenScope;
  /** This and the other times are in UTC, as YYYY-MM-DD HH:MM:SS. */
  createdAt: string;
  /** Null if the token works until it is revoked. */
  expiresAt: string | null;
  isExpired: boolean;
  /** Only updated once an hour. Null if the token was never used. */
  lastUsedAt: string | null;
}

/** Tells an open page what to reload. */
export interface LiveEvent {
  boards: string[];
  /** Whether the sidebar shows the change. */
  sidebar: boolean;
  /** The user may no longer see the board that is open. */
  lostAccess: boolean;
  /** Entries whose comments or attached files have changed. */
  details: string[];
  /** Whether the inbox of the user has changed. */
  inbox: boolean;
}

export type InboxKind = 'assigned' | 'commented' | 'shared' | 'access' | 'due';

/** A browser that shows push messages. */
export interface PushDevice {
  id: string;
  name: string;
  createdAt: string;
  /** Whether it is the browser that asks. */
  isCurrent: boolean;
}

export interface InboxItem {
  id: number;
  kind: InboxKind;
  /** Who did it, or who was the last one if it happened several times. */
  person: string;
  count: number;
  /** Only set for reminders. */
  dueDate: string | null;
  entry: { id: string; type: EntryType; title: string; boardId: string };
  location: string | null;
  canEdit: boolean;
  isArchived: boolean;
  isRead: boolean;
  createdAt: string;
}

export interface TrashItem {
  id: string;
  type: EntryType | 'column';
  title: string;
  location: string;
  /** Number of nested entries that were deleted along with it. */
  itemCount: number;
  deletedAt: string;
  /** Name of the person who deleted it, unless it was the owner. */
  deletedBy: string | null;
}

export interface ArchivedEntry {
  id: string;
  type: EntryType;
  title: string;
  archivedAt: string;
}

export interface DuplicateLinkMatch {
  id: string;
  title: string;
  url: string;
  boardId: string;
  location: string;
}

export type FontSizePreference = 'small' | 'medium' | 'large';
export type CardLayoutPreference = 'minimal' | 'standard' | 'detailed';

/** `auto` follows the browser. */
export type LanguagePreference = 'auto' | 'en' | 'de';

export interface AppSettings {
  language: LanguagePreference;
  fontSize: FontSizePreference;
  cardLayout: CardLayoutPreference;
  /** Whether shortcuts that are a single key are turned on. */
  singleKeyShortcuts: boolean;
  /** What appears in the inbox. */
  inboxAssigned: boolean;
  inboxCommented: boolean;
  inboxShared: boolean;
  reminders: boolean;
  /** How many days before the due date a reminder comes. */
  reminderDays: number;
  /** Hour of the day, from 0 to 23. */
  reminderHour: number;
  /** Null until the browser has told it. */
  timeZone: string | null;
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  previewImage: string | null;
  siteName: string | null;
  embedUrl: string | null;
}

export interface ColumnWithEntries {
  id: string;
  boardId: string;
  title: string;
  position: number;
  /** Whether entries become done when they are moved here or added. */
  marksDone: boolean;
  isFavorite?: boolean;
  createdAt: string;
  updatedAt: string;
  entries: EntrySummary[];
}

export interface BreadcrumbItem {
  id: string;
  title: string;
  kind: 'board' | 'column' | 'collection';
  boardId?: string;
}

/** Rules for votes on the cards and links directly on a board. */
export interface BoardVoting {
  enabled: boolean;
  /** Votes for each person, or null without a limit. */
  limit: number | null;
  /** Whether an entry can get several votes from the same person. */
  stackable: boolean;
}

/** Somebody who voted for an entry. */
export interface Voter extends Person {
  count: number;
}

/** Who voted for an entry. Visitors with a public link have no names, so they are only counted. */
export interface EntryVoters {
  voters: Voter[];
  visitors: { people: number; votes: number };
}

export interface BoardDetail {
  board: EntrySummary & { type: 'board' | 'collection' };
  breadcrumbs: BreadcrumbItem[];
  columns: ColumnWithEntries[];
  archivedCount: number;
  access: BoardAccess;
  /** Whether the user can move, archive, and delete the board itself. */
  canManage: boolean;
  /** Null on the user's own boards. */
  owner: Person | null;
  /** Whether anyone besides the owner can open the board. */
  isShared: boolean;
  /** Whether a public link shows the board, which can be one to a board around it. */
  isPublic: boolean;
  voting: BoardVoting;
  /** Labels of the owner that are used on boards the user can see. Null on their own boards. */
  labels: Label[] | null;
}

/** A link that shows a board to everyone who has it. */
export interface PublicLink {
  path: string;
  /** UTC time as YYYY-MM-DD HH:MM:SS, or null if the link works until it is revoked. */
  expiresAt: string | null;
  isExpired: boolean;
  /** Whether visitors can vote on boards where voting is turned on. */
  allowVotes: boolean;
}

export interface PublicLinkState {
  link: PublicLink | null;
  /** Title of a board around this one whose link shows this board as well. */
  via: string | null;
}

/** A board or collection with a public link that works, for the sidebar of its owner. */
export interface PublicBoardItem {
  id: string;
  type: 'board' | 'collection';
  title: string;
  location: string;
  path: string;
  expiresAt: string | null;
}

/** What visitors with a public link see of a board. Entries never have people or comments. */
export interface PublicBoardDetail {
  board: EntrySummary & { type: 'board' | 'collection' };
  /** Starts at the board of the link. */
  breadcrumbs: BreadcrumbItem[];
  columns: ColumnWithEntries[];
  /** Only those in use on this board. */
  labels: EntryLabel[];
  /** Null unless visitors can vote on this board. Entries have no votes then. */
  voting: BoardVoting | null;
}

export interface PublicEntryDetail {
  entry: EntrySummary;
  attachments: Attachment[];
}

export interface FavoriteItem {
  kind: 'board' | 'column' | 'card' | 'collection' | 'link';
  id: string;
  title: string;
  boardId: string;
  url?: string | null;
  location: string;
}

/** An entry on the page that collects due and assigned entries from all boards. */
export interface WorkItem {
  id: string;
  type: EntryType;
  title: string;
  /** The board that contains the entry, or the entry itself if it is a board or collection. */
  boardId: string;
  /** Null if the user cannot see the board around the entry, or if there is none. */
  location: string | null;
  dueDate: string | null;
  isDone: boolean;
  labels: Array<Pick<Label, 'id' | 'name' | 'color'>>;
  assignees: Person[];
  commentCount: number;
  attachmentCount: number;
  /** Whether other people can see the entry. */
  isShared: boolean;
  /** Whether it is assigned to the user. */
  isAssigned: boolean;
}

export interface BoardTreeColumn {
  id: string;
  boardId: string;
  title: string;
  position: number;
  marksDone: boolean;
  boards: BoardTreeNode[];
}

export interface BoardTreeNode {
  id: string;
  type: 'board' | 'collection';
  parentBoardId: string | null;
  parentColumnId: string | null;
  title: string;
  position: number;
  access: BoardAccess;
  /** Whether the user can move, archive, and delete the board itself. */
  canManage: boolean;
  /** Null on the user's own boards. */
  owner: Person | null;
  isShared: boolean;
  columns: BoardTreeColumn[];
  children: BoardTreeNode[];
}

export interface BoardTemplate {
  id: string;
  name: string;
  description: string;
  columns: string[];
  /** Number of entries that the template contains, including those on boards inside it. */
  entryCount: number;
  /** Whether all users can use the template. */
  isShared: boolean;
  /** Null on the user's own templates. */
  owner: Person | null;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateColumn {
  title: string;
  marksDone: boolean;
  /** Number of entries in the column, including those on boards inside it. */
  entryCount: number;
}

/** A template as its editor needs it. */
export interface BoardTemplateDetail extends Omit<BoardTemplate, 'columns'> {
  columns: TemplateColumn[];
}

export interface CascadeStats {
  cards: number;
  boards: number;
}

/** Narrows a search down. Entries have to match all filters, but only one of the labels. */
export interface SearchFilters {
  type?: EntryType;
  /** Names of labels. */
  labels?: string[];
  /** Calendar dates as YYYY-MM-DD, both included. */
  dueFrom?: string;
  dueTo?: string;
  /** Only entries without a due date. */
  due?: 'none';
  /** Only entries that are done, or only those that are not. */
  done?: boolean;
}

export interface SearchResult {
  id: string;
  type: EntryType;
  title: string;
  snippet: string;
  /** Whether the snippet is from a comment. */
  isComment: boolean;
  boardId: string;
  url?: string | null;
  location: string;
  dueDate: string | null;
  isDone: boolean;
  archived: boolean;
}

export type CreateEntryPayload = z.input<typeof createEntrySchema>;
export type UpdateEntryPayload = z.input<typeof updateEntrySchema>;
export type BulkPayload = z.input<typeof bulkSchema>;
export type ImportPayload = z.input<typeof importSchema>;
export type ImportEntryPayload = z.input<typeof importEntrySchema>;

export interface ImportResult {
  boardId: string;
  entries: number;
  skippedLinks: number;
  /** IDs of the new entries that had a `ref`. */
  refs: Record<string, string>;
}

export interface TrelloBoardSummary {
  id: string;
  name: string;
}

export interface TrelloBoardAnswer {
  /** In the format of the JSON export of Trello, but without cards and comments. */
  board: Record<string, unknown>;
  /** What Matryo can store. With 0 bytes, attaching files is turned off. */
  maxFileBytes: number;
  maxFiles: number;
}

export interface TrelloPage {
  items: Array<Record<string, unknown>>;
  /** Where the next page starts, or null after the last one. */
  next: string | null;
}

export type BackupKind =
  'scheduled' | 'manual' | 'before-reset' | 'before-restore' | 'before-import' | 'before-update';

export interface BackupInfo {
  /** Of the folder or file, which also identifies it. */
  name: string;
  kind: BackupKind;
  /** UTC, as in the database. Null if the name has an unusual time. */
  createdAt: string | null;
  size: number | null;
  /**
   * Only `complete` ones can be restored. The others are still being saved, were interrupted, have
   * no files, come from a newer version of Matryo, or have no readable database.
   */
  state: 'complete' | 'saving' | 'partial' | 'database-only' | 'newer' | 'damaged';
}

export interface BackupTask {
  id: string;
  kind: 'create' | 'restore';
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  /** The new backup, or the one from before a restore. */
  backup: string | null;
  /** False if a few files could not be restored or removed. */
  isComplete: boolean;
  error: string | null;
}

export interface BackupOverview {
  /** Newest first. */
  backups: BackupInfo[];
  /** False if a folder could not be read. */
  isComplete: boolean;
  /** Where new backups go. */
  folder: string;
  schedule: { hours: number; keep: number } | null;
  /** What is running, or else what was the last one since the start of the server. */
  task: BackupTask | null;
}
