// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://herald.adityasawant.dev',
  integrations: [
    starlight({
      title: 'Herald',
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://herald.adityasawant.dev/og.png' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: 'Herald' } },
      ],
      // Pages live under src/content/docs/docs/ so Starlight serves them at /docs/*,
      // leaving src/pages/index.astro as the real "/".
      customCss: ['./src/styles/starlight.css'],
      components: { Head: './src/components/Head.astro' },
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/AdityaSawant0912/herald' },
      ],
      sidebar: [
        { label: 'Getting Started', items: [{ autogenerate: { directory: 'docs/getting-started' } }] },
        { label: 'Guides', items: [{ autogenerate: { directory: 'docs/guides' } }] },
        { label: 'Core Concepts', items: [{ autogenerate: { directory: 'docs/concepts' } }] },
        { label: 'Channels', items: [{ autogenerate: { directory: 'docs/channels' } }] },
        { label: 'Stores', items: [{ autogenerate: { directory: 'docs/stores' } }] },
        { label: 'API Reference', items: [{ autogenerate: { directory: 'docs/api' } }] },
      ],
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
