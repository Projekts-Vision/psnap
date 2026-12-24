import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  srcDir: 'src',
  entrypointsDir: '../entrypoints',
  publicDir: 'public',
  outDir: '.output',
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length === 0) {
        delete manifest.content_scripts;
      }
    },
  },
  vite: () => ({
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, 'src'),
      },
    },
    worker: {
      format: 'es',
    },
    build: {
      sourcemap: false,
      target: 'es2022',
    },
  }),
  manifest: {
    name: 'P-Snap',
    short_name: 'P-Snap',
    description:
      'Beyond screenshots. Free, open-source, local-first visual capture studio for your browser.',
    version: '1.0.0',
    minimum_chrome_version: '116',
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    permissions: [
      'activeTab',
      'scripting',
      'storage',
      'downloads',
      'offscreen',
      'clipboardWrite',
      'debugger',
    ],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: 'P-Snap — Beyond screenshots',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
      },
    },
    commands: {
      'capture-visible': {
        suggested_key: { default: 'Alt+Shift+V' },
        description: 'Capture visible viewport',
      },
      'capture-region': {
        suggested_key: { default: 'Alt+Shift+Q' },
        description: 'Capture precision region',
      },
      'capture-full-page': {
        suggested_key: { default: 'Alt+Shift+F' },
        description: 'Capture full page',
      },
      'open-studio': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Open P-Snap Studio',
      },
    },
    content_security_policy: {
      extension_pages:
        "script-src 'self'; object-src 'self'; base-uri 'self'; worker-src 'self'; connect-src 'self' data: blob:;",
    },
  },
});
