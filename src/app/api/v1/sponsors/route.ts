import { NextRequest, NextResponse } from 'next/server';
import { publicMedia } from '@/lib/media';
import { failure } from '@/lib/api';
import { publicMediaResultHeaders } from '@/lib/cache';
import { withRequestDedup } from '@/lib/requestDedup';
import { withRouteMetrics } from '@/lib/metrics';

export async function GET(req: NextRequest) {
  return withRouteMetrics('/api/v1/sponsors', async () => {
    try {
      const result = await withRequestDedup(`v1:${req.nextUrl.pathname}?${req.nextUrl.searchParams}`, () =>
        publicMedia(req.nextUrl.searchParams, 'sponsor'),
      );
      return NextResponse.json(result.items, {
        headers: publicMediaResultHeaders(result, 'sponsors'),
      });
    } catch (error) { return failure(error); }
  });
}
