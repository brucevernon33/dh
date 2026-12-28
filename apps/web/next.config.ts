import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import type { NextConfig } from 'next';

// Next.js does not read the .env file of the repository. The web server needs only this value.
const rootEnv = new URL('../../.env', import.meta.url);
if (process.env.NODE_ENV === 'development' && !process.env.API_URL && existsSync(rootEnv)) {
  const { API_URL } = parseEnv(readFileSync(rootEnv, 'utf8'));
  if (API_URL) process.env.API_URL = API_URL;
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  typedRoutes: false,
  // The Docker image needs a folder with its own packages.
  ...(process.env.NEXT_STANDALONE && {
    output: 'standalone',
    outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  }),
  // These packages supply TypeScript source files.
  transpilePackages: ['@dh/ui', '@dh/api'],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        // A reset link contains a token. Do not send the address to other sites.
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        {
          key: 'Permissions-Policy',
          value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      ],
    },
  ],
};

export default nextConfig;
