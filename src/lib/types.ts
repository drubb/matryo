import { m } from '#lib/paraglide/messages.js';
import { z } from 'zod';
import { LABEL_COLORS, type LabelColor } from './label-colors.js';
import { MAX_VOTES } from './voting.js';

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
  archived: boolean;
}

/** Control and invisible characters would allow names that look like another user's. */
const withoutHiddenCharacters = (val: string) => !/\p{C}/u.test(val);

const newUsernameSchema = z
  .string()
  .trim()
  .min(2, { error: () => m.username_is_too_short() })
  .max(64)
  .refine(withoutHiddenCharacters, {
    error: () => m.username_contains_characters_that_are_not_allowed(),
  });

const displayNameSchema = z
  .string()
  .trim()
  .max(80, { error: () => m.display_name_must_be_at_most_80() })
  .refine(withoutHiddenCharacters, {
    error: () => m.display_name_contains_characters_that_are_not(),
  });

const newPasswordSchema = z
  .string()
  .min(8, { error: () => m.password_must_be_at_least_8_characters() })
  .max(256);

const linkTokenSchema = z.string().min(1).max(128);

export const acceptInviteSchema = z.object({
  token: linkTokenSchema,
  username: newUsernameSchema,
  displayName: displayNameSchema.default(''),
  password: newPasswordSchema,
});

export const resetPasswordSchema = z.object({
  token: linkTokenSchema,
  password: newPasswordSchema,
});

export const createInviteSchema = z.object({
  role: z.enum(USER_ROLES).default('user'),
  note: z.string().trim().max(80).default(''),
});

export const updateUserSchema = z
  .object({ role: z.enum(USER_ROLES).optional(), disabled: z.boolean().optional() })
  .refine((val) => val.role !== undefined || val.disabled !== undefined, {
    error: () => m.nothing_to_update(),
  });

export const setMemberSchema = z.object({ role: z.enum(MEMBER_ROLES) });

/** The moment something stops working. The browser knows when the chosen day ends. */
const expiresAtSchema = z.iso
  .datetime({ error: () => m.enter_a_valid_expiry_date() })
  .refine((val) => new Date(val).getTime() > Date.now(), {
    error: () => m.the_expiry_date_has_already_passed(),
  })
  .nullable()
  .default(null);

export const setPublicLinkSchema = z.object({
  expiresAt: expiresAtSchema,
  allowVotes: z.boolean().default(false),
});

export const setupSchema = z.object({
  username: newUsernameSchema,
  password: newPasswordSchema,
  setupCode: z
    .string()
    .trim()
    .min(1, { error: () => m.setup_code_is_required() })
    .max(64),
});

export const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1, { error: () => m.username_is_required() })
    .max(64),
  password: z
    .string()
    .min(1, { error: () => m.password_is_required() })
    .max(256),
});

export const updateAccountSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, { error: () => m.current_password_is_required() })
      .max(256),
    username: newUsernameSchema.optional(),
    displayName: displayNameSchema.optional(),
    newPassword: z
      .string()
      .min(8, { error: () => m.new_password_is_too_short() })
      .max(256)
      .optional(),
    revokeApiTokens: z.boolean().optional(),
  })
  .refine(
    (val) =>
      val.username !== undefined || val.displayName !== undefined || val.newPassword !== undefined,
    { error: () => m.enter_a_new_username_display_name_or() },
  );

export const createApiTokenSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: () => m.name_is_required() })
    .max(60),
  scope: z.enum(API_TOKEN_SCOPES),
  expiresAt: expiresAtSchema,
});

export const createColumnSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, { error: () => m.title_is_required() })
    .max(120),
});

export const updateColumnSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, { error: () => m.title_is_required() })
      .max(120)
      .optional(),
    position: z.number().int().min(0).optional(),
    isFavorite: z.boolean().optional(),
  })
  .refine(
    (val) => val.title !== undefined || val.position !== undefined || val.isFavorite !== undefined,
    { error: () => m.nothing_to_update() },
  );

export const createTemplateSchema = z.object({
  boardId: z.string().min(1, { error: () => m.board_id_is_required() }),
  name: z
    .string()
    .trim()
    .min(1, { error: () => m.template_name_is_required() })
    .max(120),
  description: z.string().max(1000).default(''),
  /** Whether the entries of the board become part of the template, and not only its columns. */
  includeEntries: z.boolean().default(false),
  isShared: z.boolean().default(false),
});

export const updateTemplateSchema = z.object({ isShared: z.boolean() });

export const httpUrlSchema = z
  .string()
  .trim()
  .url({ error: () => m.enter_a_valid_url_starting_with_http() })
  .refine(
    (val) => {
      try {
        const u = new URL(val);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { error: () => m.only_http_and_https_urls_are_supported() },
  );

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const updateSettingsSchema = z.object({
  language: z.enum(['auto', 'en', 'de']).optional(),
  fontSize: z.enum(['small', 'medium', 'large']).optional(),
  cardLayout: z.enum(['minimal', 'standard', 'detailed']).optional(),
  singleKeyShortcuts: z.boolean().optional(),
  inboxAssigned: z.boolean().optional(),
  inboxCommented: z.boolean().optional(),
  inboxShared: z.boolean().optional(),
  reminders: z.boolean().optional(),
  reminderDays: z.number().int().min(0).max(14).optional(),
  reminderHour: z.number().int().min(0).max(23).optional(),
  timeZone: z
    .string()
    .max(64)
    .refine(isTimeZone, { error: () => m.unknown_time_zone() })
    .nullish(),
});

const base64UrlSchema = z
  .string()
  .max(200)
  .regex(/^[\w-]+$/);

export const addPushDeviceSchema = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: base64UrlSchema, auth: base64UrlSchema }),
  /** Leaves out the message that confirms it. */
  isSilent: z.boolean().optional(),
});

const inboxIdSchema = z.number().int().positive();

export const markAsReadSchema = z.union([
  z.object({ ids: z.array(inboxIdSchema).min(1).max(100) }),
  z.object({ upTo: inboxIdSchema }),
]);

export const previewLinkSchema = z.object({
  url: httpUrlSchema,
});

export const convertContainerSchema = z.object({
  targetType: z.enum(['board', 'collection']),
  templateId: z.string().min(1).nullable().optional(),
});

const ALLOWED_EMBED_HOSTS = new Set([
  'www.youtube-nocookie.com',
  'youtube-nocookie.com',
  'www.youtube.com',
  'youtube.com',
  'player.vimeo.com',
]);

export function isAllowedEmbedUrl(val: string): boolean {
  try {
    const u = new URL(val);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_EMBED_HOSTS.has(host)) return false;
    if (host === 'player.vimeo.com') return /^\/video\/\d+/.test(u.pathname);
    return /^\/embed\/[A-Za-z0-9_-]{6,20}$/.test(u.pathname);
  } catch {
    return false;
  }
}

const embedUrlSchema = httpUrlSchema.refine(isAllowedEmbedUrl, {
  error: () => m.only_youtube_and_vimeo_embed_urls_are(),
});

const LOCAL_UPLOAD_RE = /^\/api\/uploads\/[0-9a-f-]{36}\.(?:png|jpg|webp|gif|avif)$/i;

/** Preview images are remote URLs until the server has cached them under /api/uploads. */
export const previewImageSchema = z.union([z.string().regex(LOCAL_UPLOAD_RE), httpUrlSchema], {
  error: () => m.enter_a_valid_image_url(),
});

export function isValidDueDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const d = new Date(`${val}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(val);
}

export const dueDateSchema = z
  .string()
  .refine(isValidDueDate, { error: () => m.enter_a_valid_due_date() });

export const searchSchema = z.object({
  q: z.string().default(''),
  type: z.enum(['card', 'board', 'link', 'collection']).optional(),
  labels: z.array(z.string().trim().min(1)).max(50).optional(),
  due: z.literal('none').optional(),
  dueFrom: dueDateSchema.optional(),
  dueTo: dueDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const labelNameSchema = z
  .string()
  .trim()
  .min(1, { error: () => m.label_name_is_required() })
  .max(40);

export const createLabelSchema = z.object({
  name: labelNameSchema,
  color: z.enum(LABEL_COLORS),
});

export const updateLabelSchema = z
  .object({ name: labelNameSchema.optional(), color: z.enum(LABEL_COLORS).optional() })
  .refine((val) => val.name !== undefined || val.color !== undefined, {
    error: () => m.nothing_to_update(),
  });

export const votingSchema = z
  .object({
    enabled: z.boolean(),
    limit: z.number().int().min(1).max(MAX_VOTES).nullable(),
    stackable: z.boolean(),
  })
  .refine((v) => !v.stackable || v.limit !== null, {
    error: () => m.several_votes_for_one_entry_need_a(),
  });

export const setVotesSchema = z.object({ count: z.number().int().min(0).max(MAX_VOTES) });

export const createEntrySchema = z.object({
  type: z.enum(['card', 'board', 'link', 'collection']),
  title: z
    .string()
    .trim()
    .min(1, { error: () => m.title_is_required() })
    .max(200),
  description: z.string().max(50000).default(''),
  templateId: z.string().min(1).nullable().optional(),
  url: httpUrlSchema.nullable().optional(),
  previewImage: previewImageSchema.nullable().optional(),
  siteName: z.string().trim().max(120).nullable().optional(),
  embedUrl: embedUrlSchema.nullable().optional(),
});

export const updateEntrySchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, { error: () => m.title_is_required() })
      .max(200)
      .optional(),
    description: z.string().max(50000).optional(),
    columnId: z.string().min(1).optional(),
    position: z.number().int().min(0).optional(),
    targetBoardId: z.string().min(1).optional(),
    isFavorite: z.boolean().optional(),
    url: httpUrlSchema.nullable().optional(),
    previewImage: previewImageSchema.nullable().optional(),
    siteName: z.string().trim().max(120).nullable().optional(),
    embedUrl: embedUrlSchema.nullable().optional(),
    dueDate: dueDateSchema.nullable().optional(),
    labelIds: z.array(z.string().min(1)).max(50).optional(),
    assigneeIds: z.array(z.number().int().positive()).max(50).optional(),
    archived: z.boolean().optional(),
    /** Reject the update with 409 if the entry has changed since this revision was read. */
    expectedRevision: z.number().int().min(1).optional(),
    /** Confirms a move to a board of another user, who then owns the entry. */
    transferOwnership: z.boolean().optional(),
  })
  .refine(
    (val) =>
      Object.entries(val).some(
        ([k, v]) => k !== 'expectedRevision' && k !== 'transferOwnership' && v !== undefined,
      ),
    { error: () => m.nothing_to_update() },
  );

const importEntrySchema = z.object({
  type: z.enum(['card', 'link', 'collection']),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).default(''),
  url: httpUrlSchema.optional(),
  dueDate: dueDateSchema.nullable().optional(),
  archived: z.boolean().optional(),
  labels: z
    .array(z.object({ name: labelNameSchema, color: z.enum(LABEL_COLORS) }))
    .max(50)
    .optional(),
  comments: z
    .array(
      z.object({
        body: z.string().trim().min(1).max(5000),
        /** Null for comments by the person who imports them. */
        author: z.string().trim().min(1).max(80).nullable(),
        createdAt: z.iso.datetime().nullable(),
      }),
    )
    .optional(),
  /** What is in a collection. */
  get entries() {
    return z.array(importEntrySchema).optional();
  },
});

/** Content from another app, which is added as one new board or collection. */
export const importSchema = z.object({
  board: z.object({
    type: z.enum(['board', 'collection']),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(50000).default(''),
    /** Of a board. */
    columns: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(120),
          entries: z.array(importEntrySchema),
        }),
      )
      .max(500)
      .optional(),
    /** Of a collection. */
    entries: z.array(importEntrySchema).optional(),
  }),
  /** Leaves out links whose address is saved already on a board the user can see. */
  skipExistingLinks: z.boolean().default(false),
});

export const MAX_BULK_ENTRIES = 500;

const bulkIdsSchema = z.array(z.string().min(1)).min(1).max(MAX_BULK_ENTRIES);

/** One action for several entries. They are handled in the order of the list. */
export const bulkSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('move'),
      ids: bulkIdsSchema,
      /** Entries go to the end of this column, or of this collection or the board's first column. */
      columnId: z.string().min(1).optional(),
      targetBoardId: z.string().min(1).optional(),
      transferOwnership: z.boolean().optional(),
    })
    .refine((val) => (val.columnId === undefined) !== (val.targetBoardId === undefined), {
      error: () => m.choose_either_a_column_or_a_board(),
    }),
  z.object({
    action: z.literal('label'),
    ids: bulkIdsSchema,
    add: z.array(z.string().min(1)).max(50).default([]),
    remove: z.array(z.string().min(1)).max(50).default([]),
  }),
  z.object({
    action: z.literal('due'),
    ids: bulkIdsSchema,
    dueDate: dueDateSchema.nullable(),
  }),
  z.object({ action: z.literal('archive'), ids: bulkIdsSchema }),
  z.object({ action: z.literal('unarchive'), ids: bulkIdsSchema }),
  z.object({ action: z.literal('delete'), ids: bulkIdsSchema }),
]);

export const bulkRestoreSchema = z.object({ ids: bulkIdsSchema });

export const commentSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, { error: () => m.write_something_first() })
    .max(5000, { error: () => m.comments_can_have_up_to_5000_characters() }),
});

export type CreateEntryPayload = z.input<typeof createEntrySchema>;
export type UpdateEntryPayload = z.input<typeof updateEntrySchema>;
export type BulkPayload = z.input<typeof bulkSchema>;
export type ImportPayload = z.input<typeof importSchema>;
export type ImportEntryPayload = z.input<typeof importEntrySchema>;

export interface ImportResult {
  boardId: string;
  entries: number;
  skippedLinks: number;
}
