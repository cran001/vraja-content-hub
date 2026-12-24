import { NextRequest, NextResponse } from 'next/server';
import * as panchang from '@/lib/panchangClient';

// ---------------------------------------------------------------------------
// Public Panchang endpoint for mobile apps (Android / iOS)
// GET /api/v1/panchang?mode=day&date=2025-12-18&place=Vrindavan
// GET /api/v1/panchang?mode=year&year=2025&place=Vrindavan
// ---------------------------------------------------------------------------

const MAX_DATE_LENGTH = 20;
const MAX_PLACE_LENGTH = 100;
const MAX_TZ_LENGTH = 100;
const MAX_YEAR_DIGITS = 10;

function parseFloatSafe(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseIntSafe(value: string | undefined, maxDigits: number): number | undefined {
  if (!value) return undefined;
  if (value.length > maxDigits) return undefined;
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();

  try {
    const params = request.nextUrl.searchParams;
    const mode = params.get('mode') || 'day';
    const date = params.get('date')?.trim();
    const year = params.get('year')?.trim();
    const place = params.get('place')?.trim() || undefined;
    const lat = parseFloatSafe(params.get('lat'));
    const lon = parseFloatSafe(params.get('lon'));
    const elevation = parseFloatSafe(params.get('elevation'));
    const tz = params.get('tz')?.trim() || undefined;

    // Input validation
    if (place && place.length > MAX_PLACE_LENGTH) {
      return NextResponse.json(
        { error: 'Place name too long', maxLength: MAX_PLACE_LENGTH },
        { status: 400 }
      );
    }

    if (tz && tz.length > MAX_TZ_LENGTH) {
      return NextResponse.json(
        { error: 'Timezone too long', maxLength: MAX_TZ_LENGTH },
        { status: 400 }
      );
    }

    // Check if service is configured
    if (!panchang.isServiceConfigured()) {
      return NextResponse.json(
        {
          available: false,
          reason: 'Panchang service is not configured on the server.',
          mode,
        },
        { status: 503 }
      );
    }

    let result;
    if (mode === 'year') {
      const parsedYear = parseIntSafe(year, MAX_YEAR_DIGITS);
      if (!parsedYear || parsedYear < 1900 || parsedYear > 2100) {
        return NextResponse.json(
          { error: 'Valid year parameter required for year mode (1900-2100)' },
          { status: 400 }
        );
      }
      result = await panchang.getCalendar({ year: parsedYear, place, lat, lon, elevation, tz });
    } else if (mode === 'day') {
      if (!date || date.length > MAX_DATE_LENGTH) {
        return NextResponse.json(
          { error: 'Valid date parameter required for day mode (YYYY-MM-DD)' },
          { status: 400 }
        );
      }
      result = await panchang.getDay({ date, place, lat, lon, elevation, tz });
    } else {
      return NextResponse.json(
        { error: `Unsupported mode: ${mode}. Use 'day' or 'year'.` },
        { status: 400 }
      );
    }

    if (!result.success) {
      return NextResponse.json(
        {
          available: false,
          error: result.error || 'Panchang service unavailable',
          mode,
          durationMs: Date.now() - startTime,
        },
        { status: 502 }
      );
    }

    const data = result.data;
    const observances = panchang.extractApprovedObservances(data);
    const events = panchang.extractApprovedEvents(data);

    // For day mode, enrich with tithi, nakshatra, yoga, karana, sunrise, sunset
    let dayDetails: Record<string, unknown> | undefined;
    if (mode === 'day') {
      const resolution = data as panchang.DayResolution;
      const dayData = resolution.data;
      dayDetails = {
        date: dayData?.date,
        tithi: dayData?.tithi
          ? {
              name: dayData.tithi.name,
              nameHi: dayData.tithi.nameHi,
              number: dayData.tithi.number,
              percentage: dayData.tithi.percentage,
              endTime: dayData.tithi.endTime,
            }
          : null,
        nakshatra: dayData?.nakshatra
          ? {
              name: dayData.nakshatra.name,
              nameHi: dayData.nakshatra.nameHi,
              endTime: dayData.nakshatra.endTime,
            }
          : null,
        yoga: dayData?.yoga
          ? {
              name: dayData.yoga.name,
              nameHi: dayData.yoga.nameHi,
              endTime: dayData.yoga.endTime,
            }
          : null,
        karana: dayData?.karana
          ? {
              name: dayData.karana?.name,
              nameHi: dayData.karana?.nameHi,
              number: dayData.karana?.number,
            }
          : null,
        sunrise: dayData?.sunrise,
        sunset: dayData?.sunset,
        paranaWindow: dayData?.paranaWindow
          ? {
              date: dayData.paranaWindow.date,
              start: dayData.paranaWindow.start,
              end: dayData.paranaWindow.end,
              paranaType: dayData.paranaWindow.paranaType,
            }
          : null,
      };
    }

    return NextResponse.json({
      available: true,
      mode,
      observances: observances ?? [],
      events: events ?? [],
      dayDetails,
      durationMs: Date.now() - startTime,
    });
  } catch (error) {
    console.error('Public Panchang endpoint error:', error);
    return NextResponse.json(
      {
        available: false,
        error: 'Internal server error',
        mode: request.nextUrl.searchParams.get('mode') || 'day',
      },
      { status: 500 }
    );
  }
}
