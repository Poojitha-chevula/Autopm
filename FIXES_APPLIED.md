# AutoPM — fixes applied

This file previously accumulated one entry per work pass, which meant later fixes
sometimes contradicted earlier "not fixed yet" notes left unedited underneath them.
Rewritten as of this pass to state only what is actually true of the code right now.
Cross-checked against both the v3.0 Final Master PRD and the Complete Project
Requirements doc. `node_modules`, `dist`, and `.git` are stripped before zipping —
run `npm install` after unpacking.

## ✅ Fixed and verified against the current code

**Department-scoped access control (RLS), `supabase/schema.sql`**
`is_privileged()` only ever checked *role*, never department, and the two functions
almost every policy is built on (`can_access_project()`, `is_project_faculty()`) were
built on it — so any HOD/Mini/Major Coordinator could read and, in several `for all`
policies, directly write every *other* department's students, faculty, teams,
projects, tasks, reports, risks, publications and patents straight through the
Supabase client. Fixed with `is_privileged_for(target_department_id)`: unconditionally
true for `admin`/`principal`, true for `hod`/`mini_coordinator`/`major_coordinator`
only when it matches their own `current_department_id()`, false (fails closed)
otherwise. Every policy that called the bare `is_privileged()` — `profiles`,
`students`, `faculty`, `coordinator_assignments`, `team_rules`,
`team_rule_changes`/`team_generation_runs`, `teams`, `team_members`, `projects`,
`milestones`, `project_risks` — now goes through `is_privileged_for()` scoped to each
row's own (or parent project's) `department_id`. Verified: no remaining policy body
calls the bare `is_privileged()` — only the function definitions and comments do.
Matching client-side department filters were added to `StudentsPage`, `TeamsPage`,
`AnalyticsPage` in `Modules.tsx` for local-demo mode (no RLS there at all).
**Not yet done:** applied and hand-tested against a live Postgres/Supabase instance —
this sandbox has no network access, so only static review was possible.

**AI Edge Function now verifies the caller server-side** (`supabase/functions/ai-assistant/index.ts`)
— previously only checked that an `Authorization` header was non-empty. Now builds a
Supabase client from the caller's own header, calls `auth.getUser()` to validate the
JWT, looks up the caller's role from `profiles`, and checks the requested `kind`
against a server-side copy of the role/kind allowlist before calling OpenAI.

**Faculty availability records a real per-faculty window** (`ReviewManagementPage.tsx`)
— each faculty row now has its own tier (whole day / from 2nd hour / half day /
custom) and start/end, matching PRD §12's example rules, instead of stamping every
"available" faculty member with the review round's own start/end time.

**Publications/patents can no longer self-verify** (`schema.sql`) — `save_publication`
and `save_patent` are `security definer` and previously only checked
`can_access_project()` (true for any team member), so a student could set their own
record straight to `published`/`granted`. Now re-checks `is_project_faculty()` inside
the RPC: non-faculty may only move a record through the early statuses; only faculty
can verify/publish/grant or delete. `PublicationsPage`/`PatentsPage` UI matches.

**Other fixed items, condensed** (full technical detail in git history if needed):
route-level RBAC guard so the sidebar and actual `/app/*` routes can't drift apart;
`AI_KINDS_BY_ROLE` scoping on the client + server (above) instead of one hardcoded
prompt for every role; dead "late report" risk check replaced with a real
days-since-last-report calculation; patent status values aligned to the PRD's
Draft/Filed/Under Examination/Granted/Rejected list; admin role-management UI wired
to `set_profile_role`, with self-demotion blocked *in the RPC itself* (not just
disabled in the UI); sign-out now calls `supabase.auth.signOut()` in Supabase mode
(previously only cleared local client state, so a refresh silently restored the
session); draft-team save in local-demo mode no longer drops unrelated teams'
members when saving a different department/cycle/project-type's draft; team names
beyond 26 teams use spreadsheet-style labels (AA, AB, …) instead of overflowing into
non-letter characters; team-size-0 in Team Formation is validated and now throws a
catchable error with a toast instead of crashing with `RangeError`; faculty guide
dropdown in Team Formation is scoped to the team's own department and shows
load/capacity; local-demo mode now has the same authorization checks as the Supabase
RPCs for faculty assignment and task creation (previously local-demo had none);
Team Lead no longer sees a "Recalculate risk" button that always failed server-side.
`publications`/`patents` deadline fields (`abstractDeadline`, `submissionDeadline`)
and acceptance-mail upload are wired end-to-end in the UI and `save_publication`.
Faculty rows are auto-created on signup (`handle_new_user` trigger in `schema.sql`).
Review Management and the AI Assistant page both have local-demo fallbacks and don't
require Supabase to be configured.

## 🔧 Fixed this pass

- **Local-demo password storage had no in-app disclosure.** `hashLocalPassword()`
  (`src/lib/localPassword.ts`) is an intentionally non-cryptographic FNV-1a digest —
  fine for a demo where there's no server, since it just avoids writing raw plaintext
  into `localStorage`, but nothing told the person signing up that this isn't real
  security. Added a visible notice on `SignupPage` (shown only when Supabase isn't
  configured) that the account/password live only in this browser and aren't
  protected the way a real login would be.
- **This file itself was stale and self-contradictory** — several passes had fixed
  things that an earlier, unedited "not started"/"not fixed in this pass" note
  further down the file still listed as open (tiered review availability, the AI
  Edge Function auth check, publication deadline/acceptance-mail wiring, faculty
  auto-provisioning, and local-demo fallbacks for Review Management/AI Assistant were
  all already fixed, contrary to what the old bottom section said). Rewritten from a
  fresh read of the current code so it no longer disagrees with itself.

## ⬜ Genuine gaps — confirmed missing from the current code, not yet built

These were checked directly against the source (not just prior notes) and are real
gaps against the PRD, not documentation drift:

1. **Project title/idea submission + Faculty Guide approval gate** (PRD §8). `Project`
   has no `idea` field and no approval status; `ProjectStatus` is only
   `planning/active/review/completed/on_hold`, so nothing currently blocks execution
   pending guide sign-off on the title.
2. **AI-recommended team-formation rules** (PRD §5). Rules in `TeamFormationPage` are
   entirely manually configured; there's no suggest-then-accept step.
3. **AI-recommended review panels** (PRD §12). Per-faculty tiered availability capture
   exists now, but nothing generates panel suggestions from it — assembly is manual.
4. **Conference recommendation feature** (PRD §16). Not present anywhere in the code.
5. **System-generated weekly AI performance report** (PRD §13). What exists is a
   student-submitted free-text report with faculty approve/reject — not an AI-written
   analysis of task completion, blockers and progress.
6. **No scheduling/automation** (PRD §13/§14). Risk scoring and weekly reports are
   only ever produced by a button click; nothing runs on a weekly cadence.
7. **Rule-change/generation-run history tables are unused** (PRD §5). `team_rule_changes`
   and `team_generation_runs` exist with RLS, but `replace_draft_team_formation()`
   never inserts into either, and no UI reads them.
