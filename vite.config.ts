import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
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
          const rootDir = import.meta.dirname;
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    optimizeDeps: {
      exclude: [
        '@tensorflow/tfjs',
        '@tensorflow/tfjs-core',
        '@tensorflow/tfjs-backend-webgl',
        '@tensorflow/tfjs-backend-cpu',
      ],
    },
    worker: {
      format: 'es' as const,
    },
    build: {
      sourcemap: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 950,
      rolldownOptions: {
        output: {
          codeSplitting: {
            minSize: 30_000,
            maxSize: 400_000,
            groups: [
              // Split TensorFlow sub-packages into separate bounded async chunks instead of one mega vendor-tfjs bundle
              {
                name: 'tfjs-core',
                test: /[\\/]node_modules[\\/]@tensorflow[\\/]tfjs-core[\\/]/,
                minSize: 30_000,
                maxSize: 350_000,
                priority: 40,
              },
              {
                name: 'tfjs-webgl',
                test: /[\\/]node_modules[\\/]@tensorflow[\\/]tfjs-backend-webgl[\\/]/,
                minSize: 30_000,
                maxSize: 350_000,
                priority: 40,
              },
              {
                name: 'tfjs-cpu',
                test: /[\\/]node_modules[\\/]@tensorflow[\\/]tfjs-backend-cpu[\\/]/,
                minSize: 30_000,
                maxSize: 350_000,
                priority: 40,
              },
              {
                name: 'tfjs-other',
                test: /[\\/]node_modules[\\/]@tensorflow[\\/]/,
                minSize: 30_000,
                maxSize: 350_000,
                priority: 35,
              },
              // Granular vendor splitting with bounded chunk sizes
              {
                name: 'vendor-react',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-jszip',
                test: /[\\/]node_modules[\\/]jszip[\\/]/,
                priority: 25,
              },
              {
                name: 'vendor-muxers',
                test: /[\\/]node_modules[\\/](mp4-muxer|webm-muxer)[\\/]/,
                priority: 25,
              },
              {
                name: 'vendor-icons',
                test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-motion',
                test: /[\\/]node_modules[\\/](motion|framer-motion)[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
