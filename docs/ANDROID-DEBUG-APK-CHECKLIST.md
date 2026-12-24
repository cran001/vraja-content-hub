# Android Debug APK — Preparation Checklist

**Target repo:** `D:\download\vrajarealm-android-app-main (1)\vrajarealm-android-app-main`
**Hub contract source:** `vraja-content-hub/docs/API-CONTRACT.md` and `docs/context-proposed/android-contract.md`

---

## Step 1 — Centralize Hub API Base URL (ticket: replace hard-coded URLs)

The spec identifies two files with hard-coded Hub URLs that must be replaced with a single injected config:

| File | Line | Current problem |
|---|---|---|
| `di/NetworkModule.kt` | 21 | Separate hard-coded Hub URL |
| `data/remote/WallpaperRemoteDataSource.kt` | 30 | Separate hard-coded Hub URL |

**Change:** Replace both with one `BuildConfig.HUB_BASE_URL` (or a `@Singleton` `HubConfig` class).

```kotlin
// app/build.gradle (inside android { defaultConfig { ... } }):
buildConfigField "String", "HUB_BASE_URL", "\"https://your-staging-hub.vercel.app\""

// For release builds, override in signing config or CI:
//   -Dhub.base.url=https://prod-hub.vercel.app
```

```kotlin
// Usage in any data source:
val baseUrl = BuildConfig.HUB_BASE_URL
```

**Rule:** Debug builds point at staging. Release builds must be injected at build time — never ship a hard-coded debug URL in release.

---

## Step 2 — Add Debug Build Type (if not present)

```gradle
// app/build.gradle
android {
    buildTypes {
        debug {
            applicationIdSuffix ".debug"
            versionNameSuffix "-debug"
            buildConfigField "String", "HUB_BASE_URL",
                "\"https://your-staging-hub.vercel.app\""
            resValue "string", "app_name", "Vraja Debug"
        }
        release {
            // HUB_BASE_URL injected from CI/env — never hard-coded
            minify = true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
}
```

Build the debug APK:
```bash
cd D:\download\vrajarealm-android-app-main (1)\vrajarealm-android-app-main
./gradlew assembleDebug
# Output: app/build/outputs/apk/debug/app-debug.apk
```

---

## Step 3 — Fix Scripture Canto Unique Index (ticket: atomic canto migration)

The spec says the current unique index on `(scriptureId, chapterNum, verseNum)` omits canto, which collapses distinct canto records.

**In `data/local/dao/ScriptureDao.kt`:**

```kotlin
// BEFORE (broken — canto omitted):
@Entity(
    tableName = "scripture_verses",
    indices = [
        Index(value = ["scriptureId", "chapterNum", "verseNum"], unique = true)
    ]
)

// AFTER — canto-aware unique index:
@Entity(
    tableName = "scripture_verses",
    indices = [
        Index(value = ["scriptureId", "cantoIdentity", "chapterNum", "verseNum"], unique = true)
    ]
)
```

Add a Room migration in `data/local/AppDatabase.kt`:

```kotlin
val MIGRATION_1_2 = object : Migration(1, 2) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE scripture_verses ADD COLUMN cantoIdentity INTEGER NOT NULL DEFAULT 0")
        // Rebuild unique index with canto
        db.execSQL("CREATE UNIQUE INDEX idx_scripture_verses_unique ON scripture_verses (scriptureId, cantoIdentity, chapterNum, verseNum)")
        // Backfill: if cantoNum is not null, use it; else 0
        db.execSQL("UPDATE scripture_verses SET cantoIdentity = COALESCE(cantoNum, 0) WHERE cantoIdentity = 0")
    }
}
```

**Before enabling downloads:** seed two cantos with chapter 1/verse 1, attach separate bookmarks/progress, download a correction to only canto 2, assert both rows/IDs survive with correct independent text.

---

## Step 4 — Extend ApiWallpaper Model (ticket: preserve all Hub metadata)

Current `ApiWallpaper` likely omits many Hub fields. The spec requires these additions:

```kotlin
data class ApiWallpaper(
    val id: String,
    val name: String,
    val content_type: String,           // "wallpaper" | "darshan" | "event" | "sponsor"
    val category_id: String?,
    val category_name: String?,
    val publication_state: String,
    val is_active: Boolean,
    val visible_date: String?,
    val expires_on: String?,
    val locale: String,
    val description: String?,            // NEW — do not manufacture from name
    val deity: String?,                  // NEW
    val temple: String?,                 // NEW
    val location: String?,               // NEW
    val credit: String?,                 // NEW
    val source_name: String?,            // NEW
    val source_url: String?,             // NEW
    val provenance: String?,             // NEW
    val rights_status: String?,          // NEW — "unknown" | "licensed" | "public_domain" | "original"
    val alt_text: String?,               // NEW
    val image_width: Int?,
    val image_height: Int?,
    val crop: String?,                   // NEW — JSON: {x, y, width, height} fractions
    val placement_eligibility: List<String> // NEW — ["wallpaper"] or ["sponsor"]
)
```

**Critical:** Stop manufacturing `description` from `name`. If the Hub returns `description: null`, display nothing — not the title.

---

## Step 5 — Separate Content-Type Consumers

The spec says sponsors, darshan, and festival events must NOT enter devotional rotations.

**Add three separate repository/DAO consumers:**

| Consumer | Endpoint | Placement |
|---|---|---|
| `WallpaperRepository` | `/api/v1/wallpapers` | Devotional wallpaper rotation |
| `DarshanRepository` | `/api/v1/darshan?date=` | Darshan screen/widget |
| `SponsorRepository` | `/api/v1/sponsors` | Sponsor placement (explicit, disclosed) |
| `EventArtworkRepository` | `/api/v1/events?date=` | Festival artwork (distinct from calendar) |

Sponsor items have `placement_eligibility: ["sponsor"]`. Do NOT merge them into wallpaper/Darshan/Katha feeds.

---

## Step 6 — Cache Key Contract

```kotlin
// Cache key must include ALL of:
//   - endpoint ("wallpapers" | "darshan" | "events" | "sponsors")
//   - date (Asia/Kolkata YYYY-MM-DD)
//   - content_type or category_id
//   - page + limit OR cursor
//   - environment (so staging/prod don't share cache)

fun cacheKey(
    endpoint: String,
    date: String,
    typeOrCategory: String?,
    page: Int?,
    limit: Int?,
    cursor: String?,
    environment: String
): String = listOfNotNull(
    endpoint, date, typeOrCategory, page?.toString(), limit?.toString(), cursor, environment
).joinToString("|")
```

**Revalidate at:** India midnight, app foreground, manual refresh.

---

## Step 7 — Daily Verse — Language Fallback Chain

```kotlin
// Request with BCP-47 locale. Server returns:
//   - requested locale (if available)
//   - base language (if requested unavailable)
//   - English (final fallback)
//
// Response fields:
//   selectedLocale: String   // what the server actually returned
//   fallback: Boolean        // true when not the requested locale
//   contentRevision: Int     // verse source changed
//   assignmentRevision: Int  // frozen assignment changed

// When assignmentRevision increments → refresh the cached day.
// When only contentRevision increments → update verse text, keep assignment.
```

**Rule:** "Hindi" means Hindi. Never label English text as Hindi. `locale: "hi"` and `locale: "hi-IN"` are independent cache entries.

---

## Step 8 — Failure Semantics (must be distinct in the UI layer)

```kotlin
sealed class HubResult<out T> {
    data class Success<T>(val data: T) : HubResult<T>()
    data class EmptyScope(val scope: String) : HubResult<Nothing>()      // 200, no content
    data class Unavailable(val id: String) : HubResult<Nothing>()        // 404 detail
    data class TransportError(val cause: Throwable) : HubResult<Nothing>() // network
    data class HttpError(val code: Int, val body: String) : HubResult<Nothing>()
    data class SchemaError(val detail: String) : HubResult<Nothing>()    // HTML/malformed
}
```

**Critical rules:**
- Failed calls must NOT clear Room or advance `lastSyncTimestamp`.
- Empty 200 means genuinely no content — do not treat it as an error.
- 404 for a detail means "unavailable" — do not delete bookmarks or personal state.
- Partial pagination never authorizes deletion — need full snapshot before removing old data.

---

## Step 9 — Quotes — Visibility + Source Attribution

```kotlin
// Add to QuoteRepository:
// 1. Fetch /quotes/selection?date=YYYY-MM-DD&locale=xx
// 2. Cache by (environment, indiaDate, requestedLocale)
// 3. Respect user's local quote-visibility setting at ALL times:
//    - preview widget
//    - worker/periodic refresh
//    - lock-screen rendering
//    - wallpaper rendering
// 4. On failure → use bundled fallback (still respects visibility)
// 5. Attribution rules:
//    - exact_quote → show as quote with attribution
//    - translated_scripture → show as scripture translation, NOT as original verse
//    - original_reflection → show as editorial prose, NOT as scripture
```

---

## Step 10 — Build Verification Before APK

```bash
# In the Android project root:
./gradlew clean assembleDebug

# Unit tests:
./gradlew testDebugUnitTest

# Room migration test (if present):
./gradlew testDebugUnitTest --tests "*ScriptureDao*"

# If lint is configured:
./gradlew lintDebug
```

Install the debug APK on a connected device or emulator:
```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

---

## Open Product Decisions (blocking full integration, NOT the debug APK)

These are not code blockers for building a debug APK, but they must be resolved before claiming "connected to Hub":

1. **Approved staging Hub hostname** — what URL does the debug build point at?
2. **Darshan/festival/sponsor placements** — product team must approve which screens show which content type.
3. **Verified scripture translations** — no Hindi material should be bundled until reviewed.
4. **Scope-key registry** — agreed keys for tradition/region/location filtering.

You can build and install the debug APK with just Steps 1–3 above (URL config + canto index fix). The remaining steps are feature completeness, not build blockers.
