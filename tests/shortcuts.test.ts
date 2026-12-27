import { describe, expect, it } from 'vitest';
import { shortcutFor } from '../src/lib/shortcuts.js';

const press = (key: string, more: object = {}, context: object = {}) =>
  shortcutFor(
    {
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
      ...more,
    },
    { singleKeys: true, isTyping: false, ...context },
  );

describe('keyboard shortcuts', () => {
  it('know single keys, on keyboards that need Shift for some of them as well', () => {
    expect(['n', 'f', '/', '?', 'y', 'Enter'].map((key) => press(key))).toEqual([
      'new-entry',
      'filter',
      'search',
      'help',
      null,
      null,
    ]);
    const shiftKey = true;
    expect([press('/', { shiftKey }), press('?', { shiftKey })]).toEqual(['search', 'help']);
    // Caps Lock is no reason to ignore a letter, but Shift is
    expect([press('N'), press('N', { shiftKey })]).toEqual(['new-entry', null]);
  });

  it('leave text fields and the shortcuts of the browser alone', () => {
    for (const key of ['n', 'f', '/', '?']) {
      expect(press(key, {}, { isTyping: true })).toBeNull();
      expect(press(key, {}, { singleKeys: false })).toBeNull();
      for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
        expect(press(key, { [modifier]: true }), `${modifier} ${key}`).toBeNull();
      }
    }
    for (const state of ['repeat', 'isComposing', 'defaultPrevented']) {
      expect(press('n', { [state]: true })).toBeNull();
    }
  });

  it('open the search with Ctrl or Cmd and K everywhere', () => {
    const context = { singleKeys: false, isTyping: true };
    expect(press('k', { ctrlKey: true }, context)).toBe('search');
    expect(press('k', { metaKey: true }, context)).toBe('search');
    expect(press('K', { ctrlKey: true, shiftKey: true })).toBeNull();
    expect(press('k', { ctrlKey: true, altKey: true })).toBeNull();
    expect(press('k')).toBeNull();
  });
});
