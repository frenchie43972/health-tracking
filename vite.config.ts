/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Browser-enforced allowlist: the app may only talk to itself, Anthropic, and USDA FDC.
// Production only. Vite's dev server needs inline scripts/styles for HMR.
const CSP = [
  "default-src 'self'",
  "connect-src 'self' https://api.anthropic.com https://api.nal.usda.gov",
  "img-src 'self' data: blob:",
  "style-src 'self'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'self'",
].join('; ')

const cspPlugin = (): Plugin => ({
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
      injectTo: 'head-prepend',
    },
  ],
})

// GitHub Pages serves the site from /<repo-name>/. The deploy workflow passes
// --base=/<repo-name>/ so the repo can be renamed without touching this file.
export default defineConfig({
  plugins: [react(), cspPlugin()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
})
