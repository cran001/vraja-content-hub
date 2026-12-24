# Context System Migration Guide

## What Changed

The existing `CLAUDE.md` (15 lines of mixed behavioral rules and stack index) is replaced by a lean root file plus domain-specific guardrails.

## Swap Steps

1. **Backup existing files:**
   ```bash
   cp CLAUDE.md CLAUDE.md.bak
   cp .cursorrules .cursorrules.bak
   ```

2. **Install the new root CLAUDE.md:**
   ```bash
   cp docs/context-proposed/CLAUDE.md CLAUDE.md
   ```

3. **Update .cursorrules** to either point to CLAUDE.md or be removed:
   ```bash
   # Option A: make .cursorrules a pointer (recommended)
   echo "# Agent rules are in CLAUDE.md. Read that file first." > .cursorrules

   # Option B: remove .cursorrules entirely (Cursor reads CLAUDE.md by default)
   rm .cursorrules
   ```

4. **Install domain context files:**
   ```bash
   mkdir -p docs/context
   cp docs/context-proposed/*.md docs/context/
   ```

5. **Archive historical docs** (they are not deleted, just moved out of the agent context path):
   ```bash
   mkdir -p docs/history
   mv docs/QUICK-SUMMARY.md docs/history/
   mv docs/IMPLEMENTATION-STATUS.md docs/history/
   mv docs/IMPLEMENTATION-SUMMARY.md docs/history/
   mv docs/PENDING-TASKS.md docs/history/
   mv docs/CHANGE-MANIFEST.md docs/history/
   ```

   Keep these in `docs/` (not `docs/history/`) because they are still useful for humans:
   - `docs/AUTHENTICATION.md`
   - `docs/API-CONTRACT.md`
   - `docs/CASCADE-RULES.md`
   - `docs/MONITORING.md`
   - `docs/DEPLOYMENT-CHECKLIST.md`
   - `docs/ANDROID-FOLLOW-UP.md`

6. **Clean up README.md** — replace with repo-specific content:
   ```bash
   # Replace the default create-next-app README with:
   cat > README.md << 'EOF'
   # Vraja Content Hub

   Backend content management for devotional media (wallpapers, darshan, events, scriptures, daily verses, Panchang).

   ## Quick Start

   ```bash
   npm ci
   npm run migrate   # against local DB
   npm run dev       # http://localhost:3000
   ```

   ## Verification

   ```bash
   npm run typecheck && npm run lint && npm test
   ```

   ## Key Docs

   - `docs/context/` — Agent guardrails by domain
   - `docs/API-CONTRACT.md` — Public API shapes and Android contract
   - `docs/CASCADE-RULES.md` — Foreign key delete behavior
   - `docs/DEPLOYMENT-CHECKLIST.md` — Production deployment gate

   ## Scripts

   | Command | Purpose |
   |---|---|
   | `npm run typecheck` | TypeScript type check |
   | `npm run lint` | ESLint |
   | `npm test` | Full test suite (disposable PG16 cluster) |
   | `npm run test:http` | Compiled-server HTTP smoke tests |
   | `npm run build` | Production build |
   | `npm run load:test` | Load test (disposable cluster + prod build) |
   | `npm run migrate` | Apply pending migrations (NEVER blind) |
   | `npm run seed:admin` | Create admin account (requires env vars) |
   EOF
   ```

7. **Verify the new structure:**
   ```bash
   find docs/context -name "*.md" | sort
   # Expected: auth-rules.md, api-contract-rules.md, cache-rules.md, db-rules.md, media-rules.md, android-contract.md

   wc -l CLAUDE.md
   # Expected: ~70 lines (down from 15 but with 10x more signal)
   ```

## Rollback

```bash
cp CLAUDE.md.bak CLAUDE.md
cp .cursorrules.bak .cursorrules
# Restore any moved docs from docs/history/
```
