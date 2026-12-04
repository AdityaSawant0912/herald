// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://useherald.dev', // TODO(Q7): replace with real domain before deploying
  integrations: [
    starlight({
      title: 'Herald',
      // Pages live under src/content/docs/docs/ so Starlight serves them at /docs/*,
      // leaving src/pages/index.astro as the real "/".
      customCss: ['./src/styles/starlight.css'],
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
