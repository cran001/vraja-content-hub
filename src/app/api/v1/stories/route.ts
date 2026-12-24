import { NextRequest, NextResponse } from 'next/server';
import { inTransaction } from '@/lib/db';
import { storyFeed } from '@/lib/stories';
import { failure } from '@/lib/api';
import { withRequestDedup } from '@/lib/requestDedup';
import { withRouteMetrics } from '@/lib/metrics';

export async function GET(req: NextRequest) {
  return withRouteMetrics('/api/v1/stories', async () => {
    try {
      // Reads only; coalesce identical in-flight requests so a burst does not stampede the DB.
      const result = await withRequestDedup(`v1:${req.nextUrl.pathname}?${req.nextUrl.searchParams}`, () => inTransaction(async () => storyFeed(req.nextUrl.searchParams)));
      const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
      if (result && !('bookId' in result)) { // feed (not detail)
        const feed = result as { cursor?: string | null; hasMore?: boolean; page?: number | null };
        if (feed.cursor) headers['X-Next-Cursor'] = String(feed.cursor);
        if (feed.cursor === null && feed.hasMore === false) headers['X-Last-Cursor'] = 'true';
        if (feed.page !== undefined && feed.page !== null) headers['X-Reconciliation'] = 'complete-only-after-all-pages';
      }
      return NextResponse.json(result, { headers });
    } catch (error) { return failure(error); }
  });
}
