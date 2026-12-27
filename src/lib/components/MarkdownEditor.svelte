<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    Bold,
    Code,
    Columns2,
    Eye,
    FileCode2,
    Heading2,
    ImagePlus,
    Italic,
    Link2,
    List,
    LoaderCircle,
    Maximize2,
    Minimize2,
    PenLine,
    Quote,
    Workflow,
  } from '@lucide/svelte';
  import { CODE_LANGUAGES } from '#lib/markdown.js';
  import { setTaskChecked } from '#lib/markdown-summary.js';
  import MarkdownPreview from './MarkdownPreview.svelte';

  let {
    id = 'md-editor',
    value = $bindable(''),
    uploading = $bindable(false),
    placeholder = 'Write Markdown… Paste images directly, add ```code blocks```, or ```mermaid diagrams.',
  }: {
    id?: string;
    value: string;
    uploading?: boolean;
    placeholder?: string;
  } = $props();

  const PREVIEW_DEBOUNCE_MS = 200;

  let mode = $state<'write' | 'split' | 'preview'>('split');
  let fullscreen = $state(false);
  let fullscreenBtnEl = $state<HTMLButtonElement | null>(null);
  let previewSource = $state('');
  let prevMode: 'write' | 'split' | 'preview' | null = null;
  let selectedLang = $state<string>('php');
  let textareaEl = $state<HTMLTextAreaElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let activeUploads = $state(0);
  let uploadError = $state('');

  $effect(() => {
    uploading = activeUploads > 0;
  });

  $effect(() => {
    const next = value;
    const currentMode = mode;
    const modeChanged = prevMode !== currentMode;
    prevMode = currentMode;

    if (modeChanged || currentMode === 'preview' || !next.trim() || !untrack(() => previewSource)) {
      previewSource = next;
      return;
    }

    if (currentMode === 'write') {
      return;
    }

    const timer = setTimeout(() => {
      previewSource = next;
    }, PREVIEW_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        fullscreen = false;
        requestAnimationFrame(() => fullscreenBtnEl?.focus());
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  onMount(() => {
    if (window.innerWidth < 768) {
      mode = 'write';
    }
  });

  function toggleTask(index: number, checked: boolean): boolean {
    // While typing, the preview lags behind and its task numbers may not match the text anymore.
    const next = previewSource === value ? setTaskChecked(value, index, checked) : null;
    if (next === null) return false;
    value = next;
    previewSource = next;
    return true;
  }

  function insertAround(before: string, after = '', fallback = '') {
    const el = textareaEl;
    if (!el) {
      value = `${value}${before}${fallback}${after}`;
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || fallback;
    const insertion = `${before}${selected}${after}`;
    value = value.slice(0, start) + insertion + value.slice(end);
    requestAnimationFrame(() => {
      el.focus();
      const selStart = start + before.length;
      el.setSelectionRange(selStart, selStart + selected.length);
    });
  }

  function toggleCodeBlock(lang: string) {
    const el = textareaEl;
    if (!el) {
      value = value ? `${value}\n\n\`\`\`${lang}\n\n\`\`\`` : `\`\`\`${lang}\n\n\`\`\``;
      return;
    }

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end);

    // 1) If the selected text itself is a fenced code block, unwrap it
    const fencedMatch = selected.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/);
    if (fencedMatch) {
      const unwrapped = fencedMatch[1];
      value = value.slice(0, start) + unwrapped + value.slice(end);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start, start + unwrapped.length);
      });
      return;
    }

    // 2) If there is no selection and cursor sits inside a fenced block, unwrap that block
    if (start === end) {
      const beforeCursor = value.slice(0, start);
      const afterCursor = value.slice(start);
      const openIdx = beforeCursor.lastIndexOf('```');
      const closeRelIdx = afterCursor.indexOf('```');
      if (openIdx !== -1 && closeRelIdx !== -1) {
        const fenceCountBefore = (beforeCursor.match(/```/g) ?? []).length;
        if (fenceCountBefore % 2 === 1) {
          const openLineEnd = value.indexOf('\n', openIdx);
          const closeEnd = start + closeRelIdx + 3;
          const innerStart = openLineEnd === -1 ? openIdx + 3 : openLineEnd + 1;
          const innerEnd = start + closeRelIdx;
          const inner = value.slice(innerStart, innerEnd).replace(/\n$/, '');
          value = value.slice(0, openIdx) + inner + value.slice(closeEnd);
          requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(openIdx, openIdx + inner.length);
          });
          return;
        }
      }
    }

    // 3) Otherwise wrap the selection (or insert an empty fenced block with chosen language)
    const body = selected || '';
    const prefix = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
    const suffix = end < value.length && value[end] !== '\n' ? '\n' : '';
    const opening = `${prefix}\`\`\`${lang}\n`;
    const closing = `\n\`\`\`${suffix}`;
    const insertion = `${opening}${body}${closing}`;
    value = value.slice(0, start) + insertion + value.slice(end);
    requestAnimationFrame(() => {
      el.focus();
      const selStart = start + opening.length;
      el.setSelectionRange(selStart, selStart + body.length);
    });
  }

  function handleKeyDown(e: KeyboardEvent) {
    // Allow Tab / Shift+Tab to move focus normally (WCAG 2.1.2).
    // Support Ctrl/Cmd + ] and [ for indent/outdent without trapping Tab.
    if (!(e.ctrlKey || e.metaKey) || (e.key !== ']' && e.key !== '[')) return;
    const el = textareaEl;
    if (!el) return;
    e.preventDefault();
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (e.key === '[') {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const chunk = value.slice(lineStart, end);
      const outdented = chunk.replace(/^ {1,2}/gm, '');
      const diff = chunk.length - outdented.length;
      value = value.slice(0, lineStart) + outdented + value.slice(end);
      requestAnimationFrame(() => {
        el.setSelectionRange(
          Math.max(lineStart, start - (start > lineStart ? Math.min(2, diff) : 0)),
          end - diff,
        );
      });
    } else if (start === end) {
      value = value.slice(0, start) + '  ' + value.slice(end);
      requestAnimationFrame(() => {
        el.setSelectionRange(start + 2, start + 2);
      });
    } else {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const chunk = value.slice(lineStart, end);
      const indented = chunk.replace(/^/gm, '  ');
      const added = indented.length - chunk.length;
      value = value.slice(0, lineStart) + indented + value.slice(end);
      requestAnimationFrame(() => {
        el.setSelectionRange(start + 2, end + added);
      });
    }
  }

  function insertAtCursor(snippet: string) {
    const el = textareaEl;
    if (!el) {
      value = value ? `${value}\n\n${snippet}` : snippet;
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    value = value.slice(0, start) + snippet + value.slice(end);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function uploadImage(file: File) {
    activeUploads += 1;
    uploadError = '';
    const token = `![Uploading ${file.name || 'image'}…]()`;
    insertAtCursor(token);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/uploads', {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        throw new Error(data?.error || `Upload failed (${res.status})`);
      }
      const alt = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
      value = value.replace(token, `![${alt || 'image'}](${data.url})`);
    } catch (err) {
      value = value.replace(token, '');
      uploadError = err instanceof Error ? err.message : 'Image upload failed';
    } finally {
      activeUploads = Math.max(0, activeUploads - 1);
    }
  }

  async function handlePaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length === 0) return;
    e.preventDefault();
    for (const file of imageFiles) {
      await uploadImage(file);
    }
  }

  async function handleDrop(e: DragEvent) {
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const images = [...files].filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) return;
    e.preventDefault();
    for (const file of images) {
      await uploadImage(file);
    }
  }

  async function handleFileSelect(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = input.files ? [...input.files] : [];
    input.value = '';
    for (const file of files) {
      await uploadImage(file);
    }
  }
</script>

<div
  class={fullscreen
    ? 'safe-area fixed inset-0 z-50 flex flex-col bg-[var(--bg-app)]'
    : 'overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-app)]'}
>
  <!-- Toolbar + view mode switcher -->
  <div
    class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-muted)]/60 px-2.5 py-1.5"
  >
    <div class="flex flex-wrap items-center gap-0.5">
      <button
        type="button"
        title="Heading"
        aria-label="Insert heading"
        onclick={() => insertAround('## ', '', 'Heading')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Heading2 class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Bold"
        aria-label="Bold"
        onclick={() => insertAround('**', '**', 'bold')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Bold class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Italic"
        aria-label="Italic"
        onclick={() => insertAround('*', '*', 'italic')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Italic class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Inline code"
        aria-label="Inline code"
        onclick={() => insertAround('`', '`', 'code')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Code class="h-3.5 w-3.5" />
      </button>
      <div
        class="mx-0.5 inline-flex items-center overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg-surface)]"
      >
        <select
          bind:value={selectedLang}
          aria-label="Code block language"
          title="Code block language"
          disabled={mode === 'preview'}
          class="h-7 cursor-pointer bg-transparent px-1.5 font-mono text-xs text-[var(--text-secondary)] focus:outline-none disabled:opacity-40"
        >
          {#each CODE_LANGUAGES as lang (lang)}
            <option value={lang}>{lang}</option>
          {/each}
        </select>
        <button
          type="button"
          title="Wrap selection in code block (or unwrap if already inside one)"
          aria-label="Wrap or unwrap code block"
          onclick={() => toggleCodeBlock(selectedLang)}
          disabled={mode === 'preview'}
          class="inline-flex h-7 cursor-pointer items-center gap-1 border-l border-[var(--border)] px-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:opacity-40"
        >
          <FileCode2 class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">Fence</span>
        </button>
      </div>
      <button
        type="button"
        title="Mermaid diagram"
        aria-label="Insert Mermaid diagram"
        onclick={() => insertAtCursor('\n```mermaid\nflowchart LR\n  A[Start] --> B[Done]\n```\n')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Workflow class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Quote"
        aria-label="Insert quote"
        onclick={() => insertAround('> ', '', 'Quote')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Quote class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="List"
        aria-label="Insert list"
        onclick={() => insertAround('- ', '', 'List item')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <List class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Link"
        aria-label="Insert link"
        onclick={() => insertAround('[', '](https://)', 'link text')}
        disabled={mode === 'preview'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <Link2 class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Upload image (or paste directly)"
        aria-label="Upload image"
        onclick={() => fileInputEl?.click()}
        disabled={mode === 'preview' || uploading}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        {#if uploading}
          <LoaderCircle class="h-3.5 w-3.5 animate-spin" />
        {:else}
          <ImagePlus class="h-3.5 w-3.5" />
        {/if}
      </button>
      <input
        bind:this={fileInputEl}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        class="hidden"
        onchange={handleFileSelect}
      />
    </div>

    <div class="flex items-center gap-1.5">
      <div
        class="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-0.5"
        role="group"
        aria-label="Editor view mode"
      >
        <button
          type="button"
          onclick={() => (mode = 'write')}
          aria-pressed={mode === 'write'}
          title="Write mode"
          class="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors {mode ===
          'write'
            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
        >
          <PenLine class="h-3 w-3" />
          Write
        </button>
        <button
          type="button"
          onclick={() => (mode = 'split')}
          aria-pressed={mode === 'split'}
          title="Split write and preview mode"
          class="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors {mode ===
          'split'
            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
        >
          <Columns2 class="h-3 w-3" />
          Split
        </button>
        <button
          type="button"
          onclick={() => (mode = 'preview')}
          aria-pressed={mode === 'preview'}
          title="Preview mode"
          class="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors {mode ===
          'preview'
            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
        >
          <Eye class="h-3 w-3" />
          Preview
        </button>
      </div>

      <button
        bind:this={fullscreenBtnEl}
        type="button"
        onclick={() => (fullscreen = !fullscreen)}
        aria-pressed={fullscreen}
        aria-label={fullscreen ? 'Exit fullscreen editor' : 'Fullscreen editor'}
        title={fullscreen ? 'Exit fullscreen (Esc)' : 'Expand to fullscreen'}
        class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors {fullscreen
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'}"
      >
        {#if fullscreen}
          <Minimize2 class="h-3.5 w-3.5" />
        {:else}
          <Maximize2 class="h-3.5 w-3.5" />
        {/if}
      </button>
    </div>
  </div>

  {#if uploadError}
    <p
      role="alert"
      class="shrink-0 border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-1.5 text-xs text-[var(--danger)]"
    >
      {uploadError}
    </p>
  {/if}

  <!-- Editor & Live Preview Panes -->
  <div
    class="grid {fullscreen ? 'min-h-0 flex-1' : 'min-h-[22rem]'} {mode === 'split'
      ? `grid-cols-1 md:grid-cols-2 md:divide-x md:divide-[var(--border)]${fullscreen ? ' grid-rows-2 md:grid-rows-1' : ''}`
      : 'grid-cols-1'}"
  >
    {#if mode !== 'preview'}
      <textarea
        {id}
        bind:this={textareaEl}
        bind:value
        maxlength="50000"
        {placeholder}
        onkeydown={handleKeyDown}
        onpaste={handlePaste}
        ondragover={(e) => {
          if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
        }}
        ondrop={handleDrop}
        class="kanban-scroll w-full min-w-0 bg-[var(--bg-app)] font-mono text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none {fullscreen
          ? 'h-full min-h-0 resize-none p-5'
          : 'min-h-[22rem] max-h-[55vh] resize-y p-3.5'} {mode === 'split'
          ? 'border-b border-[var(--border)] md:border-b-0'
          : ''}"></textarea>
    {/if}

    {#if mode !== 'write'}
      <div
        class="kanban-scroll isolate min-w-0 overflow-y-auto bg-[var(--bg-surface)] {fullscreen
          ? 'h-full min-h-0 p-6'
          : 'min-h-[22rem] max-h-[55vh] p-4'}"
      >
        <MarkdownPreview source={previewSource} onToggleTask={toggleTask} />
      </div>
    {/if}
  </div>
</div>
