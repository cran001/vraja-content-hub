import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';
import { checkRateLimit, getClientIP, rateLimitHeaders } from '@/lib/ratelimit';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Rate limit public API routes
  if (pathname.startsWith('/api/v1/')) {
    const ip = getClientIP(request);
    const limitResult = await checkRateLimit('api_v1', ip, 120, 60_000);
    if (!limitResult.success) {
      return new NextResponse(
        JSON.stringify({
          error: 'Rate limit exceeded',
          limit: limitResult.limit,
          reset: new Date(limitResult.reset).toISOString(),
        }),
        {
          status: 429,
          headers: {
            'content-type': 'application/json',
            ...rateLimitHeaders(limitResult),
          },
        },
      );
    }
    return NextResponse.next();
  }

  // Dashboard route protection - check for httpOnly cookie
  if (pathname.startsWith('/dashboard')) {
    const token = request.cookies.get('admin_token')?.value;

    if (!token) {
      return NextResponse.redirect(new URL('/', request.url));
    }

    const secretString = process.env.JWT_SECRET;
    if (!secretString) {
      throw new Error('JWT_SECRET is not defined in the environment variables.');
    }
    const secret = new TextEncoder().encode(secretString);

    try {
      await jwtVerify(token, secret, { algorithms: ['HS256'] });
      return NextResponse.next();
    } catch {
      const response = NextResponse.redirect(new URL('/', request.url));
      response.cookies.delete('admin_token');
      return response;
    }
  }

  // Admin API route protection - Bearer Authorization header only (CSRF protection)
  if (pathname.startsWith('/api/admin')) {
    const authHeader = request.headers.get('authorization');
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      return new NextResponse(
        JSON.stringify({ success: false, message: 'Authentication required.' }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      );
    }

    const secretString = process.env.JWT_SECRET;
    if (!secretString) {
      throw new Error('JWT_SECRET is not defined in the environment variables.');
    }
    const secret = new TextEncoder().encode(secretString);

    try {
      const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });

      const rateKey = typeof payload.userId === 'string' ? payload.userId : getClientIP(request);
      const limitResult = await checkRateLimit('api_admin', rateKey, 300, 60_000);
      if (!limitResult.success) {
        return new NextResponse(
          JSON.stringify({
            error: 'Rate limit exceeded',
            limit: limitResult.limit,
            reset: new Date(limitResult.reset).toISOString(),
          }),
          {
            status: 429,
            headers: {
              'content-type': 'application/json',
              ...rateLimitHeaders(limitResult),
            },
          },
        );
      }

      // Strip any client-spoofed identity headers and inject verified token claims.
      // Route handlers wrapped with withAdmin() still reload the live role from PostgreSQL.
      const requestHeaders = new Headers(request.headers);
      requestHeaders.delete('x-user-id');
      requestHeaders.delete('x-user-role');
      requestHeaders.delete('x-user-email');
      if (typeof payload.userId === 'string') {
        requestHeaders.set('x-user-id', payload.userId);
      }
      if (typeof payload.email === 'string') {
        requestHeaders.set('x-user-email', payload.email);
      }

      return NextResponse.next({ request: { headers: requestHeaders } });
    } catch {
      return new NextResponse(
        JSON.stringify({ success: false, message: 'Invalid token.' }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      );
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/api/admin/:path*', '/api/v1/:path*'],
};
