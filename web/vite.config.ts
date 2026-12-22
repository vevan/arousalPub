import vue from '@vitejs/plugin-vue'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vuetify from 'vite-plugin-vuetify'
import { visualizer } from 'rollup-plugin-visualizer'
// @ts-expect-error 仓库根 scripts 为 .mjs，供 Vite 与 run-dev 共用
import { loadDevConfig } from '../scripts/dev-config.mjs'

const { serverPort, webPort } = loadDevConfig()
const analyze = process.env.ANALYZE === '1' || process.env.ANALYZE === 'true'
const repoRoot = fileURLToPath(new URL('..', import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [
    vue(),
    vuetify({ autoImport: true }),
    analyze &&
      visualizer({
        filename: join(repoRoot, '.tmp', 'vite-bundle-stats.html'),
        gzipSize: true,
        brotliSize: true,
        open: false,
      }),
  ].filter(Boolean),
  build: {
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: 'vuetify',
              test: /node_modules[/\\]vuetify[/\\]/,
              priority: 50,
            },
            {
              name: 'virtua',
              test: /node_modules[/\\]virtua[/\\]/,
              priority: 45,
            },
            {
              name: 'vue-i18n',
              test: /node_modules[/\\](?:vue-i18n|@intlify)[/\\]/,
              priority: 40,
            },
            {
              name: 'vue-vendor',
              test: /node_modules[/\\](?:@vue|vue-router|pinia|vue)[/\\]/,
              priority: 35,
            },
            {
              name: 'marked',
              test: /node_modules[/\\]marked(?:-smartypants)?[/\\]/,
              priority: 30,
            },
            {
              name: 'codemirror',
              test: /node_modules[/\\](?:@codemirror|@lezer|@marijn|style-mod|w3c-keyname|crelt|codemirror-wrapped-line-indent)[/\\]|node_modules[/\\]@replit[/\\]codemirror-indentation-markers[/\\]/,
              priority: 25,
              maxSize: 400_000,
            },
            {
              name: 'jsoneditor-deps',
              test: /node_modules[/\\](?:ajv|lodash-es|jmespath|jsonpath-plus|jsonrepair|immutable-json-patch|json-source-map|vanilla-picker|memoize-one|natural-compare-lite|fast-deep-equal|fast-uri|json-schema-traverse|require-from-string)[/\\]|node_modules[/\\](?:@jsonquerylang|@fortawesome)[/\\]/,
              priority: 22,
              maxSize: 400_000,
            },
            {
              name: 'vanilla-jsoneditor',
              test: /node_modules[/\\]vanilla-jsoneditor[/\\]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  server: {
    host: true,
    port: webPort,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${serverPort}`, changeOrigin: true },
      '/health': { target: `http://127.0.0.1:${serverPort}`, changeOrigin: true },
    },
  },
  preview: {
    host: true,
    port: webPort,
    strictPort: true,
  },
})
