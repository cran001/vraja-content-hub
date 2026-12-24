import { NextRequest, NextResponse } from 'next/server';
import { publicMedia } from '@/lib/media';
import { failure } from '@/lib/api';
import { publicMediaResultHeaders } from '@/lib/cache';
import { withRequestDedup } from '@/lib/requestDedup';
import { withRouteMetrics } from '@/lib/metrics';

export async function GET(req: NextRequest) {
  return withRouteMetrics('/api/v1/darshan', async () => {
    try {
      const result = await withRequestDedup(`v1:${req.nextUrl.pathname}?${req.nextUrl.searchParams}`, () =>
        publicMedia(req.nextUrl.searchParams, 'darshan'),
      );
      return NextResponse.json({ date: result.day, timezone: 'Asia/Kolkata', items: result.items }, {
        headers: publicMediaResultHeaders(result, 'darshan'),
      });
    } catch (error) { return failure(error); }
  });
}
