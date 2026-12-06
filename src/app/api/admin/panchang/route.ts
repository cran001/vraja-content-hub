import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { query } from '@/lib/db';
import { ApiError, failure, uuid } from '@/lib/api';
import { isIsoDate } from '@/lib/datedEvents';
import { validatePanchangEntry, type PanchangEntryInput } from '@/lib/panchang';

const SELECT_COLUMNS = `
  id,
  to_char(panchang_date, 'YYYY-MM-DD') AS panchang_date,
  location_key,
  timezone,
  tithi,
  paksha,
  nakshatra,
  yoga,
  karana,
  to_char(sunrise, 'HH24:MI') AS sunrise,
  to_char(sunset, 'HH24:MI') AS sunset,
  to_char(moonrise, 'HH24:MI') AS moonrise,
  rahu_kaal,
  abhijit_muhurat,
  vikram_samvat,
  hindu_month,
  notes,
  is_active,
  created_at,
  updated_at
`;

function inputFromJson(body: Record<string, unknown>): PanchangEntryInput {
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      if (body[key] !== undefined) return body[key];
    }
    return undefined;
  };
  return {
    panchangDate: pick('panchang_date', 'panchangDate', 'date'),
    locationKey: pick('location_key', 'locationKey'),
    timezone: pick('timezone'),
    tithi: pick('tithi'),
    paksha: pick('paksha'),
    nakshatra: pick('nakshatra'),
    yoga: pick('yoga'),
    karana: pick('karana'),
    sunrise: pick('sunrise'),
    sunset: pick('sunset'),
    moonrise: pick('moonrise'),
    rahuKaal: pick('rahu_kaal', 'rahuKaal'),
    abhijitMuhurat: pick('abhijit_muhurat', 'abhijitMuhurat'),
    vikramSamvat: pick('vikram_samvat', 'vikramSamvat'),
    hinduMonth: pick('hindu_month', 'hinduMonth'),
    notes: pick('notes'),
    isActive: pick('is_active', 'isActive'),
  };
}

function panchangError(error: unknown) {
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
    return NextResponse.json(
      { message: 'A Panchang entry already exists for this date and location key.' },
      { status: 409 },
    );
  }
  return failure(error);
}

export const GET = withAdmin(async (req: NextRequest) => {
  try {
    const params = req.nextUrl.searchParams;
    const from = params.get('from');
    const to = params.get('to');
    const locationKey = params.get('location_key')?.trim() || null;

    if (from && !isIsoDate(from)) throw new ApiError(400, 'from must be a valid YYYY-MM-DD date.');
    if (to && !isIsoDate(to)) throw new ApiError(400, 'to must be a valid YYYY-MM-DD date.');
    if (from && to && to < from) throw new ApiError(400, 'to date must be on or after from date.');

    const { rows } = await query(
      `SELECT ${SELECT_COLUMNS}
       FROM panchang_entries
       WHERE ($1::date IS NULL OR panchang_date >= $1::date)
         AND ($2::date IS NULL OR panchang_date <= $2::date)
         AND ($3::text IS NULL OR location_key = lower($3))
       ORDER BY panchang_date DESC, location_key ASC, id ASC`,
      [from || null, to || null, locationKey],
    );

    return NextResponse.json({ items: rows });
  } catch (error) {
    return failure(error);
  }
});

export const POST = withAdmin(async (req: NextRequest) => {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const validated = validatePanchangEntry(inputFromJson(body));
    if (!validated.ok) {
      throw new ApiError(400, validated.errors[0], validated.errors);
    }
    const v = validated.value;
    const actor = req.headers.get('x-user-id') ?? null;

    const { rows } = await query(
      `INSERT INTO panchang_entries
         (panchang_date, location_key, timezone, tithi, paksha, nakshatra, yoga, karana,
          sunrise, sunset, moonrise, rahu_kaal, abhijit_muhurat, vikram_samvat, hindu_month,
          notes, is_active, author_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING ${SELECT_COLUMNS}`,
      [
        v.panchangDate, v.locationKey, v.timezone, v.tithi, v.paksha, v.nakshatra, v.yoga,
        v.karana, v.sunrise, v.sunset, v.moonrise, v.rahuKaal, v.abhijitMuhurat,
        v.vikramSamvat, v.hinduMonth, v.notes, v.isActive, actor,
      ],
    );

    return NextResponse.json(rows[0], { status: 201 });
  } catch (error) {
    return panchangError(error);
  }
});

export const PUT = withAdmin(async (req: NextRequest) => {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const id = uuid(body.id);

    const keys = Object.keys(body).filter(k => k !== 'id');
    if (keys.length === 1 && ['is_active', 'isActive'].includes(keys[0])) {
      const rawFlag = body[keys[0]];
      if (typeof rawFlag !== 'boolean') {
        throw new ApiError(400, 'Visibility must be boolean.');
      }
      const toggled = await query(
        `UPDATE panchang_entries SET is_active = $1, updated_at = current_timestamp
         WHERE id = $2 RETURNING ${SELECT_COLUMNS}`,
        [rawFlag, id],
      );
      if (!toggled.rows.length) throw new ApiError(404, 'Panchang entry not found.');
      return NextResponse.json(toggled.rows[0]);
    }

    const validated = validatePanchangEntry(inputFromJson(body));
    if (!validated.ok) {
      throw new ApiError(400, validated.errors[0], validated.errors);
    }
    const v = validated.value;

    const { rows } = await query(
      `UPDATE panchang_entries SET
         panchang_date = $1, location_key = $2, timezone = $3, tithi = $4, paksha = $5,
         nakshatra = $6, yoga = $7, karana = $8, sunrise = $9, sunset = $10,
         moonrise = $11, rahu_kaal = $12, abhijit_muhurat = $13, vikram_samvat = $14,
         hindu_month = $15, notes = $16, is_active = $17, updated_at = current_timestamp
       WHERE id = $18
       RETURNING ${SELECT_COLUMNS}`,
      [
        v.panchangDate, v.locationKey, v.timezone, v.tithi, v.paksha, v.nakshatra, v.yoga,
        v.karana, v.sunrise, v.sunset, v.moonrise, v.rahuKaal, v.abhijitMuhurat,
        v.vikramSamvat, v.hinduMonth, v.notes, v.isActive, id,
      ],
    );

    if (!rows.length) throw new ApiError(404, 'Panchang entry not found.');
    return NextResponse.json(rows[0]);
  } catch (error) {
    return panchangError(error);
  }
});

export const DELETE = withAdmin(async (req: NextRequest) => {
  try {
    const id = uuid(req.nextUrl.searchParams.get('id'));
    const confirm = req.nextUrl.searchParams.get('confirm');
    if (confirm !== null && confirm !== id) {
      throw new ApiError(409, 'Confirmation id mismatch.');
    }
    const result = await query('DELETE FROM panchang_entries WHERE id = $1 RETURNING id', [id]);
    if (!result.rows.length) throw new ApiError(404, 'Panchang entry not found.');
    return NextResponse.json({ message: 'Panchang entry deleted.' });
  } catch (error) {
    return failure(error);
  }
});
