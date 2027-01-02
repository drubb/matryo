import { m } from '#lib/paraglide/messages.js';
import { z } from 'zod';
import { API_TOKEN_SCOPES, LABEL_COLORS, MEMBER_ROLES, USER_ROLES } from '#lib/types.js';
import { MAX_VOTES } from '#lib/voting.js';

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

export const resetInstanceSchema = z.object({
  currentPassword: z
    .string()
    .min(1, { error: () => m.current_password_is_required() })
    .max(256),
  saveBackup: z.boolean().default(true),
  deleteUsers: z.boolean().default(false),
  deleteTokens: z.boolean().default(false),
  deleteBackups: z.boolean().default(false),
});

export const restoreBackupSchema = resetInstanceSchema.pick({
  currentPassword: true,
  saveBackup: true,
});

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
    marksDone: z.boolean().optional(),
    /** Together with `marksDone`: whether entries that are in the column already become done too. */
    completeEntries: z.boolean().optional(),
  })
  .refine(
    ({ completeEntries, ...val }) =>
      Object.values(val).some((v) => v !== undefined) && (!completeEntries || val.marksDone),
    { error: () => m.nothing_to_update() },
  );

const MAX_TEMPLATE_COLUMNS = 500;

const templateNameSchema = z
  .string()
  .trim()
  .min(1, { error: () => m.template_name_is_required() })
  .max(120);
const templateColumnSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, { error: () => m.title_is_required() })
    .max(120),
  marksDone: z.boolean().default(false),
});

export const createTemplateSchema = z
  .object({
    /** The board to save, unless there are `columns`. */
    boardId: z.string().min(1).optional(),
    columns: z.array(templateColumnSchema).max(MAX_TEMPLATE_COLUMNS).optional(),
    name: templateNameSchema,
    description: z.string().max(1000).default(''),
    /** Whether the entries of the board become part of the template, and not only its columns. */
    includeEntries: z.boolean().default(false),
    isShared: z.boolean().default(false),
  })
  .refine((val) => (val.boardId === undefined) !== (val.columns === undefined), {
    error: () => m.board_id_is_required(),
  });

export const updateTemplateSchema = z
  .object({
    name: templateNameSchema,
    description: z.string().max(1000),
    isShared: z.boolean(),
    columns: z.object({
      /** The columns that the changes are based on. Others mean that someone was faster. */
      before: z.array(
        z.object({
          title: z.string(),
          marksDone: z.boolean(),
          entryCount: z.number().int().min(0),
        }),
      ),
      after: z
        .array(
          templateColumnSchema.extend({
            /** Position in `before`, which decides about the entries. New columns have none. */
            from: z.number().int().min(0).nullable(),
          }),
        )
        .max(MAX_TEMPLATE_COLUMNS),
    }),
  })
  .partial()
  .refine((val) => Object.values(val).some((v) => v !== undefined), {
    error: () => m.nothing_to_update(),
  });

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
  done: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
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
    /** Decides in place of the column if the entry is moved at the same time. */
    isDone: z.boolean().optional(),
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

export const importEntrySchema = z.object({
  /** Any name for the entry. The answer says which entry it became. */
  ref: z.string().min(1).max(100).optional(),
  type: z.enum(['card', 'link', 'collection']),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).default(''),
  url: httpUrlSchema.optional(),
  dueDate: dueDateSchema.nullable().optional(),
  isDone: z.boolean().optional(),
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

/** Only characters that are safe in a header. */
const trelloTokenSchema = z
  .string()
  .trim()
  .regex(/^[\w-]{20,200}$/, { error: () => m.trello_does_not_accept_this_token() });
/** These become part of an address at Trello, so nothing else may get through. */
const trelloIdSchema = z.string().regex(/^[0-9a-f]{24}$/);

/** The secret next to it at Trello is longer, so it cannot be saved by mistake. */
export const trelloKeySchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{32}$/i, { error: () => m.an_api_key_of_trello_has_32_characters() })
    .nullable(),
});
export const trelloBoardsSchema = z.object({ token: trelloTokenSchema });
export const trelloBoardSchema = z.object({ token: trelloTokenSchema, boardId: trelloIdSchema });
export const trelloPageSchema = trelloBoardSchema.extend({
  kind: z.enum(['cards', 'comments']),
  before: trelloIdSchema.nullable(),
});
export const trelloFileSchema = z.object({
  token: trelloTokenSchema,
  entryId: z.string().min(1),
  cardId: trelloIdSchema,
  attachmentId: trelloIdSchema,
  name: z.string().max(1000),
  /** Finds the link in the text of the entry. The server never opens it. */
  url: z.string().min(1).max(10_000),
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
  z.object({ action: z.literal('done'), ids: bulkIdsSchema, isDone: z.boolean() }),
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
