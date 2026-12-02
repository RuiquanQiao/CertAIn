import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

/**
 * `--mode demo` builds the website's live demo (src/demo/, published under
 * /CertAIn/demo/ by .github/workflows/pages.yml):
 * - the entry becomes src/demo/entry.ts, which seeds made-up data first;
 * - env files are NOT read (envDir points at a folder with none), so API keys
 *   in a local .env.local can never end up in the public bundle;
 * - output goes to dist-demo/ with the site's base path.
 */
export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  const demoEntry: Plugin = {
    name: 'certain-demo-entry',
    // 'pre': must run before Vite bundles the page's script tag.
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('/src/main.tsx', '/src/demo/entry.ts'),
    },
  };
  return {
    plugins: [react(), tailwindcss(), ...(demo ? [demoEntry] : [])],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    ...(demo
      ? {
          base: process.env.DEMO_BASE ?? '/CertAIn/demo/',
          // Holds only .env.demo (VITE_DEMO=1).
          envDir: fileURLToPath(new URL('./src/demo', import.meta.url)),
          build: { outDir: 'dist-demo', emptyOutDir: true },
        }
      : {}),
    server: {
      port: 5173,
      strictPort: true,
    },
    clearScreen: false,
  };
});
