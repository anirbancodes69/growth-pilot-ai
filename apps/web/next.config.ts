import path from 'node:path';

import type { NextConfig } from 'next';

const repositoryRoot = path.join(import.meta.dirname, '../..');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  // Self-contained server bundle for the production image.
  output: 'standalone',
  outputFileTracingRoot: repositoryRoot,
  turbopack: { root: repositoryRoot },
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@growthpilot/config', '@growthpilot/contracts'],
  // The development server reads workspace packages from source, where TypeScript
  // imports name the `.js` file that the compiler will write. Only webpack can map
  // those names, so `next dev` runs with `--webpack`; builds use the compiled files.
  experimental: { extensionAlias: { '.js': ['.ts', '.tsx', '.js'] } },
  // Development is reached through the published loopback port.
  allowedDevOrigins: ['127.0.0.1'],
  headers: () => Promise.resolve([{ source: '/:path*', headers: securityHeaders }]),
};

export default config;
