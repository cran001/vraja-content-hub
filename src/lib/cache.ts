import { revalidatePath } from 'next/cache';

export type PublicCacheKind = 'wallpapers' | 'darshan' | 'events' | 'sponsors' | 'categories';

/** Seconds remaining until the next midnight in Asia/Kolkata (IST, UTC+05:30). */
function secondsUntilIndiaMidnight(): number {
  const now = Date.now();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istMs = now + istOffsetMs;
  const msIntoDay = ((istMs % 86_400_000) + 86_400_000) % 86_400_000;
  const remainingSec = Math.floor((86_400_000 - msIntoDay) / 1000);
  return Math.max(60, Math.min(86_400, remainingSec));
}

export function publicCacheHeaders(kind: PublicCacheKind): Record<string, string> {
  let directive: string;
  switch (kind) {
    case 'darshan':
      directive = `public, s-maxage=${secondsUntilIndiaMidnight()}, stale-while-revalidate=3600`;
      break;
    case 'events':
      directive = 'public, s-maxage=3600, stale-while-revalidate=43200';
      break;
    case 'wallpapers':
    case 'sponsors':
    case 'categories':
    default:
      directive = 'public, s-maxage=3600, stale-while-revalidate=86400';
      break;
  }

  return {
    'Cache-Control': directive,
    'CDN-Cache-Control': directive,
    'Vercel-CDN-Cache-Control': directive,
  };
}

/** Safely invalidates public media/category API caches when running inside Next.js. */
export function invalidatePublicMediaCache(): void {
  const paths = [
    '/api/v1/wallpapers',
    '/api/v1/darshan',
    '/api/v1/events',
    '/api/v1/sponsors',
    '/api/v1/wallpaper-categories',
  ];
  for (const path of paths) {
    try {
      revalidatePath(path);
    } catch {
      // Outside Next.js request/cache context (e.g. unit/integration test harness)
    }
  }
}
