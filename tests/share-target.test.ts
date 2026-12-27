import { describe, expect, it } from 'vitest';
import { loginHref, safeNextPath } from '../src/lib/next-path.js';
import { readSharedContent } from '../src/lib/shared-content.js';

const read = (params: Record<string, string>) => readSharedContent(new URLSearchParams(params));

describe('shared content', () => {
  it('finds addresses wherever apps put them', () => {
    const url = 'https://example.com/a?b=1';
    const link = { type: 'link', title: 'Page', description: '', url };
    expect(read({ title: 'Page', url })).toEqual(link);
    expect(read({ title: 'Page', text: url })).toEqual(link);
    expect(read({ title: 'Page', text: `Page ${url}` })).toEqual(link);
    expect(read({ text: `Page: ${url}` })).toEqual(link);
    expect(read({ text: `Page\n${url}.` })).toEqual(link);
    expect(read({ text: `${url} Page` })).toEqual(link);
    expect(read({ title: 'Page', text: url, url })).toEqual(link);
    expect(read({ title: url })).toEqual({ ...link, title: '' });
    expect(read({ title: 'Page', text: `"A quote"\n ${url}` })).toEqual({
      ...link,
      description: '"A quote"',
    });
    expect(read({ text: 'See https://en.wikipedia.org/wiki/A_(b)' }).url).toBe(
      'https://en.wikipedia.org/wiki/A_(b)',
    );
  });

  it('turns other texts into cards', () => {
    expect(read({ text: 'Buy milk\nand bread' })).toEqual({
      type: 'card',
      title: 'Buy milk',
      description: 'and bread',
      url: '',
    });
    const text = 'Read https://example.com before Friday';
    expect(read({ text })).toMatchObject({ type: 'card', title: text });
    expect(read({ title: 'Note', url: 'javascript:alert(1)' })).toMatchObject({
      type: 'card',
      url: '',
    });
    const long = 'word '.repeat(100).trim();
    const { title, description } = read({ text: long });
    expect(title.length).toBeLessThanOrEqual(200);
    expect(description).toBe(long);
    expect(read({})).toEqual({ type: 'link', title: '', description: '', url: '' });
  });
});

describe('the page after signing in', () => {
  it('is always a page of Matryo', () => {
    for (const path of ['/', '/boards/1?a=b', '/share', '/my-work']) {
      expect(safeNextPath(path)).toBe(path);
    }
    for (const path of [
      null,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      '/.//evil.example',
      'javascript:alert(1)',
      '/login?next=/login',
      '/api/export',
    ]) {
      expect(safeNextPath(path), String(path)).toBe('/');
    }
    expect(loginHref('/')).toBe('/login');
    expect(loginHref('/boards/1?a=b')).toBe('/login?next=%2Fboards%2F1%3Fa%3Db');
  });
});
