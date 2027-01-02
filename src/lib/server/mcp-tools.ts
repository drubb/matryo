import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { entryHref } from '#lib/hrefs.js';
import { personName } from '#lib/people.js';
import type { BoardTreeNode, EntrySummary, EntryType, Label, LinkPreview } from '#lib/types.js';
import { isPublic, requireColumn, toApiId, toDbId, type Actor } from './access.js';
import { locationOf } from './board-path.js';
import {
  createEntry,
  getBoardDetail,
  getBoardTree,
  getEntry,
  isContainerType,
  updateEntry,
} from './boards.js';
import { listAttachments } from './attachments.js';
import { addComment, listComments } from './comments.js';
import { DomainError } from './errors.js';
import { listLabels } from './labels.js';
import { fetchLinkPreview } from './link-preview.js';
import { listWork } from './my-work.js';
import { queuePreviewImageCache } from './preview-images.js';
import { commentSchema, dueDateSchema, httpUrlSchema, searchSchema } from './schemas.js';
import { searchEntries } from './search.js';

export interface ToolContext {
  db: DatabaseSync;
  actor: Actor;
  /** Address of this instance, for links to entries. */
  origin: string;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  isReadOnly: boolean;
  /** Whether calling it again with the same input changes nothing more. */
  isIdempotent: boolean;
  inputSchema: object;
  /** Checks the input and returns what the assistant gets to read. */
  run: (context: ToolContext, input: unknown) => Promise<unknown>;
}

const SNIPPET_LENGTH = 160;

function defineTool<T extends z.ZodType>(
  tool: Pick<McpTool, 'name' | 'title' | 'description'> & {
    writes?: boolean;
    isIdempotent?: boolean;
    input: T;
    run: (context: ToolContext, input: z.output<T>) => unknown;
  },
): McpTool {
  const { name, title, description, writes = false, input, run } = tool;
  return {
    name,
    title,
    description,
    isReadOnly: !writes,
    isIdempotent: tool.isIdempotent ?? !writes,
    inputSchema: z.toJSONSchema(input, { io: 'input' }),
    run: async (context, raw) => {
      const parsed = input.safeParse(raw);
      if (!parsed.success) {
        const problems = parsed.error.issues.map(
          (issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`,
        );
        throw new DomainError(400, `Invalid arguments. ${problems.join('; ')}`);
      }
      return run(context, parsed.data);
    },
  };
}

const id = z.string().min(1);
const boardIdSchema = id.describe('ID of a board or collection. "root" is the Home of the user.');
const entryIdSchema = id.describe('ID of an entry');
const dateSchema = dueDateSchema.describe('Calendar date as YYYY-MM-DD');
const labelNames = z
  .array(z.string().trim().min(1))
  .max(50)
  .describe('Names of labels that exist already');

const link = (context: ToolContext, entry: { id: string; type: EntryType; boardId: string }) =>
  context.origin + entryHref(entry);

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SNIPPET_LENGTH ? `${flat.slice(0, SNIPPET_LENGTH)}…` : flat;
}

/** Labels that entries on a board can have. On shared boards, those are labels of the owner. */
function labelsOf({ db, actor }: ToolContext, boardId: string): Label[] {
  return getBoardDetail(db, actor, boardId, { compact: true }).labels ?? listLabels(db, actor);
}

function labelIdsByName(context: ToolContext, boardId: string, names: string[]): string[] {
  const labels = labelsOf(context, boardId);
  return names.map((name) => {
    const label = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (label) return label.id;
    const known = labels.map((l) => l.name).join(', ') || 'none';
    throw new DomainError(400, `There is no label "${name}". Labels on this board: ${known}`);
  });
}

/** Tells assistants that everyone with a link can read a board and what they add to it. */
const publicNote = ({ db, actor }: ToolContext, apiId: string) =>
  isPublic(db, toDbId(actor, apiId)) ? { public: true } : {};

function flattenTree(context: ToolContext, nodes: BoardTreeNode[], path: string[] = []): unknown[] {
  return nodes.flatMap((node) => [
    {
      id: node.id,
      type: node.type,
      title: node.title,
      ...(path.length > 0 ? { inside: path.join(' › ') } : {}),
      access: node.access,
      ...publicNote(context, node.id),
      ...(node.owner ? { owner: personName(node.owner) } : {}),
      columns: node.columns.map(({ id: columnId, title }) => ({ id: columnId, title })),
    },
    // Boards are listed within their columns, and those of collections as children
    ...flattenTree(
      context,
      [...node.columns.flatMap((column) => column.boards), ...node.children],
      [...path, node.title],
    ),
  ]);
}

/** The board an entry is on, or the entry itself if it is a board. */
function placeOf({ db, actor }: ToolContext, entry: EntrySummary) {
  if (isContainerType(entry.type) || !entry.columnId) return { boardId: entry.id, column: null };
  const boardId = toApiId(actor, requireColumn(db, actor, entry.columnId, 'viewer'));
  const { title } = db.prepare('SELECT title FROM columns WHERE id = ?').get(entry.columnId) as {
    title: string;
  };
  return { boardId, column: title };
}

/** Everything about one entry, including the revision that `update_entry` asks for. */
function describeEntry(context: ToolContext, entry: EntrySummary) {
  const { db, actor } = context;
  const { boardId, column } = placeOf(context, entry);
  const labels = entry.labelIds.length > 0 ? labelsForEntry(db, toDbId(actor, entry.id)) : [];
  const hasComments = !isContainerType(entry.type);
  return {
    id: entry.id,
    type: entry.type,
    title: entry.title,
    ...publicNote(context, entry.id),
    description: entry.description,
    ...(entry.url ? { url: entry.url } : {}),
    boardId,
    columnId: entry.columnId,
    location: locationOf(db, actor, toDbId(actor, boardId), column),
    dueDate: entry.dueDate,
    done: entry.isDone,
    labels,
    assignees: entry.assignees.map(personName),
    archived: entry.archivedAt !== null,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    revision: entry.revision,
    link: link(context, { id: entry.id, type: entry.type, boardId }),
    ...(hasComments
      ? {
          comments: listComments(db, actor, entry.id).map((c) => ({
            author: c.author,
            createdAt: c.createdAt,
            text: c.body,
          })),
          // Only what they are called. The files themselves can be downloaded in the browser.
          files: listAttachments(db, actor, entry.id).map((a) => ({ name: a.name, bytes: a.size })),
        }
      : {}),
  };
}

function labelsForEntry(db: DatabaseSync, entryId: string): string[] {
  const rows = db
    .prepare(
      `SELECT l.name FROM entry_labels el JOIN labels l ON l.id = el.label_id
       WHERE el.entry_id = ? ORDER BY l.name COLLATE NOCASE`,
    )
    .all(entryId) as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

async function previewOf(url: string): Promise<LinkPreview | null> {
  try {
    return await fetchLinkPreview(url);
  } catch {
    return null; // A link is still useful without a preview
  }
}

export const MCP_TOOLS: McpTool[] = [
  defineTool({
    name: 'list_boards',
    title: 'List boards',
    description:
      'Lists all boards and collections the user can see, with their columns. Boards can be placed inside columns of other boards.',
    input: z.strictObject({}),
    run: (context) => ({
      boards: flattenTree(context, getBoardTree(context.db, context.actor)),
    }),
  }),
  defineTool({
    name: 'get_board',
    title: 'Open a board',
    description:
      'Shows the columns of a board and the entries in them, in order. Texts are shortened, use get_entry for the full text. Archived entries are left out. Some columns mark every entry that is moved there as done.',
    input: z.strictObject({ boardId: boardIdSchema }),
    run: (context, { boardId }) => {
      const { db, actor } = context;
      const detail = getBoardDetail(db, actor, boardId, { compact: true });
      const labels = new Map(
        (detail.labels ?? listLabels(db, actor)).map((label) => [label.id, label.name]),
      );
      const { board } = detail;
      return {
        id: board.id,
        type: board.type,
        title: board.title,
        description: board.description,
        location: detail.breadcrumbs.map((item) => item.title).join(' › '),
        access: detail.access,
        ...(detail.isPublic ? { public: true } : {}),
        link: link(context, { ...board, boardId: board.id }),
        labels: [...labels.values()],
        archivedEntries: detail.archivedCount,
        columns: detail.columns.map((column) => ({
          id: column.id,
          title: column.title,
          ...(column.marksDone ? { marksEntriesAsDone: true } : {}),
          entries: column.entries.map((entry) => {
            const text = shorten(entry.summary?.plainSnippet ?? entry.description);
            return {
              id: entry.id,
              type: entry.type,
              title: entry.title,
              ...(text ? { text } : {}),
              ...(entry.url ? { url: entry.url } : {}),
              ...(entry.summary?.tasksTotal
                ? { tasks: `${entry.summary.tasksDone} of ${entry.summary.tasksTotal} done` }
                : {}),
              ...(entry.dueDate ? { dueDate: entry.dueDate } : {}),
              ...(entry.isDone ? { done: true } : {}),
              ...(entry.labelIds.length > 0
                ? { labels: entry.labelIds.flatMap((labelId) => labels.get(labelId) ?? []) }
                : {}),
              ...(entry.assignees.length > 0 ? { assignees: entry.assignees.map(personName) } : {}),
              ...(entry.commentCount > 0 ? { comments: entry.commentCount } : {}),
              ...(entry.attachmentCount > 0 ? { files: entry.attachmentCount } : {}),
              ...(detail.voting.enabled && entry.voteCount > 0 ? { votes: entry.voteCount } : {}),
            };
          }),
        })),
      };
    },
  }),
  defineTool({
    name: 'get_entry',
    title: 'Read an entry',
    description:
      'Returns a card, link, board, or collection with its full text in Markdown, its comments, and the revision that update_entry needs.',
    input: z.strictObject({ entryId: entryIdSchema }),
    run: (context, { entryId }) =>
      describeEntry(context, getEntry(context.db, context.actor, entryId)),
  }),
  defineTool({
    name: 'search',
    title: 'Search',
    description:
      'Finds entries on all boards by words in their title, text, address, and comments, and by filters. All words and filters have to match. Filters also work without a query.',
    input: z.strictObject({
      query: z.string().default('').describe('Words, or the beginnings of words'),
      type: searchSchema.shape.type,
      labels: labelNames.optional().describe('Entries with at least one of these labels'),
      dueFrom: dateSchema.optional(),
      dueTo: dateSchema.optional(),
      withoutDueDate: z.boolean().default(false),
      done: z.boolean().optional().describe('Only entries that are done, or only open ones'),
      limit: z.number().int().min(1).max(100).default(30),
    }),
    run: (context, { query, withoutDueDate, limit, ...filters }) => ({
      results: searchEntries(
        context.db,
        context.actor,
        query,
        { ...filters, ...(withoutDueDate ? { due: 'none' } : {}) },
        limit,
      ).map((hit) => ({
        id: hit.id,
        type: hit.type,
        title: hit.title,
        ...(hit.snippet ? { [hit.isComment ? 'comment' : 'text']: hit.snippet } : {}),
        ...(hit.url ? { url: hit.url } : {}),
        ...(hit.dueDate ? { dueDate: hit.dueDate } : {}),
        ...(hit.isDone ? { done: true } : {}),
        ...(hit.archived ? { archived: true } : {}),
        location: hit.location,
        link: link(context, hit),
      })),
    }),
  }),
  defineTool({
    name: 'list_my_work',
    title: 'List due and assigned entries',
    description:
      'Lists entries with a due date from all boards, soonest first, and entries that are assigned to the user. Entries that are done are left out.',
    input: z.strictObject({
      onlyAssigned: z.boolean().default(false).describe('Only what is assigned to the user'),
    }),
    run: (context, { onlyAssigned }) => ({
      entries: listWork(context.db, context.actor)
        .filter((item) => !onlyAssigned || item.isAssigned)
        // Without a date last, instead of first as in the database
        .toSorted((a, b) => Number(a.dueDate === null) - Number(b.dueDate === null))
        .map((item) => ({
          id: item.id,
          type: item.type,
          title: item.title,
          dueDate: item.dueDate,
          ...(item.location ? { location: item.location } : {}),
          labels: item.labels.map((label) => label.name),
          assignees: item.assignees.map(personName),
          isAssignedToUser: item.isAssigned,
          link: link(context, item),
        })),
    }),
  }),
  defineTool({
    name: 'create_entry',
    title: 'Create an entry',
    description:
      'Adds a card, link, board, or collection at the end of a column. For links, a missing text and the preview image are taken from the page.',
    writes: true,
    input: z
      .strictObject({
        columnId: id.describe('ID of a column, from list_boards or get_board'),
        type: z.enum(['card', 'link', 'board', 'collection']),
        title: z.string().trim().min(1).max(200),
        description: z.string().max(50000).default('').describe('Text in Markdown'),
        url: httpUrlSchema.optional().describe('Address, for links only'),
        dueDate: dateSchema.optional(),
        labels: labelNames.optional(),
      })
      .refine((input) => (input.type === 'link') === (input.url !== undefined), {
        message: 'Links need a URL, and nothing else can have one',
        path: ['url'],
      }),
    run: async (context, { columnId, dueDate, labels = [], ...input }) => {
      const { db, actor } = context;
      // Everything is checked first, so a mistake does not leave half an entry behind
      const boardId = toApiId(actor, requireColumn(db, actor, columnId, 'editor'));
      const labelIds = labels.length > 0 ? labelIdsByName(context, boardId, labels) : [];
      const preview = input.url ? await previewOf(input.url) : null;
      let entry = createEntry(db, actor, columnId, {
        ...input,
        description: input.description || preview?.description || '',
        previewImage: preview?.previewImage,
        siteName: preview?.siteName,
        embedUrl: preview?.embedUrl,
      });
      if (dueDate || labelIds.length > 0) {
        entry = updateEntry(db, actor, entry.id, { dueDate, labelIds });
      }
      if (entry.previewImage) queuePreviewImageCache(db, [entry.id]);
      return describeEntry(context, entry);
    },
  }),
  defineTool({
    name: 'update_entry',
    title: 'Change or move an entry',
    description:
      'Changes fields of an entry, marks it as done, archives it, or moves it to another column. Read it with get_entry first. Fields that are left out stay as they are.',
    writes: true,
    isIdempotent: false,
    input: z.strictObject({
      entryId: entryIdSchema,
      revision: z
        .number()
        .int()
        .min(1)
        .describe('From get_entry. The change is refused if the entry was changed since then.'),
      title: z.string().trim().min(1).max(200).optional(),
      description: z
        .string()
        .max(50000)
        .optional()
        .describe('Replaces the whole text, in Markdown'),
      dueDate: dateSchema.nullable().optional().describe('YYYY-MM-DD, or null to remove it'),
      labels: labelNames.optional().describe('Replaces all labels. Names of existing labels.'),
      columnId: id.optional().describe('Moves the entry to this column'),
      position: z.number().int().min(0).optional().describe('0 is the first entry of the column'),
      done: z.boolean().optional().describe('Whether the entry is done'),
      archived: z.boolean().optional(),
    }),
    run: (context, { entryId, revision, labels, done, ...changes }) => {
      const { db, actor } = context;
      const labelIds =
        labels &&
        labelIdsByName(context, placeOf(context, getEntry(db, actor, entryId)).boardId, labels);
      try {
        return describeEntry(
          context,
          updateEntry(db, actor, entryId, {
            ...changes,
            isDone: done,
            labelIds,
            expectedRevision: revision,
          }),
        );
      } catch (err) {
        if (!(err instanceof DomainError) || err.status !== 428) throw err;
        throw new DomainError(428, `${err.message} The user has to do this in Matryo.`);
      }
    },
  }),
  defineTool({
    name: 'add_comment',
    title: 'Add a comment',
    description:
      'Writes a comment on a card or link in the name of the user. Everyone who can see the board can read it.',
    writes: true,
    input: z.strictObject({
      entryId: entryIdSchema,
      text: commentSchema.shape.body.describe('Text in Markdown'),
    }),
    run: ({ db, actor }, { entryId, text }) => {
      const comment = addComment(db, actor, entryId, text);
      return { author: comment.author, createdAt: comment.createdAt, text: comment.body };
    },
  }),
];
