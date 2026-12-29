import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'favicon.svg',
        'data/assam-districts.geojson',
        'data/assam-boundary.geojson',
        'data/assam-rivers.geojson',
        'data/dibrugarh-roads.json',
        'media/skylight-fish-swarm.webp'
      ],
      manifest: {
        name: 'ResQ Assam — Flood Map & Relief Routing',
        short_name: 'ResQ',
        description: 'Crowd-sourced flood mapping, hazard-aware A* relief routing, offline queue & SMS fallback for Assam.',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        // Ensure deployed updates take over immediately instead of serving stale cached shells
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Cache app shell + pilot district GeoJSON + Dibrugarh road graph.
        // Explicitly do NOT bulk-cache public OSM tiles to respect OSM Tile Usage Policy.
        globPatterns: ['**/*.{js,css,html,svg,png,json,geojson}'],
        runtimeCaching: [
          {
            urlPattern: /^\/data\/.*\.(json|geojson)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'resq-pilot-data',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 14
              }
            }
          }
        ]
      }
    })
  ],
  server: {
    host: true,
    port: 5173
  }
});
