import { Marked } from 'marked';
import hljs from 'highlight.js/lib/common';
import twig from 'highlight.js/lib/languages/twig';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import http from 'highlight.js/lib/languages/http';
import DOMPurify from 'dompurify';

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

export function highlightCodeBlock(code: string, rawLang = ''): { html: string; label: string; lang: string } {
  const token = rawLang.trim().toLowerCase().split(/[\s{]+/)[0] || '';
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
    code({ text, lang }) {
      const language = (lang || '').trim().toLowerCase().split(/[\s{]+/)[0];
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
        `<button type="button" class="md-code-btn" data-action="wrap" aria-pressed="false" title="Toggle line wrapping">Wrap</button>`,
        `<button type="button" class="md-code-btn" data-action="copy" title="Copy code">Copy</button>`,
        `</div>`,
        `</div>`,
        `<pre><code class="hljs language-${escapeHtml(resolvedLang)}">${html}</code></pre>`,
        `</div>`,
      ].join('');
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const safeHref = href && /^(https?:\/\/|mailto:|\/)/i.test(href.trim()) ? href.trim() : '#';
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      const isExternal = /^https?:\/\//i.test(safeHref);
      const externalAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
      const srHint = isExternal ? '<span class="sr-only"> (opens in new tab)</span>' : '';
      return `<a href="${escapeHtml(safeHref)}"${titleAttr}${externalAttrs}>${text}${srHint}</a>`;
    },
  },
});

export function renderMarkdown(source: string): string {
  if (!source.trim()) return '';
  const rawHtml = markedInstance.parse(source) as string;
  if (typeof window === 'undefined') return '';
  return DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['button'],
    ADD_ATTR: ['target', 'rel', 'data-mermaid', 'data-wrapped', 'data-action', 'aria-pressed', 'title', 'type'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/api\/uploads\/|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
  });
}

export interface MarkdownSummary {
  plainSnippet: string;
  hasMermaid: boolean;
  hasCode: boolean;
  imageCount: number;
  firstImageUrl: string | null;
}

export function summarizeMarkdown(source: string): MarkdownSummary {
  let hasMermaid = false;
  let hasCode = false;
  let inFence = false;
  for (const line of source.split(/\r?\n/)) {
    const match = /^[ \t]*```([^\n`]*)/.exec(line);
    if (!match) continue;
    if (!inFence) {
      inFence = true;
      const lang = match[1].trim().split(/[\s{]+/)[0]?.toLowerCase() ?? '';
      if (lang === 'mermaid') {
        hasMermaid = true;
      } else {
        hasCode = true;
      }
    } else {
      inFence = false;
    }
  }
  const imageMatches = [...source.matchAll(/!\[[^\]]*]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)];
  const firstImageRaw = imageMatches[0]?.[1] ?? null;
  const firstImageUrl =
    firstImageRaw && /^(https?:\/\/|\/api\/uploads\/)/i.test(firstImageRaw)
      ? firstImageRaw
      : null;

  const plainSnippet = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*]\((?:[^()]*|\([^()]*\))*\)/g, ' ')
    .replace(/\[([^\]]+)]\((?:[^()]*|\([^()]*\))*\)/g, '$1')
    .replace(/^[#>\-*+]+\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    plainSnippet,
    hasMermaid,
    hasCode,
    imageCount: imageMatches.length,
    firstImageUrl,
  };
}
