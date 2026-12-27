import { m } from '#lib/paraglide/messages.js';
export interface DiffLine {
  /** `old` lines are only in the first text, `new` lines only in the second one. */
  kind: 'same' | 'old' | 'new' | 'skipped';
  text: string;
}

/** Unchanged lines to keep around a change. */
const CONTEXT = 2;
/** Texts beyond this size are compared as a whole, since comparing takes time and memory. */
const MAX_CELLS = 4_000_000;

/** Compares two texts line by line. Longer unchanged parts are replaced by a `skipped` line. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++;
  }
  const same = (text: string): DiffLine => ({ kind: 'same', text });
  return shorten([
    ...a.slice(0, start).map(same),
    ...diffMiddle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map(same),
  ]);
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_CELLS) {
    return [
      ...a.map((text): DiffLine => ({ kind: 'old', text })),
      ...b.map((text): DiffLine => ({ kind: 'new', text })),
    ];
  }
  // common[i * width + j] is the length of the longest common subsequence of a[i…] and b[j…]
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] =
        a[i] === b[j]
          ? common[(i + 1) * width + j + 1] + 1
          : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] });
      i++;
      j++;
    } else if (
      j === b.length ||
      (i < a.length && common[(i + 1) * width + j] >= common[i * width + j + 1])
    ) {
      lines.push({ kind: 'old', text: a[i++] });
    } else {
      lines.push({ kind: 'new', text: b[j++] });
    }
  }
  return lines;
}

function shorten(lines: DiffLine[]): DiffLine[] {
  const isNear = lines.map(() => false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    const last = Math.min(lines.length - 1, index + CONTEXT);
    for (let i = Math.max(0, index - CONTEXT); i <= last; i++) isNear[i] = true;
  });
  const result: DiffLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (isNear[i]) {
      result.push(lines[i]);
      continue;
    }
    let next = i;
    while (next < lines.length && !isNear[next]) next++;
    const count = next - i;
    // A note is as long as a single line
    if (count === 1) result.push(lines[i]);
    else result.push({ kind: 'skipped', text: m.count_unchanged_lines({ count }) });
    i = next - 1;
  }
  return result;
}
