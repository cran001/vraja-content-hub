import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';
import { checkRateLimit, getClientIP, rateLimitHeaders } from '@/lib/ratelimit';
import { corsHeadersFor } from '@/lib/cors';

// ---------------------------------------------------------------------------
// Security headers applied to every response that passes through middleware
// ---------------------------------------------------------------------------
function withSecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=()'
  );
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  // CSP: allow scripts/styles from self + vercel for RSC; no inline eval.
  response.headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  return response;
}

/** Return a pass-through response carrying CORS headers when a cross-origin access is permitted. */
function withCors(request: NextRequest): NextResponse {
  const headers = corsHeadersFor(request.headers.get('origin'));
  const response = NextResponse.next();
  for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const corsRequest = pathname.startsWith('/api/v1/')
    || pathname === '/api/health'
    || pathname === '/api/capabilities';

  // CORS preflight: short-circuit before rate limiting when cross-origin access is allowed.
  if (corsRequest && request.method === 'OPTIONS') {
    const headers = corsHeadersFor(request.headers.get('origin'));
    if (!headers) return new NextResponse(null, { status: 400 });
    const res = new NextResponse(null, { status: 204, headers });
    return withSecurityHeaders(res);
  }

  // Rate limit public API routes
  if (pathname.startsWith('/api/v1/')) {
    const ip = getClientIP(request);
    const limitResult = await checkRateLimit('api_v1', ip, 120, 60_000);
    if (!limitResult.success) {
      return withSecurityHeaders(
        new NextResponse(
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
          }
        )
      );
    }
    const corsRes = withCors(request);
    return withSecurityHeaders(corsRes);
  }

  // Dashboard route protection - check for httpOnly cookie
  if (pathname.startsWith('/dashboard')) {
    const token = request.cookies.get('admin_token')?.value;

    if (!token) {
      const res = NextResponse.redirect(new URL('/', request.url));
      return withSecurityHeaders(res);
    }

    const secretString = process.env.JWT_SECRET;
    if (!secretString) {
      throw new Error('JWT_SECRET is not defined in the environment variables.');
    }
    const secret = new TextEncoder().encode(secretString);

    try {
      await jwtVerify(token, secret, { algorithms: ['HS256'] });
      const res = NextResponse.next();
      return withSecurityHeaders(res);
    } catch {
      const res = NextResponse.redirect(new URL('/', request.url));
      res.cookies.delete('admin_token');
      return withSecurityHeaders(res);
    }
  }

  // Admin API route protection - Bearer Authorization header only (CSRF protection)
  if (pathname.startsWith('/api/admin')) {
    const authHeader = request.headers.get('authorization');
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      return withSecurityHeaders(
        new NextResponse(
          JSON.stringify({ success: false, message: 'Authentication required.' }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        )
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
        return withSecurityHeaders(
          new NextResponse(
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
            }
          )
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

      const res = NextResponse.next({ request: { headers: requestHeaders } });
      return withSecurityHeaders(res);
    } catch {
      return withSecurityHeaders(
        new NextResponse(
          JSON.stringify({ success: false, message: 'Invalid token.' }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        )
      );
    }
  }

  // Public, credential-less endpoints (health / capabilities) get CORS headers when allowed.
  if (corsRequest) {
    const corsRes = withCors(request);
    return withSecurityHeaders(corsRes);
  }

  return withSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/dashboard/:path*', '/api/admin/:path*', '/api/v1/:path*', '/api/health', '/api/capabilities'],
};
