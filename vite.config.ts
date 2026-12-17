import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {VitePWA} from 'vite-plugin-pwa';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const base = process.env.VITE_BASE_PATH || '/';
  return {
    base,
    plugins: [
      {
        name: 'pdfjs-static-assets',
        configureServer(server) {
          const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          const allowedSubdirs = new Set(['wasm', 'cmaps', 'standard_fonts', 'iccs']);
          const mimeByExt: Record<string, string> = {
            '.wasm': 'application/wasm',
            '.js': 'application/javascript; charset=utf-8',
            '.mjs': 'application/javascript; charset=utf-8',
            '.bcmap': 'application/octet-stream',
            '.pfb': 'application/octet-stream',
            '.ttf': 'font/ttf',
            '.icc': 'application/vnd.iccprofile',
          };
          const normalizedBase = base.endsWith('/') ? base : `${base}/`;
          const prefix = normalizedBase === './' ? '/pdfjs/' : `${normalizedBase}pdfjs/`;

          server.middlewares.use((req, res, next) => {
            const rawUrl = req.url?.split('?')[0] ?? '';
            if (!rawUrl.startsWith(prefix)) {
              next();
              return;
            }
            const rel = decodeURIComponent(rawUrl.slice(prefix.length));
            const [subdir, ...rest] = rel.split('/');
            if (!subdir || !allowedSubdirs.has(subdir) || rest.length === 0) {
              next();
              return;
            }
            const targetDir = path.resolve(pdfjsRoot, subdir);
            const targetFile = path.resolve(targetDir, ...rest);
            if (
              !targetFile.startsWith(targetDir + path.sep) ||
              !fs.existsSync(targetFile) ||
              !fs.statSync(targetFile).isFile()
            ) {
              next();
              return;
            }
            const ext = path.extname(targetFile).toLowerCase();
            res.setHeader('Content-Type', mimeByExt[ext] ?? 'application/octet-stream');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            fs.createReadStream(targetFile).pipe(res);
          });
        },
        writeBundle() {
          const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          const distPdfjs = path.resolve(__dirname, 'dist/pdfjs');
          for (const subdir of ['wasm', 'cmaps', 'standard_fonts', 'iccs']) {
            const src = path.resolve(pdfjsRoot, subdir);
            const dest = path.resolve(distPdfjs, subdir);
            if (fs.existsSync(src)) {
              fs.cpSync(src, dest, {
                recursive: true,
                force: true,
                filter: (filePath) => !path.basename(filePath).startsWith('LICENSE'),
              });
            }
          }
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.png', 'logo.png', 'logo-mark.png', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: base,
          name: 'SmartNote Research Notebook',
          short_name: 'SmartNote',
          description: 'Local-first tactile research notebook with paper templates, handwriting OCR, bi-directional Markdown linking, knowledge graph, PDF annotation, and semantic search.',
          theme_color: '#F8F7F2',
          background_color: '#F8F7F2',
          display: 'standalone',
          start_url: base,
          scope: base,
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
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff,woff2,wasm}'],
          runtimeCaching: [
            {
              urlPattern: /\/pdfjs\/(?:wasm|cmaps|standard_fonts|iccs)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'pdfjs-decoders-cache',
                expiration: {
                  maxEntries: 250,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1800,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('pdf.worker')) return 'pdfjs-worker';
            if (id.includes('pdfjs-dist')) return 'pdfjs';
            if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('dompurify')) return 'jspdf';
            if (id.includes('katex')) return 'katex';
            if (id.includes('@google/genai')) return 'genai';
            if (id.includes('react') || id.includes('scheduler')) return 'react';
            return undefined;
          },
        },
      },
    },
    server: {
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
