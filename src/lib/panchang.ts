import { isIsoDate, normaliseTime } from './datedEvents';

export interface PanchangEntryInput {
  panchangDate?: unknown;
  locationKey?: unknown;
  timezone?: unknown;
  tithi?: unknown;
  paksha?: unknown;
  nakshatra?: unknown;
  yoga?: unknown;
  karana?: unknown;
  sunrise?: unknown;
  sunset?: unknown;
  moonrise?: unknown;
  rahuKaal?: unknown;
  abhijitMuhurat?: unknown;
  vikramSamvat?: unknown;
  hinduMonth?: unknown;
  notes?: unknown;
  isActive?: unknown;
}

export interface PanchangEntryFields {
  panchangDate: string;
  locationKey: string;
  timezone: string;
  tithi: string;
  paksha: string | null;
  nakshatra: string | null;
  yoga: string | null;
  karana: string | null;
  sunrise: string | null;
  sunset: string | null;
  moonrise: string | null;
  rahuKaal: string | null;
  abhijitMuhurat: string | null;
  vikramSamvat: string | null;
  hinduMonth: string | null;
  notes: string | null;
  isActive: boolean;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

const LOCATION_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/i;

const trimOrNull = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

/** Validates one database-backed Panchang entry before inserting or updating. */
export function validatePanchangEntry(input: PanchangEntryInput): ValidationResult<PanchangEntryFields> {
  const errors: string[] = [];

  const panchangDate = trimOrNull(input.panchangDate);
  if (!panchangDate) errors.push('Panchang date is required.');
  else if (!isIsoDate(panchangDate)) errors.push('Panchang date must be a real YYYY-MM-DD date.');

  const rawLocation = trimOrNull(input.locationKey) ?? 'global';
  if (rawLocation.length > 100 || !LOCATION_KEY_PATTERN.test(rawLocation)) {
    errors.push('Location key must use letters, digits, hyphens or underscores (up to 100 chars).');
  }

  const timezone = trimOrNull(input.timezone) ?? 'Asia/Kolkata';
  if (timezone.length > 100) {
    errors.push('Timezone must be 100 characters or fewer.');
  } else {
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
    } catch {
      errors.push('Timezone must be a valid IANA timezone (e.g. Asia/Kolkata).');
    }
  }

  const tithi = trimOrNull(input.tithi);
  if (!tithi) errors.push('Tithi is required.');
  else if (tithi.length > 255) errors.push('Tithi must be 255 characters or fewer.');

  const checkOptionalText = (val: unknown, label: string, max: number): string | null => {
    const cleaned = trimOrNull(val);
    if (cleaned && cleaned.length > max) {
      errors.push(`${label} must be ${max} characters or fewer.`);
    }
    return cleaned;
  };

  const paksha = checkOptionalText(input.paksha, 'Paksha', 50);
  const nakshatra = checkOptionalText(input.nakshatra, 'Nakshatra', 255);
  const yoga = checkOptionalText(input.yoga, 'Yoga', 255);
  const karana = checkOptionalText(input.karana, 'Karana', 255);
  const rahuKaal = checkOptionalText(input.rahuKaal, 'Rahu Kaal', 100);
  const abhijitMuhurat = checkOptionalText(input.abhijitMuhurat, 'Abhijit Muhurat', 100);
  const vikramSamvat = checkOptionalText(input.vikramSamvat, 'Vikram Samvat', 50);
  const hinduMonth = checkOptionalText(input.hinduMonth, 'Hindu month', 100);
  const notes = checkOptionalText(input.notes, 'Notes', 5000);

  const checkTime = (val: unknown, label: string): string | null => {
    const raw = trimOrNull(val);
    if (!raw) return null;
    const parsed = normaliseTime(raw);
    if (!parsed) {
      errors.push(`${label} must be a 24-hour HH:mm time.`);
      return null;
    }
    return parsed;
  };

  const sunrise = checkTime(input.sunrise, 'Sunrise');
  const sunset = checkTime(input.sunset, 'Sunset');
  const moonrise = checkTime(input.moonrise, 'Moonrise');

  let isActive = true;
  if (input.isActive !== undefined) {
    if (typeof input.isActive === 'boolean') isActive = input.isActive;
    else if (input.isActive === 'true' || input.isActive === 'false') isActive = input.isActive === 'true';
    else errors.push('Visibility (is_active) must be boolean.');
  }

  if (errors.length > 0 || !panchangDate || !tithi) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      panchangDate,
      locationKey: rawLocation.toLowerCase(),
      timezone,
      tithi,
      paksha,
      nakshatra,
      yoga,
      karana,
      sunrise,
      sunset,
      moonrise,
      rahuKaal,
      abhijitMuhurat,
      vikramSamvat,
      hinduMonth,
      notes,
      isActive,
    },
  };
}
