import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const edsProxy = {
  '/api/eds.php': {
    target: 'https://api.energidataservice.dk',
    changeOrigin: true,
    rewrite: (path: string) => {
      const url = new URL(path, 'http://localhost');
      const dataset = url.searchParams.get('dataset') ?? '';
      url.searchParams.delete('dataset');
      const qs = url.searchParams.toString();
      return `/dataset/${encodeURIComponent(dataset)}${qs ? `?${qs}` : ''}`;
    },
  },
  '/api/eds': {
    target: 'https://api.energidataservice.dk',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/eds/, '/dataset'),
  },
};

export default defineConfig({
  server: {
    proxy: edsProxy,
  },
  preview: {
    proxy: edsProxy,
  },
  plugins: [
    tailwindcss(),
    svelte(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
      ],
      manifest: {
        name: 'Strømoverblik — Dansk elforbrug & tarifmotor',
        short_name: 'Strømoverblik',
        description: 'Præcist overblik over dansk elpris, nettariffer, apparatforbrug og besparelsesvinduer.',
        theme_color: '#F6F4EF',
        background_color: '#F6F4EF',
        display: 'standalone',
        lang: 'da',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
});
