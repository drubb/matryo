<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Download } from '@lucide/svelte';
  import { formatFileSize } from '#lib/file-size.js';
  import { formatTime } from '#lib/time.js';
  import type { Attachment } from '#lib/types.js';

  let { attachment, href }: { attachment: Attachment; href: string } = $props();
</script>

<a
  {href}
  download={attachment.name}
  title={m.download_name({ name: attachment.name })}
  class="group flex min-w-0 flex-1 items-center gap-2 rounded text-sm text-[var(--text-primary)] hover:text-[var(--accent)]"
>
  <Download class="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
  <span class="sr-only">{m.download()}</span>
  <span class="min-w-0 flex-1">
    <span class="block truncate group-hover:underline">{attachment.name}</span>
    <span class="block text-xs text-[var(--text-secondary)]">
      {m.size_added_time({
        size: formatFileSize(attachment.size),
        time: formatTime(attachment.createdAt),
      })}
    </span>
  </span>
</a>
