import { query } from '@/lib/db';
import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { checkRateLimit, getClientIP, rateLimitHeaders } from '@/lib/ratelimit';

// Precomputed valid bcrypt hash (cost 10) used when an account does not exist so
// login response timing remains constant and prevents email enumeration.
const DUMMY_PASSWORD_HASH = '$2b$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi';

export async function POST(req: Request) {
  try {
    const ip = getClientIP(req);
    const limitResult = await checkRateLimit('login', ip, 10, 15 * 60_000);
    if (!limitResult.success) {
      return NextResponse.json(
        {
          message: 'Too many login attempts. Please try again later.',
          retryAfter: new Date(limitResult.reset).toISOString(),
        },
        {
          status: 429,
          headers: rateLimitHeaders(limitResult),
        },
      );
    }

    // 1. Get email and password from the request body
    const { email, password } = await req.json();

    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || email.length > 255 || password.length > 1024) {
      return NextResponse.json({ message: 'Email and password are required.' }, { status: 400 });
    }

    // 2. Look up user and always perform constant-time bcrypt comparison
    const userResult = await query('SELECT * FROM admins WHERE email = $1', [email]);
    const user = userResult.rows[0] ?? null;
    const hashToCompare = typeof user?.password_hash === 'string' ? user.password_hash : DUMMY_PASSWORD_HASH;
    const passwordsMatch = await bcrypt.compare(password, hashToCompare);

    if (!user || !passwordsMatch) {
      return NextResponse.json({ message: 'Invalid credentials.' }, { status: 401 });
    }

    if (!['super_admin', 'community_admin'].includes(user.role)) {
      return NextResponse.json({ message: 'Account has no valid role.' }, { status: 403 });
    }

    // 3. Check for the JWT secret
    if (!process.env.JWT_SECRET) {
      throw new Error('JWT_SECRET is not defined in the environment variables.');
    }

    // 4. Create the JWT
    const token = jwt.sign(
      { userId: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '1h' },
    );

    // 5. Return the token and user info
    const response = NextResponse.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    }, { status: 200 });

    // Set httpOnly cookie for /dashboard SSR navigation (never used by /api/admin/*)
    response.cookies.set('admin_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 3600,
      secure: process.env.NODE_ENV === 'production',
    });

    return response;
  } catch {
    return NextResponse.json({ message: 'An internal server error occurred.' }, { status: 500 });
  }
}
