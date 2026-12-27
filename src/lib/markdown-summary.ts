import type { MarkdownSummary } from './types.js';

// This module has no dependencies on purpose: the server uses it to shorten cards for board pages.
// Every quantifier that can start at many positions is bounded, so that text full of unclosed
// brackets cannot make the patterns backtrack for seconds.
const FENCED_BLOCK_RE = /```[\s\S]*?```/g;
const IMAGE_SOURCE_RE = /!\[[^\]]{0,500}]\(([^)\s]{1,2000})(?:\s{1,20}"[^"]{0,500}")?\)/g;
const IMAGE_RE = /!\[[^\]]{0,500}]\((?:[^()]|\([^()]{0,500}\)){0,2000}\)/g;
const LINK_RE = /\[([^\]]{1,500})]\((?:[^()]|\([^()]{0,500}\)){0,2000}\)/g;
// `_` only marks emphasis at word boundaries, so snake_case names stay intact.
const UNDERSCORE_EMPHASIS_RE =
  /(?<![\p{L}\p{N}_])(_{1,3})(?=[^\s_])([^\n]{0,500}?[^\s_])\1(?![\p{L}\p{N}_])/gu;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})([^\n]*)/;
const TASK_LINE_RE = /^((?:[ \t]|>){0,60}(?:[-*+]|\d{1,9}[.)])[ \t]{1,20}\[)([ xX])(\][ \t]+\S)/;

interface TaskLine {
  lineIndex: number;
  done: boolean;
}

interface LineScan {
  tasks: TaskLine[];
  hasMermaid: boolean;
  hasCode: boolean;
}

/** Walks the source once, noting code fences and task list items outside of them. */
function scanLines(lines: string[]): LineScan {
  const result: LineScan = { tasks: [], hasMermaid: false, hasCode: false };
  let openFence: string | null = null;
  lines.forEach((line, lineIndex) => {
    const fence = FENCE_RE.exec(line);
    if (openFence) {
      const closes = fence && fence[1][0] === openFence[0] && fence[1].length >= openFence.length;
      if (closes && !fence[2].trim()) openFence = null;
      return;
    }
    if (fence && !fence[2].includes('`')) {
      openFence = fence[1];
      const lang = fence[2].trim().split(/[\s{]/)[0].toLowerCase();
      if (lang === 'mermaid') result.hasMermaid = true;
      else result.hasCode = true;
      return;
    }
    const task = TASK_LINE_RE.exec(line);
    if (task) result.tasks.push({ lineIndex, done: task[2] !== ' ' });
  });
  return result;
}

export function countTaskLines(source: string): number {
  return scanLines(source.split('\n')).tasks.length;
}

/** Sets the n-th task list item (in document order). Returns null if there is no such item. */
export function setTaskChecked(source: string, index: number, checked: boolean): string | null {
  const lines = source.split('\n');
  const task = scanLines(lines).tasks[index];
  if (!task) return null;
  lines[task.lineIndex] = lines[task.lineIndex].replace(
    TASK_LINE_RE,
    (_match, before: string, _mark, after: string) => `${before}${checked ? 'x' : ' '}${after}`,
  );
  return lines.join('\n');
}

export function uncheckTasks(source: string): string {
  const lines = source.split('\n');
  for (const { lineIndex } of scanLines(lines).tasks) {
    lines[lineIndex] = lines[lineIndex].replace(TASK_LINE_RE, '$1 $3');
  }
  return lines.join('\n');
}

export function toPlainText(source: string): string {
  return source
    .replace(FENCED_BLOCK_RE, ' ')
    .replace(IMAGE_RE, ' ')
    .replace(LINK_RE, '$1')
    .replace(/^[ \t]*[#>\-*+]+[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(UNDERSCORE_EMPHASIS_RE, '$2')
    .replace(/[*`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function summarizeMarkdown(source: string): MarkdownSummary {
  const { tasks, hasMermaid, hasCode } = scanLines(source.split('\n'));
  const images = [...source.matchAll(IMAGE_SOURCE_RE)];
  const firstImage = images[0]?.[1] ?? null;
  return {
    plainSnippet: toPlainText(source),
    hasMermaid,
    hasCode,
    imageCount: images.length,
    firstImageUrl:
      firstImage && /^(https?:\/\/|\/api\/uploads\/)/i.test(firstImage) ? firstImage : null,
    tasksTotal: tasks.length,
    tasksDone: tasks.filter((t) => t.done).length,
  };
}
