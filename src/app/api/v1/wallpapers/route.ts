import { NextRequest, NextResponse } from 'next/server';
import { publicMedia } from '@/lib/media';
import { failure } from '@/lib/api';
import { publicMediaResultHeaders } from '@/lib/cache';
import { withRequestDedup } from '@/lib/requestDedup';
import { withRouteMetrics } from '@/lib/metrics';

export async function GET(req: NextRequest) {
  return withRouteMetrics('/api/v1/wallpapers', async () => {
    try {
      // Coalesce identical in-flight requests so a cache-expiry burst does not stampede the DB.
      const result = await withRequestDedup(`v1:${req.nextUrl.pathname}?${req.nextUrl.searchParams}`, () =>
        publicMedia(req.nextUrl.searchParams),
      );
      return NextResponse.json(result.items, {
        headers: publicMediaResultHeaders(result, 'wallpapers'),
      });
    } catch (error) { return failure(error); }
  });
}
