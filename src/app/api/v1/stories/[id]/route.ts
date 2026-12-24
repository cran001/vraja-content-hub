import { NextRequest, NextResponse } from 'next/server';
import { inTransaction } from '@/lib/db';
import { storyFeed } from '@/lib/stories';
import { failure } from '@/lib/api';
import { withRouteMetrics } from '@/lib/metrics';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRouteMetrics('/api/v1/stories/[id]', async () => {
    try {
      const { id } = await params;
      return await inTransaction(async () => NextResponse.json(await storyFeed(req.nextUrl.searchParams, id), { headers: { 'Cache-Control': 'no-store' } }));
    } catch (error) { return failure(error); }
  });
}
