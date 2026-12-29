import { m } from '#lib/paraglide/messages.js';
import { Marked, Renderer } from 'marked';
import hljs from 'highlight.js/lib/common';
import twig from 'highlight.js/lib/languages/twig';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import http from 'highlight.js/lib/languages/http';
import DOMPurify from 'dompurify';
import { countTaskLines } from './markdown-summary.js';

// Register extra web / Drupal / DevOps languages not included in common
hljs.registerLanguage('twig', twig);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('nginx', nginx);
hljs.registerLanguage('http', http);

export const CODE_LANGUAGES = [
  'php',
  'twig',
  'js',
  'ts',
  'html',
  'css',
  'scss',
  'json',
  'yaml',
  'bash',
  'sql',
  'python',
  'go',
  'rust',
  'diff',
  'dockerfile',
  'nginx',
  'http',
  'xml',
  'markdown',
  'text',
] as const;

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  sh: 'bash',
  zsh: 'bash',
  shell: 'bash',
  yml: 'yaml',
  html: 'xml',
  htm: 'xml',
  md: 'markdown',
  phtml: 'php',
  inc: 'php',
  docker: 'dockerfile',
  txt: 'plaintext',
  plain: 'plaintext',
  text: 'plaintext',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function highlightCodeBlock(
  code: string,
  rawLang = '',
): { html: string; label: string; lang: string } {
  const token =
    rawLang
      .trim()
      .toLowerCase()
      .split(/[\s{]+/)[0] || '';
  const resolved = LANG_ALIASES[token] ?? token;
  let html: string;
  let lang = resolved || 'plaintext';
  let label = token || 'text';

  try {
    if (resolved && resolved !== 'plaintext' && hljs.getLanguage(resolved)) {
      html = hljs.highlight(code, { language: resolved }).value;
    } else if (resolved === 'plaintext') {
      html = escapeHtml(code);
    } else {
      const auto = hljs.highlightAuto(code);
      html = auto.value;
      if (!token && auto.language) {
        lang = auto.language;
        label = auto.language;
      }
    }
  } catch {
    html = escapeHtml(code);
  }

  return { html, label, lang };
}

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    checkbox({ checked }) {
      return `<input type="checkbox" class="md-task" disabled${checked ? ' checked' : ''}> `;
    },
    code({ text, lang }) {
      const language = (lang || '')
        .trim()
        .toLowerCase()
        .split(/[\s{]+/)[0];
      if (language === 'mermaid') {
        const encoded = encodeURIComponent(text);
        return `<div class="mermaid-block" data-mermaid="${encoded}"><pre class="mermaid-fallback"><code>${escapeHtml(text)}</code></pre></div>`;
      }

      const { html, label, lang: resolvedLang } = highlightCodeBlock(text, lang || '');
      return [
        `<div class="md-code-wrap" data-wrapped="false">`,
        `<div class="md-code-header">`,
        `<span class="md-code-lang">${escapeHtml(label)}</span>`,
        `<div class="md-code-actions">`,
        `<button type="button" class="md-code-btn" data-action="wrap" aria-pressed="false" title="${m.toggle_line_wrapping()}">${m.wrap()}</button>`,
        `<button type="button" class="md-code-btn" data-action="copy" title="${m.copy_code()}">${m.copy()}</button>`,
        `</div>`,
        `</div>`,
        `<pre><code class="hljs language-${escapeHtml(resolvedLang)}">${html}</code></pre>`,
        `</div>`,
      ].join('');
    },
    image(token) {
      // First, since some browsers start loading as soon as they know the address
      return Renderer.prototype.image.call(this, token).replace(/^<img /, '<img loading="lazy" ');
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const safeHref = href && /^(https?:\/\/|mailto:|\/)/i.test(href.trim()) ? href.trim() : '#';
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      const isExternal = /^https?:\/\//i.test(safeHref);
      const externalAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
      const srHint = isExternal
        ? `<span class="sr-only"> ${escapeHtml(m.opens_in_new_tab_in_brackets())}</span>`
        : '';
      return `<a href="${escapeHtml(safeHref)}"${titleAttr}${externalAttrs}>${text}${srHint}</a>`;
    },
  },
});

/**
 * Renders Markdown to sanitized HTML. With `interactiveTasks`, checkboxes carry their position in
 * `data-task` for use with `setTaskChecked`. They stay disabled if the renderer and the source scan
 * disagree about what is a task, because a click could then change the wrong line.
 */
export function renderMarkdown(
  source: string,
  options: { interactiveTasks?: boolean } = {},
): string {
  if (!source.trim()) return '';
  let rawHtml = markedInstance.parse(source) as string;
  const marker = '<input type="checkbox" class="md-task" disabled';
  const parts = rawHtml.split(marker);
  if (parts.length > 1) {
    const isInteractive = options.interactiveTasks && parts.length - 1 === countTaskLines(source);
    rawHtml = parts.reduce((html, part, i) => {
      const state = isInteractive ? `data-task="${i - 1}"` : 'disabled';
      return `${html}<input type="checkbox" class="md-task" aria-label="${m.task_number({ number: i })}" ${state}${part}`;
    });
  }
  if (typeof window === 'undefined') return '';
  return DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['button'],
    ADD_ATTR: [
      'target',
      'rel',
      'data-mermaid',
      'data-wrapped',
      'data-action',
      'data-task',
      'aria-pressed',
      'title',
      'type',
    ],
    ALLOWED_URI_REGEXP:
      /^(?:(?:https?|mailto):|\/api\/uploads\/|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
  });
}
