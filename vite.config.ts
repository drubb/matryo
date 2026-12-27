import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ command }) => ({
  plugins: [
    // Turns messages/*.json into functions. The `messages` script does the same without Vite.
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/lib/paraglide',
      strategy: ['baseLocale'],
      // Builds would write files that a running dev server cannot read.
      outputStructure: command === 'build' ? 'message-modules' : undefined,
    }),
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      // Not in development, where it would stay registered for whatever uses the port next.
      serviceWorker: command === 'build' ? { register: true } : { register: false },
      csp: {
        mode: 'nonce',
        directives: {
          'default-src': ['self'],
          'base-uri': ['self'],
          'object-src': ['none'],
          'frame-ancestors': ['self'],
          'form-action': ['self'],
          'script-src': ['self'],
          'style-src': ['self', 'unsafe-inline'],
          'img-src': ['self', 'data:', 'blob:', 'https:', 'http:'],
          'font-src': ['self', 'data:'],
          'connect-src': ['self'],
          'frame-src': [
            'https://www.youtube-nocookie.com',
            'https://www.youtube.com',
            'https://player.vimeo.com',
          ],
        },
      },
    }),
  ],
  test: {
    include: ['tests/**/*.test.ts'],
  },
}));
