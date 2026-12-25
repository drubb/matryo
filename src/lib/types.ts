import { z } from 'zod';

export type EntryType = 'card' | 'board' | 'link' | 'collection';

export interface AuthStatus {
  needsSetup: boolean;
  authenticated: boolean;
  username: string | null;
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
  createdAt: string;
  updatedAt: string;
  cardCount?: number;
  boardCount?: number;
}

export type FontSizePreference = 'small' | 'medium' | 'large';
export type CardLayoutPreference = 'minimal' | 'standard' | 'detailed';

export interface AppSettings {
  fontSize: FontSizePreference;
  cardLayout: CardLayoutPreference;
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

export interface BoardDetail {
  board: {
    id: string;
    columnId: string | null;
    type: 'board' | 'collection';
    title: string;
    description: string;
    isFavorite?: boolean;
    createdAt: string;
    updatedAt: string;
  };
  breadcrumbs: BreadcrumbItem[];
  columns: ColumnWithEntries[];
}

export interface FavoriteItem {
  kind: 'board' | 'column' | 'card' | 'collection' | 'link';
  id: string;
  title: string;
  boardId: string;
  url?: string | null;
  location: string;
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
  columns: BoardTreeColumn[];
  children: BoardTreeNode[];
}

export interface BoardTemplate {
  id: string;
  name: string;
  description: string;
  columns: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CascadeStats {
  cards: number;
  boards: number;
}

export interface SearchResult {
  id: string;
  type: EntryType;
  title: string;
  snippet: string;
  boardId: string;
  url?: string | null;
  location: string;
}

export const setupSchema = z.object({
  username: z.string().trim().min(2, 'Username must be at least 2 characters').max(64),
  password: z.string().min(8, 'Password must be at least 8 characters').max(256),
  setupCode: z.string().trim().min(1, 'Setup code is required').max(64),
});

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(256),
});

export const updateAccountSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(256),
    username: z
      .string()
      .trim()
      .min(2, 'Username must be at least 2 characters')
      .max(64)
      .optional(),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .max(256)
      .optional(),
    revokeApiToken: z.boolean().optional(),
  })
  .refine((val) => val.username !== undefined || val.newPassword !== undefined, {
    message: 'Enter a new username or password',
  });

export const createColumnSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(120),
});

export const updateColumnSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(120).optional(),
    position: z.number().int().min(0).optional(),
    isFavorite: z.boolean().optional(),
  })
  .refine(
    (val) => val.title !== undefined || val.position !== undefined || val.isFavorite !== undefined,
    { message: 'Nothing to update' },
  );

export const createTemplateSchema = z.object({
  boardId: z.string().min(1, 'Board ID is required'),
  name: z.string().trim().min(1, 'Template name is required').max(120),
  description: z.string().max(1000).default(''),
});

export const httpUrlSchema = z
  .string()
  .trim()
  .url('Enter a valid URL starting with http:// or https://')
  .refine((val) => {
    try {
      const u = new URL(val);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Only http:// and https:// URLs are supported');

export const updateSettingsSchema = z.object({
  fontSize: z.enum(['small', 'medium', 'large']).optional(),
  cardLayout: z.enum(['minimal', 'standard', 'detailed']).optional(),
});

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

const embedUrlSchema = httpUrlSchema.refine(
  isAllowedEmbedUrl,
  'Only YouTube and Vimeo embed URLs are supported',
);

export const createEntrySchema = z.object({
  type: z.enum(['card', 'board', 'link', 'collection']),
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().max(50000).default(''),
  templateId: z.string().min(1).nullable().optional(),
  url: httpUrlSchema.nullable().optional(),
  previewImage: httpUrlSchema.nullable().optional(),
  siteName: z.string().trim().max(120).nullable().optional(),
  embedUrl: embedUrlSchema.nullable().optional(),
});

export const updateEntrySchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(200).optional(),
    description: z.string().max(50000).optional(),
    columnId: z.string().min(1).optional(),
    position: z.number().int().min(0).optional(),
    targetBoardId: z.string().min(1).optional(),
    isFavorite: z.boolean().optional(),
    url: httpUrlSchema.nullable().optional(),
    previewImage: httpUrlSchema.nullable().optional(),
    siteName: z.string().trim().max(120).nullable().optional(),
    embedUrl: embedUrlSchema.nullable().optional(),
  })
  .refine(
    (val) =>
      val.title !== undefined ||
      val.description !== undefined ||
      val.columnId !== undefined ||
      val.position !== undefined ||
      val.targetBoardId !== undefined ||
      val.isFavorite !== undefined ||
      val.url !== undefined ||
      val.previewImage !== undefined ||
      val.siteName !== undefined ||
      val.embedUrl !== undefined,
    { message: 'Nothing to update' },
  );
