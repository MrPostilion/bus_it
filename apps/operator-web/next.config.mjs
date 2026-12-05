import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // App Hosting's adapter reads .next/standalone/.next/routes-manifest.json.
  output: 'standalone',
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@bus-it/ui', '@bus-it/api-client'],
  turbopack: { root: repoRoot },
  outputFileTracingRoot: repoRoot,
};

export default nextConfig;
