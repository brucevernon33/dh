import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/api/',
        '/admin',
        '/home',
        '/profile',
        '/security',
        '/organisations',
        '/needs',
        '/referrals',
        '/plan',
        '/payments',
        '/earnings',
        '/checkout/',
        '/r/',
        '/consent/',
      ],
    },
  };
}
