import { describe, expect, it } from 'vitest';
import { highlightCodeBlock, summarizeMarkdown } from '../src/lib/markdown.js';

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
});
