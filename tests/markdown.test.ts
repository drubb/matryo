import { describe, expect, it } from 'vitest';
import { highlightCodeBlock } from '../src/lib/markdown.js';
import { setTaskChecked, summarizeMarkdown } from '../src/lib/markdown-summary.js';

describe('markdown summary', () => {
  it('detects code blocks, mermaid diagrams, images, and strips syntax for card snippet', () => {
    const md = [
      '## Architecture',
      'Check **this** [doc](https://example.com) out.',
      '',
      '![diagram](/api/uploads/11111111-1111-1111-1111-111111111111.png)',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    const summary = summarizeMarkdown(md);
    expect(summary.hasCode).toBe(true);
    expect(summary.hasMermaid).toBe(true);
    expect(summary.imageCount).toBe(1);
    expect(summary.firstImageUrl).toBe('/api/uploads/11111111-1111-1111-1111-111111111111.png');
    expect(summary.plainSnippet).toBe('Architecture Check this doc out.');
  });

  it('rejects unsafe image schemes in card thumbnails', () => {
    const summary = summarizeMarkdown('![x](javascript:alert(1)) Hello world');
    expect(summary.imageCount).toBe(1);
    expect(summary.firstImageUrl).toBeNull();
    expect(summary.plainSnippet).toBe('Hello world');
  });

  it('does not flag mermaid-only cards as containing code blocks', () => {
    const md = ['```mermaid', 'flowchart LR', '  A --> B', '```'].join('\n');
    const summary = summarizeMarkdown(md);
    expect(summary.hasMermaid).toBe(true);
    expect(summary.hasCode).toBe(false);
  });

  it('highlights multiline PHP, Twig, and aliased code fences with syntax tokens', () => {
    const php = highlightCodeBlock(
      '<?php\nfunction greet(string $name): string {\n  return "Hello " . $name;\n}',
      'php',
    );
    expect(php.lang).toBe('php');
    expect(php.label).toBe('php');
    expect(php.html).toContain('hljs-meta');
    expect(php.html).toContain('hljs-keyword');
    expect(php.html).toContain('hljs-variable');
    expect(php.html).toContain('hljs-string');

    const twigRes = highlightCodeBlock('{% if user %}{{ user.name }}{% endif %}', 'twig');
    expect(twigRes.lang).toBe('twig');
    expect(twigRes.html).toContain('hljs-template-tag');

    const shRes = highlightCodeBlock('echo "ok"', 'sh');
    expect(shRes.lang).toBe('bash');
    expect(shRes.label).toBe('sh');
  });

  it('stays fast on text full of unclosed brackets', () => {
    const hostile = [
      `[a](${'x'.repeat(5000)}`,
      `![a](${'x'.repeat(5000)}`,
      '['.repeat(50000),
      '!['.repeat(25000),
      '[a]('.repeat(12500),
      '![a](b '.repeat(7000),
      '_a'.repeat(25000),
      '`'.repeat(49999),
      '> '.repeat(25000),
    ];
    for (const text of hostile) {
      const start = performance.now();
      summarizeMarkdown(text);
      expect(performance.now() - start, text.slice(0, 12)).toBeLessThan(500);
    }
  });

  it('keeps underscores inside names and strips them as emphasis', () => {
    expect(summarizeMarkdown('Set my_env_var and MAX_HTML_BYTES').plainSnippet).toBe(
      'Set my_env_var and MAX_HTML_BYTES',
    );
    expect(summarizeMarkdown('An _italic_ and __bold word__ here').plainSnippet).toBe(
      'An italic and bold word here',
    );
  });

  it('counts and toggles tasks outside of code fences', () => {
    const md = [
      '- [ ] one',
      '```',
      '- [ ] in code',
      '```',
      '  1. [X] two',
      '* [ ]',
      '> - [ ] three',
    ].join('\n');
    expect(summarizeMarkdown(md)).toMatchObject({ tasksTotal: 3, tasksDone: 1 });
    expect(setTaskChecked(md, 0, true)).toBe(md.replace('- [ ] one', '- [x] one'));
    expect(setTaskChecked(md, 1, false)).toBe(md.replace('[X] two', '[ ] two'));
    expect(setTaskChecked(md, 2, true)).toBe(md.replace('> - [ ] three', '> - [x] three'));
    expect(setTaskChecked(md, 3, true)).toBeNull();
  });
});
