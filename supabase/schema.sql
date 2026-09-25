-- AutoPM PostgreSQL schema + Row Level Security
-- Run in the Supabase SQL editor. Use the anon key only in the frontend.

create extension if not exists "pgcrypto";

create table if not exists institutions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text unique not null,
  city text
);

create table if not exists departments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid references institutions(id),
  name text not null,
  code text not null,
  hod_user_id uuid
);

create table if not exists academic_cycles (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid references institutions(id),
  name text not null,
  start_date date not null,
  end_date date not null,
  active boolean not null default false
);

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text unique not null,
  role text not null check (role in (
    'principal','hod','mini_coordinator','major_coordinator',
    'faculty','team_lead','student','admin'
  )),
  department_id uuid references departments(id),
  created_at timestamptz default now()
);

create table if not exists students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id),
  student_code text not null,
  full_name text not null,
  email text not null,
  department_id uuid references departments(id),
  year int not null,
  section text not null,
  cgpa numeric(3,1) not null,
  backlogs int not null default 0,
  cycle_id uuid references academic_cycles(id),
  unique (student_code, cycle_id)
);

create table if not exists faculty (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id),
  employee_id text not null,
  designation text,
  department_id uuid references departments(id),
  max_teams int default 4
);

create table if not exists coordinator_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id),
  department_id uuid references departments(id),
  cycle_id uuid references academic_cycles(id),
  project_type text not null check (project_type in ('mini','major'))
);

create table if not exists team_rules (
  id uuid primary key default gen_random_uuid(),
  department_id uuid references departments(id),
  cycle_id uuid references academic_cycles(id),
  project_type text not null,
  team_size int not null,
  min_cgpa numeric(3,1) not null,
  max_cgpa numeric(3,1) not null,
  max_backlogs_per_student int not null,
  max_backlog_students_per_team int not null,
  balance_cgpa boolean default true
);

-- PRD §11: "Rule changes record actor, timestamp, academic cycle, project type, old value,
-- new value, and reason where required." team_rules itself only ever held the CURRENT rule
-- (upserted in place with no trail) — this table is the missing history.
create table if not exists team_rule_changes (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null,
  department_id uuid references departments(id),
  cycle_id uuid references academic_cycles(id),
  project_type text not null,
  actor_id uuid references profiles(id),
  changed_at timestamptz not null default now(),
  old_value jsonb,
  new_value jsonb not null,
  reason text
);

-- PRD §28 (data model) / §10: "Maintain generation history and the rules used for each
-- generation run." Previously each regeneration just replaced the draft teams in place with
-- nothing kept about the run itself.
create table if not exists team_generation_runs (
  id uuid primary key default gen_random_uuid(),
  department_id uuid references departments(id),
  cycle_id uuid references academic_cycles(id),
  project_type text not null,
  rule_snapshot jsonb not null,
  student_count int not null default 0,
  team_count int not null default 0,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  department_id uuid references departments(id),
  cycle_id uuid references academic_cycles(id),
  project_type text not null,
  status text not null check (status in ('draft','published','locked')),
  faculty_id uuid references faculty(id),
  lead_student_id uuid references students(id),
  created_at timestamptz default now()
);

create table if not exists team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references teams(id) on delete cascade,
  student_id uuid references students(id),
  is_lead boolean default false,
  unique (team_id, student_id)
);

create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  domain text,
  objectives text,
  scope text,
  project_type text not null,
  cycle_id uuid references academic_cycles(id),
  department_id uuid references departments(id),
  team_id uuid references teams(id),
  faculty_id uuid references faculty(id),
  status text not null,
  progress int default 0,
  start_date date,
  end_date date
);

create table if not exists milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  title text not null,
  due_date date not null,
  status text not null
);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  title text not null,
  owner_student_id uuid references students(id),
  priority text not null,
  deadline date,
  status text not null,
  progress int default 0
);

create table if not exists subtasks (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references tasks(id) on delete cascade,
  title text not null,
  done boolean default false
);

create table if not exists task_dependencies (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references tasks(id) on delete cascade,
  depends_on_task_id uuid references tasks(id)
);

create table if not exists weekly_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  week_of date not null,
  submitted_by uuid references profiles(id),
  content text not null,
  status text not null,
  submitted_at timestamptz default now()
);

-- Separate, immutable system analysis. Period dates are inclusive UTC calendar dates:
-- Monday 00:00:00 through Sunday 23:59:59 UTC. The unique key makes a project/week
-- generation idempotent; this table does not participate in weekly_reports review flow.
create table if not exists ai_weekly_performance_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  generated_at timestamptz not null,
  generated_by uuid references profiles(id) on delete set null,
  model text not null,
  report jsonb not null check (jsonb_typeof(report) = 'object'),
  constraint ai_weekly_performance_reports_utc_week_check check (
    extract(isodow from period_start) = 1 and period_end = period_start + 6
  ),
  constraint ai_weekly_performance_reports_project_period_key unique (project_id, period_start, period_end)
);

create table if not exists reviews (
  id uuid primary key default gen_random_uuid(),
  report_id uuid references weekly_reports(id) on delete cascade,
  faculty_id uuid references faculty(id),
  decision text not null,
  feedback text,
  created_at timestamptz default now()
);

create table if not exists project_risks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  level text not null,
  score int not null,
  reasons text[] not null,
  updated_at timestamptz default now()
);

create table if not exists publications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id),
  title text not null,
  authors text not null,
  venue text,
  doi text,
  submission_date date,
  publication_date date,
  -- PRD §15: track abstract/paper submission deadlines and let the record link to an
  -- uploaded acceptance-mail file (see uploaded_files, related_type = 'publication').
  abstract_deadline date,
  submission_deadline date,
  acceptance_mail_file_id uuid,
  status text not null
);

create table if not exists patents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id),
  title text not null,
  inventors text not null,
  filing_date date,
  application_number text,
  patent_office text,
  grant_date date,
  status text not null
);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id) on delete cascade,
  title text not null,
  body text not null,
  kind text not null,
  read boolean default false,
  created_at timestamptz default now()
);

create table if not exists uploaded_files (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  mime text,
  size_bytes int,
  related_type text,
  related_id uuid,
  uploaded_by uuid references profiles(id),
  storage_path text not null,
  created_at timestamptz default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'publications_acceptance_mail_file_id_fkey'
  ) then
    alter table publications add constraint publications_acceptance_mail_file_id_fkey
      foreign key (acceptance_mail_file_id) references uploaded_files(id) on delete set null;
  end if;
end $$;

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references profiles(id),
  action text not null,
  entity text not null,
  details text,
  created_at timestamptz default now()
);

alter table profiles enable row level security;
alter table students enable row level security;
alter table faculty enable row level security;
alter table teams enable row level security;
alter table team_members enable row level security;
alter table projects enable row level security;
alter table tasks enable row level security;
alter table weekly_reports enable row level security;
alter table ai_weekly_performance_reports enable row level security;
alter table publications enable row level security;
alter table patents enable row level security;
alter table notifications enable row level security;
alter table uploaded_files enable row level security;
alter table audit_logs enable row level security;

create or replace function public.current_role()
returns text language sql stable as $$
  select role from profiles where id = auth.uid()
$$;

create policy "profiles self or admin"
  on profiles for select
  using (id = auth.uid() or public.current_role() in ('admin','principal','hod'));

create policy "students by department role"
  on students for select
  using (
    user_id = auth.uid()
    or public.current_role() in ('admin','principal','hod','mini_coordinator','major_coordinator','faculty')
  );

create policy "notifications own"
  on notifications for select
  using (user_id = auth.uid() or public.current_role() = 'admin');

create policy "projects visible to campus roles"
  on projects for select
  using (auth.uid() is not null);

-- Storage bucket (create in dashboard): project-files
-- Allowed: pdf, docx, pptx, images, zip

-- Production hardening migration ------------------------------------------------
-- Apply this section after the base schema. It deliberately treats auth metadata
-- as untrusted and places authorization in PostgreSQL RLS, not the React app.

create or replace function public.current_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.current_department_id()
returns uuid language sql stable security definer set search_path = public as $$
  select department_id from public.profiles where id = auth.uid()
$$;

create or replace function public.is_privileged()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_role() in ('admin', 'principal', 'hod', 'mini_coordinator', 'major_coordinator')
$$;

-- BUGFIX (critical): every policy below used to gate department-scoped tables with
-- is_privileged() alone, which only checks ROLE and never compares departments. PRD §2
-- ("HOD: Department-level management"), §19 (HOD dashboard is scoped to their own
-- department) and §23/§27 ("Users should only access information permitted by their
-- role and organizational/project scope") all require an HOD or Mini/Major Coordinator
-- to be confined to their own department -- only Principal and Admin are meant to have
-- institution-wide visibility (PRD §20). Because is_privileged() never compared
-- department_id, any HOD/coordinator could read (and in several "for all" policies,
-- WRITE) every other department's students, teams, team rules, projects, tasks, weekly
-- reports, risks, publications and patents directly via the Supabase client -- not just
-- through the narrower RPCs, which already did check department scope correctly. This
-- is a department-aware replacement: admin/principal remain unrestricted (institution-
-- wide oversight is their actual job); hod/mini_coordinator/major_coordinator are only
-- privileged for rows in their OWN department (compared against current_department_id(),
-- which was already defined above but had never actually been wired into a policy).
-- target_department_id being null (a row with no department set) is never treated as a
-- match for a department-scoped role, so it fails closed rather than open.
create or replace function public.is_privileged_for(target_department_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.current_role()
    when 'admin' then true
    when 'principal' then true
    when 'hod' then target_department_id is not null and target_department_id = public.current_department_id()
    when 'mini_coordinator' then target_department_id is not null and target_department_id = public.current_department_id()
    when 'major_coordinator' then target_department_id is not null and target_department_id = public.current_department_id()
    else false
  end
$$;

-- Never copy a role from raw_user_meta_data: public registration is student-only.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1)),
    new.email,
    'student'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users for each row execute procedure public.handle_new_user();

-- Role changes are server-side/admin-only. Do not grant direct profile updates.
create or replace function public.set_profile_role(target_user_id uuid, new_role text)
returns void language plpgsql security definer set search_path = public as $$
declare
  target_department_id uuid;
  next_employee_id text;
begin
  if public.current_role() <> 'admin' then raise exception 'admin role required'; end if;
  if new_role not in ('principal','hod','mini_coordinator','major_coordinator','faculty','team_lead','student','admin') then
    raise exception 'invalid role';
  end if;
  -- BUGFIX: the client (UsersPage) disabled the role dropdown for the signed-in
  -- admin's own row, but that was UI-only -- nothing stopped an admin from calling
  -- this RPC directly (e.g. from devtools) with their own id and a lower role,
  -- demoting themselves. If they were the institution's only admin, that left zero
  -- admin accounts with no way to recover via the app. Block it server-side, which
  -- is the actual enforcement boundary.
  if target_user_id = auth.uid() and new_role <> 'admin' then
    raise exception 'Admins cannot change their own role' using errcode = '42501';
  end if;
  update public.profiles set role = new_role where id = target_user_id;

  -- PRD: "Guides...may include the HOD, project coordinators, or other faculty" —
  -- assign_team_faculty() only accepts an id from the faculty table, so anyone granted
  -- a guide-eligible role must have a faculty row to be assignable as a Faculty Guide.
  -- Auto-provision one here (rather than requiring a separate admin step) whenever the
  -- new role can act as a guide and no faculty row exists yet for this person.
  if new_role in ('hod','mini_coordinator','major_coordinator','faculty') then
    select department_id into target_department_id from public.profiles where id = target_user_id;
    if not exists (select 1 from public.faculty where user_id = target_user_id) then
      next_employee_id := 'AUTO-' || substr(target_user_id::text, 1, 8);
      insert into public.faculty (user_id, employee_id, designation, department_id, max_teams)
      values (
        target_user_id,
        next_employee_id,
        case new_role
          when 'hod' then 'Head of Department'
          when 'mini_coordinator' then 'Mini Project Coordinator'
          when 'major_coordinator' then 'Major Project Coordinator'
          else 'Faculty'
        end,
        target_department_id,
        4
      );
    end if;
  end if;
end;
$$;
revoke all on function public.set_profile_role(uuid, text) from public;
grant execute on function public.set_profile_role(uuid, text) to authenticated;

create or replace function public.can_access_project(target_project_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- BUGFIX (critical): the privileged branch used to be a bare is_privileged() call, so
  -- any HOD/coordinator institution-wide -- not just the ones responsible for this
  -- project's own department -- could read/act on it. Every policy built on top of this
  -- function (projects, milestones, tasks, subtasks, dependencies, weekly_reports,
  -- reviews, project_risks, publications, patents, uploaded_files) inherited the same
  -- leak. Now checked against the project's own department via is_privileged_for().
  select exists (
    select 1 from public.projects p where p.id = target_project_id and public.is_privileged_for(p.department_id)
  )
    or exists (select 1 from public.projects p join public.teams t on t.id = p.team_id
               join public.team_members tm on tm.team_id = t.id join public.students s on s.id = tm.student_id
               where p.id = target_project_id and s.user_id = auth.uid())
    or exists (select 1 from public.projects p join public.faculty f on f.id = p.faculty_id
               where p.id = target_project_id and f.user_id = auth.uid())
$$;

-- True only for the project's own assigned Faculty Guide (or a privileged coordinator/HOD/
-- admin/principal) — used to gate governance-sensitive actions (report review/approval,
-- publication/patent verification) that PRD §16/§19/§20 reserve for faculty, as distinct
-- from can_access_project() which is intentionally broad (covers every team member too).
create or replace function public.is_project_faculty(target_project_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- BUGFIX (critical): same department-scoping fix as can_access_project() above -- this
  -- used to grant every privileged role institution-wide the ability to verify/delete
  -- publications and patents, and approve/reject weekly reports, for ANY department.
  select exists (
    select 1 from public.projects p where p.id = target_project_id and public.is_privileged_for(p.department_id)
  )
    or exists (select 1 from public.projects p join public.faculty f on f.id = p.faculty_id
               where p.id = target_project_id and f.user_id = auth.uid())
$$;

alter table institutions, departments, academic_cycles, coordinator_assignments, team_rules,
  milestones, subtasks, task_dependencies, reviews, project_risks, team_rule_changes, team_generation_runs
  enable row level security;

-- Replace the deliberately minimal MVP policies with restrictive production ones.
drop policy if exists "profiles self or admin" on profiles;
-- BUGFIX (critical, department scoping): was `id = auth.uid() or is_privileged()`, letting
-- any HOD/coordinator read every user's profile institution-wide. profiles.department_id
-- is the viewed user's own department, so this now only opens up for privileged viewers
-- whose department matches (admin/principal still see everyone via is_privileged_for's
-- unconditional true branch).
create policy "profiles readable by authenticated users" on profiles for select to authenticated using (id = auth.uid() or public.is_privileged_for(department_id));
create policy "profiles self update" on profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid() and role = public.current_role());

create policy "institution read" on institutions for select to authenticated using (true);
create policy "institution admin write" on institutions for all to authenticated using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy "departments read" on departments for select to authenticated using (true);
create policy "departments admin write" on departments for all to authenticated using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy "cycles read" on academic_cycles for select to authenticated using (true);
create policy "cycles admin write" on academic_cycles for all to authenticated using (public.current_role() = 'admin') with check (public.current_role() = 'admin');

drop policy if exists "students by department role" on students;
-- BUGFIX: this policy used to be `user_id = auth.uid() or is_privileged()`. is_privileged()
-- is admin/principal/hod/mini_coordinator/major_coordinator -- it does NOT include 'faculty',
-- and a faculty member's own profile has no matching `user_id` in this table (faculty aren't
-- students). Net effect: a signed-in Faculty Guide's client received an EMPTY students table,
-- so every screen that resolves a team member's name/CGPA/backlogs through students (Teams
-- page, task ownership, review panels) silently showed blank/"Unknown" for guides. Faculty
-- need to see the roster of students on teams they actually guide (PRD §6/§10/§13: guides
-- supervise teams, verify work, and see weekly reports for their own team members).
-- BUGFIX (critical, department scoping): the `public.is_privileged()` branch used to
-- match any HOD/coordinator institution-wide; now scoped to the student's own department.
create policy "students scoped read" on students for select to authenticated using (
  user_id = auth.uid()
  or public.is_privileged_for(department_id)
  or exists (
    select 1 from public.faculty f
    join public.teams t on t.faculty_id = f.id
    join public.team_members tm on tm.team_id = t.id
    where f.user_id = auth.uid() and tm.student_id = students.id
  )
);
create policy "students privileged write" on students for all to authenticated using (public.is_privileged_for(department_id)) with check (public.is_privileged_for(department_id));
-- BUGFIX (critical, department scoping): all four `is_privileged()` checks below used to
-- match any HOD/coordinator institution-wide, so a coordinator in one department could
-- see every department's faculty roster and coordinator assignments, and read or
-- directly overwrite another department's team-formation rules and rule/generation
-- history (bypassing replace_draft_team_formation()'s own, correctly-scoped check).
-- Now scoped to each row's own department_id.
create policy "faculty scoped read" on faculty for select to authenticated using (public.is_privileged_for(department_id) or user_id = auth.uid());
create policy "faculty admin write" on faculty for all to authenticated using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy "assignments read" on coordinator_assignments for select to authenticated using (public.is_privileged_for(department_id) or user_id = auth.uid());
create policy "assignments admin write" on coordinator_assignments for all to authenticated using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy "rules read" on team_rules for select to authenticated using (true);
create policy "rules coordinator write" on team_rules for all to authenticated using (public.is_privileged_for(department_id)) with check (public.is_privileged_for(department_id));
-- Governance history: readable by privileged roles only (admin/HOD/coordinators), scoped to
-- their own department. No insert/update/delete policy is defined on purpose — rows are
-- only ever written by the security-definer replace_draft_team_formation() function, which
-- bypasses RLS; this keeps the history tamper-proof from direct client table access.
create policy "rule changes read" on team_rule_changes for select to authenticated using (public.is_privileged_for(department_id));
create policy "generation runs read" on team_generation_runs for select to authenticated using (public.is_privileged_for(department_id));

-- BUGFIX (critical, department scoping): `is_privileged()` used to match any HOD/
-- coordinator institution-wide -- so a coordinator in one department could read every
-- department's teams, and (via "teams privileged write", a `for all` policy) could
-- insert/update/delete another department's teams directly, bypassing
-- replace_draft_team_formation()/transition_formation()'s own department checks. Now
-- scoped to each team's own department_id.
create policy "teams scoped read" on teams for select to authenticated using (public.is_privileged_for(department_id) or exists (select 1 from team_members tm join students s on s.id = tm.student_id where tm.team_id = teams.id and s.user_id = auth.uid()) or exists (select 1 from faculty f where f.id = teams.faculty_id and f.user_id = auth.uid()));
create policy "teams privileged write" on teams for all to authenticated using (public.is_privileged_for(department_id) and status <> 'locked') with check (public.is_privileged_for(department_id));
create policy "members scoped read" on team_members for select to authenticated using (exists (select 1 from teams t where t.id = team_members.team_id and (public.is_privileged_for(t.department_id) or public.can_access_project((select p.id from projects p where p.team_id = t.id limit 1)))));
create policy "members privileged write" on team_members for all to authenticated using (exists (select 1 from teams t where t.id = team_members.team_id and t.status = 'draft' and public.is_privileged_for(t.department_id))) with check (exists (select 1 from teams t where t.id = team_members.team_id and public.is_privileged_for(t.department_id)));

drop policy if exists "projects visible to campus roles" on projects;
create policy "projects scoped read" on projects for select to authenticated using (public.can_access_project(id));
-- BUGFIX (critical, department scoping): was a bare is_privileged(), so any HOD/
-- coordinator institution-wide could insert/update/delete any department's projects
-- directly through the table, bypassing save_project()'s own department-scoped check.
create policy "projects privileged write" on projects for all to authenticated using (public.is_privileged_for(department_id)) with check (public.is_privileged_for(department_id));
create policy "milestones scoped" on milestones for select to authenticated using (public.can_access_project(project_id));
-- BUGFIX (critical, department scoping): was a bare is_privileged(); milestones has no
-- department_id of its own, so scope through the parent project's department.
create policy "milestones privileged write" on milestones for all to authenticated using (exists (select 1 from public.projects p where p.id = milestones.project_id and public.is_privileged_for(p.department_id))) with check (exists (select 1 from public.projects p where p.id = milestones.project_id and public.is_privileged_for(p.department_id)));
create policy "tasks scoped" on tasks for select to authenticated using (public.can_access_project(project_id));
create policy "tasks project write" on tasks for all to authenticated using (public.can_access_project(project_id)) with check (public.can_access_project(project_id));
create policy "subtasks scoped" on subtasks for select to authenticated using (exists (select 1 from tasks t where t.id = subtasks.task_id and public.can_access_project(t.project_id)));
create policy "subtasks project write" on subtasks for all to authenticated using (exists (select 1 from tasks t where t.id = subtasks.task_id and public.can_access_project(t.project_id))) with check (exists (select 1 from tasks t where t.id = subtasks.task_id and public.can_access_project(t.project_id)));
create policy "dependencies scoped" on task_dependencies for select to authenticated using (exists (select 1 from tasks t where t.id = task_dependencies.task_id and public.can_access_project(t.project_id)));
create policy "dependencies project write" on task_dependencies for all to authenticated using (exists (select 1 from tasks t where t.id = task_dependencies.task_id and public.can_access_project(t.project_id))) with check (exists (select 1 from tasks t where t.id = task_dependencies.task_id and public.can_access_project(t.project_id)));
create policy "reports scoped" on weekly_reports for select to authenticated using (public.can_access_project(project_id));
create policy "reports author insert" on weekly_reports for insert to authenticated with check (submitted_by = auth.uid() and public.can_access_project(project_id));
-- Split in two: the report's own student author may edit CONTENT only while it's still
-- draft/rejected (matches save_weekly_report's own rule), and only the assigned Faculty
-- Guide may change its status (approve/reject) — direct table access can no longer let a
-- student self-approve their own report the way the old single broad policy allowed.
create policy "reports own update" on weekly_reports for update to authenticated
  using (submitted_by = auth.uid() and status in ('draft', 'rejected'))
  with check (submitted_by = auth.uid() and status in ('draft', 'submitted'));
create policy "reports faculty update" on weekly_reports for update to authenticated
  using (public.is_project_faculty(project_id))
  with check (public.is_project_faculty(project_id));
drop policy if exists "ai performance reports scoped read" on ai_weekly_performance_reports;
create policy "ai performance reports scoped read" on ai_weekly_performance_reports for select to authenticated
  using (public.can_access_project(project_id));
revoke all on table ai_weekly_performance_reports from anon, authenticated;
grant select on table ai_weekly_performance_reports to authenticated;
grant all on table ai_weekly_performance_reports to service_role;
create policy "reviews scoped" on reviews for select to authenticated using (exists (select 1 from weekly_reports r where r.id = reviews.report_id and public.can_access_project(r.project_id)));
create policy "reviews faculty insert" on reviews for insert to authenticated with check (exists (select 1 from faculty f where f.id = faculty_id and f.user_id = auth.uid()));
create policy "risks scoped" on project_risks for select to authenticated using (public.can_access_project(project_id));
-- BUGFIX (critical, department scoping): was a bare is_privileged(); project_risks has no
-- department_id of its own, so scope through the parent project's department. (This table
-- is normally written only via save_project_risk(), which has its own correct scope check
-- -- this closes the same gap for anyone writing the table directly.)
create policy "risks privileged write" on project_risks for all to authenticated using (exists (select 1 from public.projects p where p.id = project_risks.project_id and public.is_privileged_for(p.department_id))) with check (exists (select 1 from public.projects p where p.id = project_risks.project_id and public.is_privileged_for(p.department_id)));
-- Team members can log/edit a publication or patent while it's still in an early,
-- unverified state; only the assigned Faculty Guide (or a privileged coordinator/HOD/admin)
-- can move it into a verified/accepted/granted state — matches PRD §19/§20 "Faculty can
-- verify publication/patent details". Splitting insert vs. update also stops a student from
-- deleting a record entirely: only faculty/privileged roles can delete.
create policy "publications scoped" on publications for select to authenticated using (public.can_access_project(project_id));
create policy "publications team insert" on publications for insert to authenticated with check (public.can_access_project(project_id));
create policy "publications team update" on publications for update to authenticated
  using (public.can_access_project(project_id) and status in ('draft', 'submitted'))
  with check (public.can_access_project(project_id) and status in ('draft', 'submitted', 'under_review'));
create policy "publications faculty update" on publications for update to authenticated
  using (public.is_project_faculty(project_id)) with check (public.is_project_faculty(project_id));
create policy "publications faculty delete" on publications for delete to authenticated using (public.is_project_faculty(project_id));

create policy "patents scoped" on patents for select to authenticated using (public.can_access_project(project_id));
create policy "patents team insert" on patents for insert to authenticated with check (public.can_access_project(project_id));
create policy "patents team update" on patents for update to authenticated
  using (public.can_access_project(project_id) and status in ('draft', 'filed'))
  with check (public.can_access_project(project_id) and status in ('draft', 'filed'));
create policy "patents faculty update" on patents for update to authenticated
  using (public.is_project_faculty(project_id)) with check (public.is_project_faculty(project_id));
create policy "patents faculty delete" on patents for delete to authenticated using (public.is_project_faculty(project_id));
drop policy if exists "notifications own" on notifications;
create policy "notifications own read" on notifications for select to authenticated using (user_id = auth.uid());
create policy "notifications own update" on notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "files scoped" on uploaded_files for select to authenticated using (
  uploaded_by = auth.uid()
  or (related_type = 'project' and public.can_access_project(related_id))
  or (related_type = 'publication' and exists (select 1 from public.publications pub where pub.id = related_id and public.can_access_project(pub.project_id)))
  or (related_type = 'patent' and exists (select 1 from public.patents pat where pat.id = related_id and public.can_access_project(pat.project_id)))
  or (related_type = 'report' and exists (select 1 from public.weekly_reports wr where wr.id = related_id and public.can_access_project(wr.project_id)))
);
create policy "files own insert" on uploaded_files for insert to authenticated with check (uploaded_by = auth.uid());
create policy "files own delete" on uploaded_files for delete to authenticated using (uploaded_by = auth.uid() or public.current_role() = 'admin');
create policy "audit admin read" on audit_logs for select to authenticated using (public.current_role() = 'admin');

-- Storage remains private. Uploads are confined to the caller's prefix, while
-- project collaborators may read objects that have approved project metadata.
insert into storage.buckets (id, name, public) values ('project-files', 'project-files', false) on conflict (id) do update set public = false;
drop policy if exists "project files own folder" on storage.objects;
drop policy if exists "project files own folder read" on storage.objects;
drop policy if exists "project files own folder write" on storage.objects;
drop policy if exists "project files scoped read" on storage.objects;
drop policy if exists "project files admin delete" on storage.objects;
create policy "project files own folder read" on storage.objects for select to authenticated using (bucket_id = 'project-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "project files own folder write" on storage.objects for all to authenticated using (bucket_id = 'project-files' and (storage.foldername(name))[1] = auth.uid()::text) with check (bucket_id = 'project-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "project files scoped read" on storage.objects for select to authenticated using (
  bucket_id = 'project-files' and exists (
    select 1 from public.uploaded_files f
    where f.storage_path = storage.objects.name
      and (
        (f.related_type = 'project' and public.can_access_project(f.related_id))
        or (f.related_type = 'publication' and exists (select 1 from public.publications pub where pub.id = f.related_id and public.can_access_project(pub.project_id)))
        or (f.related_type = 'patent' and exists (select 1 from public.patents pat where pat.id = f.related_id and public.can_access_project(pat.project_id)))
        or (f.related_type = 'report' and exists (select 1 from public.weekly_reports wr where wr.id = f.related_id and public.can_access_project(wr.project_id)))
      )
  )
);
create policy "project files admin delete" on storage.objects for delete to authenticated using (bucket_id = 'project-files' and public.current_role() = 'admin');

-- Scoped, atomic draft formation replacement. `active` is explicit so a
-- coordinator can be retired without deleting historical assignments.
alter table coordinator_assignments add column if not exists active boolean not null default true;

create or replace function public.replace_draft_team_formation(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  rule_row jsonb := payload -> 'rule';
  dept_id uuid;
  cycle_id uuid;
  type_value text;
  team_row jsonb;
  student_row jsonb;
  member_row jsonb;
  created_count integer := 0;
  student_total integer := 0;
  rule_id uuid;
  existing_rule public.team_rules%rowtype;
  old_rule_value jsonb;
  new_rule_value jsonb;
  change_reason text := payload ->> 'reason';
begin
  if rule_row is null then raise exception 'A formation rule is required' using errcode = '22023'; end if;
  dept_id := (rule_row ->> 'departmentId')::uuid;
  cycle_id := (rule_row ->> 'cycleId')::uuid;
  type_value := rule_row ->> 'projectType';
  if type_value not in ('mini', 'major') then raise exception 'Invalid project type' using errcode = '22023'; end if;

  -- Authorization is database-side and tied to this exact formation scope.
  if not exists (
    select 1 from public.coordinator_assignments assignment
    where assignment.user_id = auth.uid()
      and assignment.department_id = dept_id
      and assignment.cycle_id = cycle_id
      and assignment.project_type = type_value
      and assignment.active
  ) then
    raise exception 'You are not the active coordinator for this department, cycle, and project type' using errcode = '42501';
  end if;

  -- Serialize competing replacements for the same scope for this transaction.
  perform pg_advisory_xact_lock(hashtextextended(dept_id::text || ':' || cycle_id::text || ':' || type_value, 0));

  if exists (select 1 from public.teams where department_id = dept_id and cycle_id = cycle_id and project_type = type_value and status = 'locked') then
    raise exception 'Locked teams exist in this formation scope' using errcode = '55000';
  end if;

  -- Every supplied row must be in the authorized scope; nothing else is touched.
  if exists (select 1 from jsonb_array_elements(coalesce(payload -> 'teams', '[]')) item where (item ->> 'departmentId')::uuid <> dept_id or (item ->> 'cycleId')::uuid <> cycle_id or item ->> 'projectType' <> type_value) then
    raise exception 'Team payload is outside the authorized formation scope' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(payload -> 'students', '[]')) item where (item ->> 'departmentId')::uuid <> dept_id or (item ->> 'cycleId')::uuid <> cycle_id) then
    raise exception 'Student payload is outside the authorized formation scope' using errcode = '22023';
  end if;

  -- Only exact-scope DRAFT records are replaced. Published/locked rows are excluded.
  delete from public.teams where department_id = dept_id and cycle_id = cycle_id and project_type = type_value and status = 'draft';

  -- Capture the pre-existing rule (if any) so the change can be diffed and recorded
  -- in team_rule_changes (PRD §11: actor, timestamp, cycle, project type, old/new value, reason).
  rule_id := (rule_row ->> 'id')::uuid;
  select * into existing_rule from public.team_rules where id = rule_id;

  new_rule_value := jsonb_build_object(
    'teamSize', (rule_row ->> 'teamSize')::int,
    'minCgpa', (rule_row ->> 'minCgpa')::numeric,
    'maxCgpa', (rule_row ->> 'maxCgpa')::numeric,
    'maxBacklogsPerStudent', (rule_row ->> 'maxBacklogsPerStudent')::int,
    'maxBacklogStudentsPerTeam', (rule_row ->> 'maxBacklogStudentsPerTeam')::int,
    'balanceCgpa', (rule_row ->> 'balanceCgpa')::boolean
  );

  insert into public.team_rules (id, department_id, cycle_id, project_type, team_size, min_cgpa, max_cgpa, max_backlogs_per_student, max_backlog_students_per_team, balance_cgpa)
  values (rule_id, dept_id, cycle_id, type_value, (rule_row ->> 'teamSize')::int, (rule_row ->> 'minCgpa')::numeric, (rule_row ->> 'maxCgpa')::numeric, (rule_row ->> 'maxBacklogsPerStudent')::int, (rule_row ->> 'maxBacklogStudentsPerTeam')::int, (rule_row ->> 'balanceCgpa')::boolean)
  on conflict (id) do update set team_size = excluded.team_size, min_cgpa = excluded.min_cgpa, max_cgpa = excluded.max_cgpa, max_backlogs_per_student = excluded.max_backlogs_per_student, max_backlog_students_per_team = excluded.max_backlog_students_per_team, balance_cgpa = excluded.balance_cgpa;

  if existing_rule.id is null then
    old_rule_value := null;
  else
    old_rule_value := jsonb_build_object(
      'teamSize', existing_rule.team_size,
      'minCgpa', existing_rule.min_cgpa,
      'maxCgpa', existing_rule.max_cgpa,
      'maxBacklogsPerStudent', existing_rule.max_backlogs_per_student,
      'maxBacklogStudentsPerTeam', existing_rule.max_backlog_students_per_team,
      'balanceCgpa', existing_rule.balance_cgpa
    );
  end if;

  -- Only record a change row when something is actually new or different, so
  -- re-running formation with an untouched rule doesn't spam the history.
  if old_rule_value is distinct from new_rule_value then
    insert into public.team_rule_changes (rule_id, department_id, cycle_id, project_type, actor_id, old_value, new_value, reason)
    values (rule_id, dept_id, cycle_id, type_value, auth.uid(), old_rule_value, new_rule_value, change_reason);
  end if;

  for student_row in select * from jsonb_array_elements(coalesce(payload -> 'students', '[]')) loop
    insert into public.students (id, student_code, full_name, email, department_id, year, section, cgpa, backlogs, cycle_id)
    values ((student_row ->> 'id')::uuid, student_row ->> 'studentId', student_row ->> 'name', student_row ->> 'email', dept_id, (student_row ->> 'year')::int, student_row ->> 'section', (student_row ->> 'cgpa')::numeric, (student_row ->> 'backlogs')::int, cycle_id)
    on conflict (id) do update set full_name = excluded.full_name, email = excluded.email, cgpa = excluded.cgpa, backlogs = excluded.backlogs;
    student_total := student_total + 1;
  end loop;

  for team_row in select * from jsonb_array_elements(coalesce(payload -> 'teams', '[]')) loop
    insert into public.teams (id, name, department_id, cycle_id, project_type, status, created_at)
    values ((team_row ->> 'id')::uuid, team_row ->> 'name', dept_id, cycle_id, type_value, 'draft', coalesce((team_row ->> 'createdAt')::timestamptz, now()));
    created_count := created_count + 1;
  end loop;

  for member_row in select * from jsonb_array_elements(coalesce(payload -> 'members', '[]')) loop
    if not exists (select 1 from jsonb_array_elements(payload -> 'teams') team_item where team_item ->> 'id' = member_row ->> 'teamId')
      or not exists (select 1 from jsonb_array_elements(payload -> 'students') student_item where student_item ->> 'id' = member_row ->> 'studentRecordId') then
      raise exception 'Member payload references an out-of-scope team or student' using errcode = '22023';
    end if;
    insert into public.team_members (id, team_id, student_id, is_lead) values ((member_row ->> 'id')::uuid, (member_row ->> 'teamId')::uuid, (member_row ->> 'studentRecordId')::uuid, coalesce((member_row ->> 'isLead')::boolean, false));
    if coalesce((member_row ->> 'isLead')::boolean, false) then update public.teams set lead_student_id = (member_row ->> 'studentRecordId')::uuid where id = (member_row ->> 'teamId')::uuid; end if;
  end loop;

  -- PRD §28/§10: retain one row of generation history (and the rule snapshot used)
  -- per formation run, rather than only leaving the in-place draft teams behind.
  insert into public.team_generation_runs (department_id, cycle_id, project_type, rule_snapshot, student_count, team_count, created_by)
  values (dept_id, cycle_id, type_value, new_rule_value, student_total, created_count, auth.uid());

  insert into public.audit_logs (actor_id, action, entity, details) values (auth.uid(), 'replace_draft_team_formation', 'teams', format('department=%s cycle=%s type=%s teams=%s', dept_id, cycle_id, type_value, created_count));
  return jsonb_build_object('ok', true, 'teamsCreated', created_count);
end;
$$;
revoke all on function public.replace_draft_team_formation(jsonb) from public;
grant execute on function public.replace_draft_team_formation(jsonb) to authenticated;

create or replace function public.assert_formation_coordinator(team_id uuid)
returns public.teams language plpgsql security definer set search_path = public, pg_temp as $$
declare target public.teams;
begin
  select * into target from public.teams where id = team_id;
  if not found then raise exception 'Team not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = target.department_id and a.cycle_id = target.cycle_id and a.project_type = target.project_type and a.active) then
    raise exception 'You are not the active coordinator for this formation scope' using errcode = '42501';
  end if;
  return target;
end; $$;
revoke all on function public.assert_formation_coordinator(uuid) from public;

create or replace function public.assign_team_faculty(target_team_id uuid, target_faculty_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target public.teams; capacity integer; assigned integer;
begin
  target := public.assert_formation_coordinator(target_team_id);
  if target.status = 'locked' then raise exception 'Locked teams cannot be changed' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target.department_id::text || ':' || target.cycle_id::text || ':' || target.project_type, 0));
  select max_teams into capacity from public.faculty where id = target_faculty_id and department_id = target.department_id;
  if capacity is null then raise exception 'Faculty member is not in this department' using errcode = '22023'; end if;
  select count(*) into assigned from public.teams where faculty_id = target_faculty_id and id <> target_team_id and status in ('draft','published');
  if assigned >= capacity then raise exception 'Faculty member has reached maximum team capacity' using errcode = '55000'; end if;
  update public.teams set faculty_id = target_faculty_id where id = target_team_id;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'assign_team_faculty', 'teams', format('team=%s faculty=%s', target_team_id, target_faculty_id));
  return jsonb_build_object('ok', true);
end; $$;
grant execute on function public.assign_team_faculty(uuid, uuid) to authenticated;

create or replace function public.assign_team_lead(target_team_id uuid, target_student_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target public.teams;
begin
  target := public.assert_formation_coordinator(target_team_id);
  if target.status <> 'draft' then raise exception 'Only draft teams can change lead' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target.id::text, 0));
  if not exists (select 1 from public.team_members where team_id = target_team_id and student_id = target_student_id) then raise exception 'Lead must be a member of this team' using errcode = '22023'; end if;
  update public.team_members set is_lead = (student_id = target_student_id) where team_id = target_team_id;
  update public.teams set lead_student_id = target_student_id where id = target_team_id;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'assign_team_lead', 'teams', format('team=%s student=%s', target_team_id, target_student_id));
  return jsonb_build_object('ok', true);
end; $$;
grant execute on function public.assign_team_lead(uuid, uuid) to authenticated;

create or replace function public.swap_team_members(first_member_id uuid, second_member_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare first_member public.team_members; second_member public.team_members; first_team public.teams; second_team public.teams; first_student uuid; second_student uuid;
begin
  select * into first_member from public.team_members where id = first_member_id;
  select * into second_member from public.team_members where id = second_member_id;
  if not found or first_member.team_id = second_member.team_id then raise exception 'Select two members from different teams' using errcode = '22023'; end if;
  first_team := public.assert_formation_coordinator(first_member.team_id);
  second_team := public.assert_formation_coordinator(second_member.team_id);
  if first_team.department_id <> second_team.department_id or first_team.cycle_id <> second_team.cycle_id or first_team.project_type <> second_team.project_type then raise exception 'Teams are not in the same formation scope' using errcode = '42501'; end if;
  if first_team.status <> 'draft' or second_team.status <> 'draft' then raise exception 'Only draft teams can be swapped' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(first_team.department_id::text || ':' || first_team.cycle_id::text || ':' || first_team.project_type, 0));
  first_student := first_member.student_id; second_student := second_member.student_id;
  update public.team_members set student_id = null where id in (first_member_id, second_member_id);
  update public.team_members set student_id = case when id = first_member_id then second_student else first_student end where id in (first_member_id, second_member_id);
  update public.teams set lead_student_id = (select student_id from public.team_members where team_id = first_team.id and is_lead) where id = first_team.id;
  update public.teams set lead_student_id = (select student_id from public.team_members where team_id = second_team.id and is_lead) where id = second_team.id;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'swap_team_members', 'teams', format('members=%s,%s', first_member_id, second_member_id));
  return jsonb_build_object('ok', true);
end; $$;
grant execute on function public.swap_team_members(uuid, uuid) to authenticated;

create or replace function public.transition_team_formation(target_team_id uuid, next_status text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target public.teams; expected_status text; rule_size integer;
begin
  target := public.assert_formation_coordinator(target_team_id);
  if next_status not in ('published','locked') then raise exception 'Invalid team status transition' using errcode = '22023'; end if;
  expected_status := case when next_status = 'published' then 'draft' else 'published' end;
  if target.status <> expected_status then raise exception 'Invalid status transition' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target.department_id::text || ':' || target.cycle_id::text || ':' || target.project_type, 0));
  select team_size into rule_size from public.team_rules where department_id = target.department_id and cycle_id = target.cycle_id and project_type = target.project_type order by id limit 1;
  if rule_size is null or not exists (select 1 from public.team_members where team_id = target.id and is_lead and student_id = target.lead_student_id) or target.faculty_id is null or (select count(*) from public.team_members where team_id = target.id) <> rule_size then
    raise exception 'Team must have assigned faculty, valid lead, and required membership before transition' using errcode = '55000';
  end if;
  update public.teams set status = next_status where id = target_team_id;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'transition_team', 'teams', format('team=%s status=%s', target_team_id, next_status));
  return jsonb_build_object('ok', true, 'status', next_status);
end; $$;
grant execute on function public.transition_team_formation(uuid, text) to authenticated;

create or replace function public.transition_formation(dept_id uuid, cycle_id uuid, type_value text, next_status text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare previous_status text; rule_size integer; affected integer;
begin
  if next_status not in ('published','locked') or type_value not in ('mini','major') then raise exception 'Invalid formation transition' using errcode = '22023'; end if;
  if not exists (select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = dept_id and a.cycle_id = cycle_id and a.project_type = type_value and a.active) then raise exception 'You are not the active coordinator for this formation scope' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(dept_id::text || ':' || cycle_id::text || ':' || type_value, 0));
  previous_status := case when next_status = 'published' then 'draft' else 'published' end;
  select team_size into rule_size from public.team_rules where department_id = dept_id and cycle_id = cycle_id and project_type = type_value order by id limit 1;
  if rule_size is null or not exists (select 1 from public.teams where department_id = dept_id and cycle_id = cycle_id and project_type = type_value and status = previous_status) then raise exception 'No eligible teams found for transition' using errcode = '55000'; end if;
  if exists (select 1 from public.teams t where t.department_id = dept_id and t.cycle_id = cycle_id and t.project_type = type_value and t.status = previous_status and (t.faculty_id is null or not exists (select 1 from public.team_members m where m.team_id = t.id and m.is_lead and m.student_id = t.lead_student_id) or (select count(*) from public.team_members m where m.team_id = t.id) <> rule_size)) then raise exception 'Every team needs valid membership, lead, and faculty assignment' using errcode = '55000'; end if;
  update public.teams set status = next_status where department_id = dept_id and cycle_id = cycle_id and project_type = type_value and status = previous_status;
  get diagnostics affected = row_count;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'transition_formation', 'teams', format('department=%s cycle=%s type=%s status=%s count=%s', dept_id, cycle_id, type_value, next_status, affected));
  return jsonb_build_object('ok', true, 'updated', affected, 'status', next_status);
end; $$;
grant execute on function public.transition_formation(uuid, uuid, text, text) to authenticated;

create or replace function public.save_project(payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare project_id uuid := nullif(payload ->> 'id', '')::uuid; target_team public.teams; target_faculty public.faculty; existing public.projects; is_scope_manager boolean; is_assigned_faculty boolean;
begin
  select * into target_team from public.teams where id = (payload ->> 'teamId')::uuid;
  if not found or target_team.status = 'draft' then raise exception 'Select a published or locked team' using errcode = '22023'; end if;
  select * into target_faculty from public.faculty where id = (payload ->> 'facultyId')::uuid and department_id = target_team.department_id;
  if not found then raise exception 'Faculty must belong to the selected team department' using errcode = '22023'; end if;
  if payload ->> 'type' <> target_team.project_type or (payload ->> 'cycleId')::uuid <> target_team.cycle_id or (payload ->> 'departmentId')::uuid <> target_team.department_id then raise exception 'Project relationships must match its team formation scope' using errcode = '22023'; end if;
  is_scope_manager := public.current_role() = 'admin' or exists (select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = target_team.department_id and a.cycle_id = target_team.cycle_id and a.project_type = target_team.project_type and a.active);
  if project_id is null then
    if not is_scope_manager then raise exception 'Only the matching coordinator or admin can create a project' using errcode = '42501'; end if;
    insert into public.projects(title, domain, objectives, scope, project_type, cycle_id, department_id, team_id, faculty_id, status, progress, start_date, end_date)
    values (payload ->> 'title', nullif(payload ->> 'domain',''), nullif(payload ->> 'objectives',''), nullif(payload ->> 'scope',''), payload ->> 'type', target_team.cycle_id, target_team.department_id, target_team.id, target_faculty.id, coalesce(payload ->> 'status','planning'), 0, nullif(payload ->> 'startDate','')::date, nullif(payload ->> 'endDate','')::date) returning id into project_id;
    insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'create_project', 'projects', project_id::text);
  else
    select * into existing from public.projects where id = project_id;
    if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
    is_assigned_faculty := exists (select 1 from public.faculty f where f.id = existing.faculty_id and f.user_id = auth.uid());
    if not is_scope_manager and not is_assigned_faculty then raise exception 'You are not authorized to update this project' using errcode = '42501'; end if;
    if is_assigned_faculty and not is_scope_manager and (target_team.id <> existing.team_id or target_faculty.id <> existing.faculty_id or target_team.cycle_id <> existing.cycle_id or target_team.department_id <> existing.department_id or target_team.project_type <> existing.project_type) then raise exception 'Faculty cannot reassign project relationships' using errcode = '42501'; end if;
    update public.projects set title = payload ->> 'title', domain = nullif(payload ->> 'domain',''), objectives = nullif(payload ->> 'objectives',''), scope = nullif(payload ->> 'scope',''), project_type = target_team.project_type, cycle_id = target_team.cycle_id, department_id = target_team.department_id, team_id = target_team.id, faculty_id = target_faculty.id, status = payload ->> 'status', start_date = nullif(payload ->> 'startDate','')::date, end_date = nullif(payload ->> 'endDate','')::date where id = project_id;
    insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'update_project', 'projects', project_id::text);
  end if;
  return jsonb_build_object('ok', true, 'id', project_id);
end; $$;
revoke all on function public.save_project(jsonb) from public;
grant execute on function public.save_project(jsonb) to authenticated;

-- Review Management / Panel Formation -----------------------------------------
create table if not exists review_rounds (
  id uuid primary key default gen_random_uuid(), department_id uuid not null references departments(id), cycle_id uuid not null references academic_cycles(id), project_type text not null check (project_type in ('mini','major')), name text not null, review_date date not null, start_time time, end_time time, panel_count int not null check (panel_count > 0), panel_size int not null default 2 check (panel_size > 0), rules jsonb not null default '{}'::jsonb, status text not null default 'draft' check (status in ('draft','published','locked','in_progress','completed')), created_by uuid not null references profiles(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists faculty_availability (
  id uuid primary key default gen_random_uuid(), review_round_id uuid not null references review_rounds(id) on delete cascade, faculty_id uuid not null references faculty(id), available_start time, available_end time, available boolean not null default true, note text, unique(review_round_id, faculty_id, available_start, available_end)
);
create table if not exists review_panels (
  id uuid primary key default gen_random_uuid(), review_round_id uuid not null references review_rounds(id) on delete cascade, name text not null, slot_start time, slot_end time, status text not null default 'draft' check (status in ('draft','published','locked')), unique(review_round_id, name)
);
create table if not exists review_panel_faculty (
  id uuid primary key default gen_random_uuid(), panel_id uuid not null references review_panels(id) on delete cascade, faculty_id uuid not null references faculty(id), unique(panel_id, faculty_id)
);
create table if not exists review_panel_projects (
  id uuid primary key default gen_random_uuid(), panel_id uuid not null references review_panels(id) on delete cascade, project_id uuid not null references projects(id), team_id uuid not null references teams(id), unique(panel_id, project_id), unique(panel_id, team_id)
);
create table if not exists review_rubric_criteria (
  id uuid primary key default gen_random_uuid(), review_round_id uuid not null references review_rounds(id) on delete cascade, title text not null, max_score numeric(6,2) not null check (max_score >= 0), weight numeric(6,2) not null default 1 check (weight >= 0), position int not null default 0
);
create table if not exists review_evaluations (
  id uuid primary key default gen_random_uuid(), review_round_id uuid not null references review_rounds(id) on delete cascade, panel_id uuid not null references review_panels(id) on delete cascade, project_id uuid not null references projects(id), faculty_id uuid not null references faculty(id), scores jsonb not null default '{}'::jsonb, total_score numeric(8,2), feedback text, status text not null default 'draft' check (status in ('draft','submitted')), submitted_at timestamptz, updated_at timestamptz not null default now(), unique(review_round_id, panel_id, project_id, faculty_id)
);
create table if not exists review_generation_history (
  id uuid primary key default gen_random_uuid(), review_round_id uuid not null references review_rounds(id) on delete cascade, generated_by uuid not null references profiles(id), kind text not null, details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
alter table review_rounds, faculty_availability, review_panels, review_panel_faculty, review_panel_projects, review_rubric_criteria, review_evaluations, review_generation_history enable row level security;

create or replace function public.can_manage_review(round_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_role() = 'admin' or exists (select 1 from public.review_rounds r join public.coordinator_assignments a on a.department_id = r.department_id and a.cycle_id = r.cycle_id and a.project_type = r.project_type where r.id = round_id and a.user_id = auth.uid() and a.active)
$$;
create or replace function public.can_view_review(round_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_manage_review(round_id) or exists (select 1 from public.review_panels p join public.review_panel_faculty pf on pf.panel_id = p.id join public.faculty f on f.id = pf.faculty_id where p.review_round_id = round_id and f.user_id = auth.uid()) or exists (select 1 from public.review_panels p join public.review_panel_projects pp on pp.panel_id = p.id join public.team_members tm on tm.team_id = pp.team_id join public.students s on s.id = tm.student_id where p.review_round_id = round_id and s.user_id = auth.uid())
$$;
create policy "review rounds scoped" on review_rounds for select to authenticated using (public.can_view_review(id));
create policy "availability scoped" on faculty_availability for select to authenticated using (public.can_view_review(review_round_id));
create policy "panels scoped" on review_panels for select to authenticated using (public.can_view_review(review_round_id));
create policy "panel faculty scoped" on review_panel_faculty for select to authenticated using (exists (select 1 from review_panels p where p.id = panel_id and public.can_view_review(p.review_round_id)));
create policy "panel projects scoped" on review_panel_projects for select to authenticated using (exists (select 1 from review_panels p where p.id = panel_id and public.can_view_review(p.review_round_id)));
create policy "rubric scoped" on review_rubric_criteria for select to authenticated using (public.can_view_review(review_round_id));
create policy "evaluations scoped" on review_evaluations for select to authenticated using (public.can_view_review(review_round_id));
create policy "history scoped" on review_generation_history for select to authenticated using (public.can_manage_review(review_round_id));

-- Shared server-side guard used by every review write command.
create or replace function public.assert_review_manager(round_id uuid)
returns public.review_rounds language plpgsql security definer set search_path = public, pg_temp as $$
declare target public.review_rounds;
begin
  select * into target from public.review_rounds where id = round_id;
  if not found then raise exception 'Review round not found' using errcode = 'P0002'; end if;
  if not public.can_manage_review(round_id) then raise exception 'No active coordinator assignment for this review scope' using errcode = '42501'; end if;
  return target;
end; $$;
revoke all on function public.assert_review_manager(uuid) from public;

create or replace function public.save_review_availability(round_id uuid, entries jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare round public.review_rounds; item jsonb;
begin
  round := public.assert_review_manager(round_id);
  if round.status <> 'draft' then raise exception 'Only draft reviews may change availability' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(round_id::text, 0));
  delete from public.faculty_availability where review_round_id = round_id;
  for item in select * from jsonb_array_elements(entries) loop
    if not exists (select 1 from public.faculty f where f.id = (item->>'facultyId')::uuid and f.department_id = round.department_id) then raise exception 'Faculty outside review department' using errcode = '22023'; end if;
    insert into public.faculty_availability(review_round_id, faculty_id, available_start, available_end, available, note) values (round_id, (item->>'facultyId')::uuid, nullif(item->>'availableStart','')::time, nullif(item->>'availableEnd','')::time, coalesce((item->>'available')::boolean,true), nullif(item->>'note',''));
  end loop;
  insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_review_availability','review_rounds',round_id::text);
  return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.save_review_availability(uuid,jsonb) from public;
grant execute on function public.save_review_availability(uuid,jsonb) to authenticated;

-- Creates or edits one review configuration. Review rounds are independent;
-- round sequencing, labels, and additional constraints live in `name`/`rules`.
create or replace function public.save_review_round(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_id uuid := nullif(payload ->> 'id', '')::uuid;
  target public.review_rounds;
  dept_id uuid := nullif(payload ->> 'departmentId', '')::uuid;
  cycle_id uuid := nullif(payload ->> 'cycleId', '')::uuid;
  type_value text := payload ->> 'projectType';
  review_day date := nullif(payload ->> 'reviewDate', '')::date;
  requested_panels integer := nullif(payload ->> 'panelCount', '')::integer;
  requested_size integer := coalesce(nullif(payload ->> 'panelSize', '')::integer, 2);
  review_name text := nullif(trim(payload ->> 'name'), '');
begin
  if dept_id is null or cycle_id is null or review_day is null or review_name is null then
    raise exception 'Department, cycle, review name, and review date are required' using errcode = '22023';
  end if;
  if type_value not in ('mini', 'major') or requested_panels is null or requested_panels < 1 or requested_size < 1 then
    raise exception 'Invalid project type, panel count, or panel size' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.departments d join public.academic_cycles c on c.institution_id = d.institution_id
    where d.id = dept_id and c.id = cycle_id and review_day between c.start_date and c.end_date
  ) then
    raise exception 'Review date must be within the selected department academic cycle' using errcode = '22023';
  end if;

  if target_id is null then
    if not exists (select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = dept_id and a.cycle_id = cycle_id and a.project_type = type_value and a.active) then
      raise exception 'No active coordinator assignment for this review scope' using errcode = '42501';
    end if;
    insert into public.review_rounds(department_id, cycle_id, project_type, name, review_date, start_time, end_time, panel_count, panel_size, rules, status, created_by)
    values (dept_id, cycle_id, type_value, review_name, review_day, nullif(payload ->> 'startTime','')::time, nullif(payload ->> 'endTime','')::time, requested_panels, requested_size, coalesce(payload -> 'rules', '{}'::jsonb), 'draft', auth.uid())
    returning * into target;
    insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'create_review_round', 'review_rounds', target.id::text);
  else
    target := public.assert_review_manager(target_id);
    if target.status <> 'draft' then raise exception 'Published or locked reviews cannot be modified' using errcode = '55000'; end if;
    if target.department_id <> dept_id or target.cycle_id <> cycle_id or target.project_type <> type_value then
      raise exception 'Review scope is immutable; create a new review round instead' using errcode = '22023';
    end if;
    update public.review_rounds set name = review_name, review_date = review_day, start_time = nullif(payload ->> 'startTime','')::time, end_time = nullif(payload ->> 'endTime','')::time, panel_count = requested_panels, panel_size = requested_size, rules = coalesce(payload -> 'rules', '{}'::jsonb), updated_at = now() where id = target_id returning * into target;
    insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'update_review_round', 'review_rounds', target.id::text);
  end if;
  if target.start_time is not null and target.end_time is not null and target.start_time >= target.end_time then raise exception 'Review end time must be after start time' using errcode = '22023'; end if;
  return jsonb_build_object('ok', true, 'id', target.id, 'status', target.status);
end;
$$;
revoke all on function public.save_review_round(jsonb) from public;
grant execute on function public.save_review_round(jsonb) to authenticated;

-- Replaces only the draft panel formation for one review round. Payload shape:
-- { panels: [{ id, name, slotStart?, slotEnd?, facultyIds: [uuid, ...] }] }
create or replace function public.replace_draft_review_panels(target_round_id uuid, payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  round_row public.review_rounds;
  panel_row jsonb;
  faculty_value text;
  panel_id uuid;
  slot_start_value time;
  slot_end_value time;
  submitted_count integer;
  panel_faculty_count integer;
begin
  round_row := public.assert_review_manager(target_round_id);
  if round_row.status <> 'draft' then raise exception 'Only draft reviews may replace panels' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_round_id::text, 0));
  submitted_count := jsonb_array_length(coalesce(payload -> 'panels', '[]'::jsonb));
  if submitted_count <> round_row.panel_count then raise exception 'Panel payload count must equal configured panel count' using errcode = '22023'; end if;
  if submitted_count = 0 then raise exception 'At least one panel is required' using errcode = '22023'; end if;

  -- Validate all payload values before deleting any existing draft formation.
  for panel_row in select * from jsonb_array_elements(payload -> 'panels') loop
    panel_id := nullif(panel_row ->> 'id', '')::uuid;
    slot_start_value := coalesce(nullif(panel_row ->> 'slotStart','')::time, round_row.start_time);
    slot_end_value := coalesce(nullif(panel_row ->> 'slotEnd','')::time, round_row.end_time);
    if panel_id is null or nullif(trim(panel_row ->> 'name'),'') is null then raise exception 'Every panel requires an id and name' using errcode = '22023'; end if;
    if (slot_start_value is null) <> (slot_end_value is null) or (slot_start_value is not null and slot_start_value >= slot_end_value) then raise exception 'Panel time windows are invalid' using errcode = '22023'; end if;
    panel_faculty_count := jsonb_array_length(coalesce(panel_row -> 'facultyIds', '[]'::jsonb));
    if panel_faculty_count <> round_row.panel_size then raise exception 'Each panel must match the configured panel size' using errcode = '22023'; end if;
    for faculty_value in select jsonb_array_elements_text(panel_row -> 'facultyIds') loop
      if not exists (select 1 from public.faculty f where f.id = faculty_value::uuid and f.department_id = round_row.department_id) then raise exception 'Panel includes faculty outside the review department' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(payload -> 'panels') p, jsonb_array_elements_text(p -> 'facultyIds') fid where fid = faculty_value group by fid having count(*) > 1) then raise exception 'A faculty member cannot appear in multiple panels in one review' using errcode = '22023'; end if;
      if not exists (select 1 from public.faculty_availability a where a.review_round_id = target_round_id and a.faculty_id = faculty_value::uuid and a.available and (slot_start_value is null or (a.available_start is null or a.available_start <= slot_start_value) and (a.available_end is null or a.available_end >= slot_end_value))) then raise exception 'Faculty availability does not cover the panel time' using errcode = '22023'; end if;
    end loop;
  end loop;

  delete from public.review_panels where review_round_id = target_round_id and status = 'draft';
  for panel_row in select * from jsonb_array_elements(payload -> 'panels') loop
    panel_id := (panel_row ->> 'id')::uuid;
    insert into public.review_panels(id, review_round_id, name, slot_start, slot_end, status) values (panel_id, target_round_id, panel_row ->> 'name', coalesce(nullif(panel_row ->> 'slotStart','')::time, round_row.start_time), coalesce(nullif(panel_row ->> 'slotEnd','')::time, round_row.end_time), 'draft');
    for faculty_value in select jsonb_array_elements_text(panel_row -> 'facultyIds') loop
      insert into public.review_panel_faculty(panel_id, faculty_id) values (panel_id, faculty_value::uuid);
    end loop;
  end loop;
  insert into public.review_generation_history(review_round_id, generated_by, kind, details) values (target_round_id, auth.uid(), 'panel_generation', jsonb_build_object('panels', submitted_count));
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'replace_draft_review_panels', 'review_rounds', target_round_id::text);
  return jsonb_build_object('ok', true, 'panelsCreated', submitted_count);
end;
$$;
revoke all on function public.replace_draft_review_panels(uuid, jsonb) from public;
grant execute on function public.replace_draft_review_panels(uuid, jsonb) to authenticated;

create or replace function public.assign_review_panel_faculty(panel_id uuid, faculty_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.review_panels; r public.review_rounds;
begin
 select * into p from public.review_panels where id=panel_id; if not found then raise exception 'Panel not found'; end if; r:=public.assert_review_manager(p.review_round_id);
 if r.status <> 'draft' or p.status <> 'draft' then raise exception 'Only draft panels can change'; end if; perform pg_advisory_xact_lock(hashtextextended(r.id::text,0));
 if not exists(select 1 from public.faculty f where f.id=faculty_id and f.department_id=r.department_id) then raise exception 'Faculty outside review department'; end if;
 if exists(select 1 from public.review_panel_faculty pf join public.review_panels x on x.id=pf.panel_id where x.review_round_id=r.id and pf.faculty_id=faculty_id) then raise exception 'Faculty already assigned to this review'; end if;
 insert into public.review_panel_faculty(panel_id,faculty_id) values(panel_id,faculty_id); insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'assign_review_panel_faculty','review_panels',panel_id::text); return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.assign_review_panel_faculty(uuid,uuid) from public; grant execute on function public.assign_review_panel_faculty(uuid,uuid) to authenticated;

create or replace function public.assign_review_panel_project(panel_id uuid, project_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.review_panels; r public.review_rounds; pr public.projects;
begin
 select * into p from public.review_panels where id=panel_id; if not found then raise exception 'Panel not found'; end if; r:=public.assert_review_manager(p.review_round_id); if r.status <> 'draft' or p.status <> 'draft' then raise exception 'Only draft panels can change'; end if; perform pg_advisory_xact_lock(hashtextextended(r.id::text,0));
 select * into pr from public.projects where id=project_id; if not found or pr.department_id<>r.department_id or pr.cycle_id<>r.cycle_id or pr.project_type<>r.project_type then raise exception 'Project outside review scope'; end if;
 if exists(select 1 from public.review_panel_projects pp join public.review_panels x on x.id=pp.panel_id where x.review_round_id=r.id and (pp.project_id=project_id or pp.team_id=pr.team_id)) then raise exception 'Project or team already assigned'; end if;
 insert into public.review_panel_projects(panel_id,project_id,team_id) values(panel_id,project_id,pr.team_id); insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'assign_review_panel_project','review_panels',panel_id::text); return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.assign_review_panel_project(uuid,uuid) from public; grant execute on function public.assign_review_panel_project(uuid,uuid) to authenticated;

create or replace function public.transition_review(round_id uuid, next_status text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.review_rounds; prior text;
begin
 r:=public.assert_review_manager(round_id); prior:=case next_status when 'published' then 'draft' when 'locked' then 'published' when 'in_progress' then 'locked' when 'completed' then 'in_progress' else null end;
 if prior is null or r.status<>prior then raise exception 'Invalid review lifecycle transition'; end if; perform pg_advisory_xact_lock(hashtextextended(round_id::text,0));
 if next_status='published' and (not exists(select 1 from public.review_panels where review_round_id=round_id) or exists(select 1 from public.review_panels p where p.review_round_id=round_id and not exists(select 1 from public.review_panel_faculty f where f.panel_id=p.id) )) then raise exception 'Panels require faculty before publication'; end if;
 update public.review_rounds set status=next_status,updated_at=now() where id=round_id; update public.review_panels set status=case when next_status='published' then 'published' when next_status='locked' then 'locked' else status end where review_round_id=round_id;
 insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'transition_review','review_rounds',round_id::text||':'||next_status); return jsonb_build_object('ok',true,'status',next_status);
end; $$;
revoke all on function public.transition_review(uuid,text) from public; grant execute on function public.transition_review(uuid,text) to authenticated;

create or replace function public.submit_review_evaluation(round_id uuid, panel_id uuid, project_id uuid, scores jsonb, feedback text, submit boolean default true)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare faculty_id uuid; total numeric;
begin
 select f.id into faculty_id from public.faculty f join public.review_panel_faculty pf on pf.faculty_id=f.id where pf.panel_id=panel_id and f.user_id=auth.uid(); if faculty_id is null then raise exception 'Faculty is not assigned to this panel' using errcode='42501'; end if;
 if not exists(select 1 from public.review_panels p join public.review_panel_projects pp on pp.panel_id=p.id join public.review_rounds r on r.id=p.review_round_id where p.id=panel_id and p.review_round_id=round_id and pp.project_id=project_id and r.status in ('locked','in_progress')) then raise exception 'Project is not evaluatable in this panel'; end if;
 select coalesce(sum((scores->>c.id::text)::numeric),0) into total from public.review_rubric_criteria c where c.review_round_id=round_id;
 insert into public.review_evaluations(review_round_id,panel_id,project_id,faculty_id,scores,total_score,feedback,status,submitted_at) values(round_id,panel_id,project_id,faculty_id,scores,total,feedback,case when submit then 'submitted' else 'draft' end,case when submit then now() else null end)
 on conflict(review_round_id,panel_id,project_id,faculty_id) do update set scores=excluded.scores,total_score=excluded.total_score,feedback=excluded.feedback,status=excluded.status,submitted_at=excluded.submitted_at,updated_at=now();
 insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'submit_review_evaluation','review_evaluations',project_id::text); return jsonb_build_object('ok',true,'total',total);
end; $$;
revoke all on function public.submit_review_evaluation(uuid,uuid,uuid,jsonb,text,boolean) from public; grant execute on function public.submit_review_evaluation(uuid,uuid,uuid,jsonb,text,boolean) to authenticated;

create or replace function public.swap_review_panel_faculty(first_assignment_id uuid, second_assignment_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.review_panel_faculty; b public.review_panel_faculty; pa public.review_panels; pb public.review_panels; r public.review_rounds; fa uuid; fb uuid;
begin
 select * into a from public.review_panel_faculty where id=first_assignment_id; select * into b from public.review_panel_faculty where id=second_assignment_id; if not found or a.panel_id=b.panel_id then raise exception 'Select assignments from different panels'; end if; select * into pa from public.review_panels where id=a.panel_id; select * into pb from public.review_panels where id=b.panel_id; if pa.review_round_id<>pb.review_round_id then raise exception 'Assignments are outside one review'; end if; r:=public.assert_review_manager(pa.review_round_id); if r.status<>'draft' or pa.status<>'draft' or pb.status<>'draft' then raise exception 'Only draft panels can be swapped'; end if; perform pg_advisory_xact_lock(hashtextextended(r.id::text,0)); fa:=a.faculty_id; fb:=b.faculty_id; update public.review_panel_faculty set faculty_id=null where id in(first_assignment_id,second_assignment_id); update public.review_panel_faculty set faculty_id=case when id=first_assignment_id then fb else fa end where id in(first_assignment_id,second_assignment_id); insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'swap_review_panel_faculty','review_rounds',r.id::text); return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.swap_review_panel_faculty(uuid,uuid) from public; grant execute on function public.swap_review_panel_faculty(uuid,uuid) to authenticated;

create or replace function public.swap_review_panel_projects(first_assignment_id uuid, second_assignment_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.review_panel_projects; b public.review_panel_projects; pa public.review_panels; pb public.review_panels; r public.review_rounds; project_a uuid; team_a uuid; project_b uuid; team_b uuid;
begin
  select * into a from public.review_panel_projects where id = first_assignment_id;
  select * into b from public.review_panel_projects where id = second_assignment_id;
  if not found or a.panel_id = b.panel_id then raise exception 'Select assignments from different panels' using errcode = '22023'; end if;
  select * into pa from public.review_panels where id = a.panel_id;
  select * into pb from public.review_panels where id = b.panel_id;
  if pa.review_round_id <> pb.review_round_id then raise exception 'Assignments are outside one review' using errcode = '42501'; end if;
  r := public.assert_review_manager(pa.review_round_id);
  if r.status <> 'draft' or pa.status <> 'draft' or pb.status <> 'draft' then raise exception 'Only draft panels can be swapped' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(r.id::text, 0));
  if not exists (select 1 from public.projects p where p.id = a.project_id and p.team_id = a.team_id and p.department_id = r.department_id and p.cycle_id = r.cycle_id and p.project_type = r.project_type)
     or not exists (select 1 from public.projects p where p.id = b.project_id and p.team_id = b.team_id and p.department_id = r.department_id and p.cycle_id = r.cycle_id and p.project_type = r.project_type) then
    raise exception 'Project assignment is outside the review scope' using errcode = '22023';
  end if;
  -- A project/team cannot already exist on its destination panel; this guards
  -- against malformed historic rows even though normal assignment prevents it.
  if exists (select 1 from public.review_panel_projects x where x.panel_id = a.panel_id and x.id <> a.id and (x.project_id = b.project_id or x.team_id = b.team_id))
     or exists (select 1 from public.review_panel_projects x where x.panel_id = b.panel_id and x.id <> b.id and (x.project_id = a.project_id or x.team_id = a.team_id)) then
    raise exception 'Destination panel already contains that project or team' using errcode = '22023';
  end if;
  project_a := a.project_id; team_a := a.team_id; project_b := b.project_id; team_b := b.team_id;
  update public.review_panel_projects set project_id = project_b, team_id = team_b where id = a.id;
  update public.review_panel_projects set project_id = project_a, team_id = team_a where id = b.id;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'swap_review_panel_projects', 'review_rounds', r.id::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.swap_review_panel_projects(uuid,uuid) from public;
grant execute on function public.swap_review_panel_projects(uuid,uuid) to authenticated;

-- Atomically replaces the ordered rubric for one draft review. Existing criteria
-- retain their IDs when supplied; omitted criteria are deleted as part of the
-- same transaction, so coordinators cannot leave a partially edited rubric.
create or replace function public.replace_review_rubric(round_id uuid, criteria jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  round_row public.review_rounds;
  item jsonb;
  criterion_id uuid;
  criterion_title text;
  criterion_max_score numeric;
  criterion_weight numeric;
  criterion_count integer;
  position_value integer := 0;
begin
  if jsonb_typeof(criteria) <> 'array' then
    raise exception 'Rubric criteria must be an array' using errcode = '22023';
  end if;
  criterion_count := jsonb_array_length(criteria);
  if criterion_count = 0 then
    raise exception 'A review rubric requires at least one criterion' using errcode = '22023';
  end if;

  round_row := public.assert_review_manager(round_id);
  perform pg_advisory_xact_lock(hashtextextended(round_id::text, 0));
  round_row := public.assert_review_manager(round_id);
  if round_row.status <> 'draft' then
    raise exception 'Only draft reviews may change rubric criteria' using errcode = '55000';
  end if;

  for item in select value from jsonb_array_elements(criteria) loop
    criterion_id := nullif(item ->> 'id', '')::uuid;
    criterion_title := nullif(trim(item ->> 'title'), '');
    criterion_max_score := nullif(item ->> 'maxScore', '')::numeric;
    criterion_weight := coalesce(nullif(item ->> 'weight', '')::numeric, 1);
    if criterion_title is null or char_length(criterion_title) > 160 then
      raise exception 'Each criterion needs a title of 160 characters or fewer' using errcode = '22023';
    end if;
    if criterion_max_score is null or criterion_max_score <= 0 or criterion_weight <= 0 then
      raise exception 'Criterion maximum score and weight must be greater than zero' using errcode = '22023';
    end if;
    if criterion_id is not null and not exists (
      select 1 from public.review_rubric_criteria c where c.id = criterion_id and c.review_round_id = round_id
    ) then
      raise exception 'A rubric criterion does not belong to this review' using errcode = '22023';
    end if;
  end loop;

  delete from public.review_rubric_criteria where review_round_id = round_id;
  position_value := 0;
  for item in select value from jsonb_array_elements(criteria) loop
    criterion_id := nullif(item ->> 'id', '')::uuid;
    insert into public.review_rubric_criteria(id, review_round_id, title, max_score, weight, position)
    values (
      coalesce(criterion_id, gen_random_uuid()), round_id, trim(item ->> 'title'),
      (item ->> 'maxScore')::numeric, coalesce(nullif(item ->> 'weight', '')::numeric, 1), position_value
    );
    position_value := position_value + 1;
  end loop;
  insert into public.audit_logs(actor_id, action, entity, details)
  values (auth.uid(), 'replace_review_rubric', 'review_rounds', round_id::text || ':' || criterion_count::text);
  return jsonb_build_object('ok', true, 'criteriaCount', criterion_count);
end;
$$;
revoke all on function public.replace_review_rubric(uuid, jsonb) from public;
grant execute on function public.replace_review_rubric(uuid, jsonb) to authenticated;

-- Project edits retain the established save_project API, but validate the
-- project lifecycle and both the existing and requested formation scopes.
create or replace function public.save_project(payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  project_id uuid := nullif(payload ->> 'id', '')::uuid;
  target_team public.teams;
  target_faculty public.faculty;
  existing public.projects;
  can_manage_target boolean;
  can_manage_existing boolean;
  is_assigned_faculty boolean;
  requested_status text := coalesce(nullif(payload ->> 'status', ''), 'planning');
  requested_start date := nullif(payload ->> 'startDate', '')::date;
  requested_end date := nullif(payload ->> 'endDate', '')::date;
begin
  if nullif(trim(payload ->> 'title'), '') is null then
    raise exception 'Project title is required' using errcode = '22023';
  end if;
  if requested_status not in ('planning', 'active', 'review', 'completed', 'on_hold') then
    raise exception 'Invalid project status' using errcode = '22023';
  end if;
  if requested_start is not null and requested_end is not null and requested_end < requested_start then
    raise exception 'Project end date cannot precede start date' using errcode = '22023';
  end if;

  select * into target_team from public.teams where id = nullif(payload ->> 'teamId', '')::uuid;
  if not found or target_team.status = 'draft' then
    raise exception 'Select a published or locked team' using errcode = '22023';
  end if;
  select * into target_faculty from public.faculty where id = nullif(payload ->> 'facultyId', '')::uuid and department_id = target_team.department_id;
  if not found or target_team.faculty_id is distinct from target_faculty.id then
    raise exception 'Project faculty must be the selected team guide' using errcode = '22023';
  end if;
  if payload ->> 'type' <> target_team.project_type or nullif(payload ->> 'cycleId', '')::uuid <> target_team.cycle_id or nullif(payload ->> 'departmentId', '')::uuid <> target_team.department_id then
    raise exception 'Project relationships must match its team formation scope' using errcode = '22023';
  end if;
  can_manage_target := public.current_role() = 'admin' or exists (
    select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = target_team.department_id and a.cycle_id = target_team.cycle_id and a.project_type = target_team.project_type and a.active
  );

  if project_id is null then
    if not can_manage_target then raise exception 'Only the matching coordinator or admin can create a project' using errcode = '42501'; end if;
    insert into public.projects(title, domain, objectives, scope, project_type, cycle_id, department_id, team_id, faculty_id, status, progress, start_date, end_date)
    values (trim(payload ->> 'title'), nullif(payload ->> 'domain',''), nullif(payload ->> 'objectives',''), nullif(payload ->> 'scope',''), target_team.project_type, target_team.cycle_id, target_team.department_id, target_team.id, target_faculty.id, requested_status, 0, requested_start, requested_end)
    returning id into project_id;
    insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'create_project', 'projects', project_id::text);
  else
    select * into existing from public.projects where id = project_id;
    if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
    can_manage_existing := public.current_role() = 'admin' or exists (
      select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = existing.department_id and a.cycle_id = existing.cycle_id and a.project_type = existing.project_type and a.active
    );
    is_assigned_faculty := exists (select 1 from public.faculty f where f.id = existing.faculty_id and f.user_id = auth.uid());
    if not can_manage_existing and not is_assigned_faculty then raise exception 'You are not authorized to update this project' using errcode = '42501'; end if;
    if (target_team.id <> existing.team_id or target_faculty.id <> existing.faculty_id) and (not can_manage_existing or not can_manage_target) then
      raise exception 'Project reassignment requires coordinator access to both formation scopes' using errcode = '42501';
    end if;
    if is_assigned_faculty and not can_manage_existing and (target_team.id <> existing.team_id or target_faculty.id <> existing.faculty_id) then
      raise exception 'Faculty cannot reassign project relationships' using errcode = '42501';
    end if;
    update public.projects set title = trim(payload ->> 'title'), domain = nullif(payload ->> 'domain',''), objectives = nullif(payload ->> 'objectives',''), scope = nullif(payload ->> 'scope',''), project_type = target_team.project_type, cycle_id = target_team.cycle_id, department_id = target_team.department_id, team_id = target_team.id, faculty_id = target_faculty.id, status = requested_status, start_date = requested_start, end_date = requested_end where id = project_id;
    insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), case when existing.status <> requested_status then 'change_project_status' else 'update_project' end, 'projects', project_id::text);
  end if;
  return jsonb_build_object('ok', true, 'id', project_id);
end; $$;
revoke all on function public.save_project(jsonb) from public;
grant execute on function public.save_project(jsonb) to authenticated;

-- Deletion is deliberately limited to an unused planning project. Other
-- lifecycle states are retained for audit/history rather than cascaded away.
create or replace function public.delete_planning_project(project_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target public.projects;
begin
  select * into target from public.projects where id = project_id;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if target.status <> 'planning' then raise exception 'Only planning projects can be deleted' using errcode = '55000'; end if;
  if public.current_role() <> 'admin' and not exists (
    select 1 from public.coordinator_assignments a where a.user_id = auth.uid() and a.department_id = target.department_id and a.cycle_id = target.cycle_id and a.project_type = target.project_type and a.active
  ) then raise exception 'Only the matching coordinator or admin can delete a project' using errcode = '42501'; end if;
  if exists (select 1 from public.milestones where project_id = target.id)
    or exists (select 1 from public.tasks where project_id = target.id)
    or exists (select 1 from public.weekly_reports where project_id = target.id)
    or exists (select 1 from public.project_risks where project_id = target.id)
    or exists (select 1 from public.publications where project_id = target.id)
    or exists (select 1 from public.patents where project_id = target.id)
    or exists (select 1 from public.review_panel_projects where project_id = target.id)
    or exists (select 1 from public.review_evaluations where project_id = target.id) then
    raise exception 'Projects with linked work or review history cannot be deleted' using errcode = '55000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(project_id::text, 0));
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'delete_planning_project', 'projects', project_id::text);
  delete from public.projects where id = project_id;
  return jsonb_build_object('ok', true);
end; $$;
revoke all on function public.delete_planning_project(uuid) from public;
grant execute on function public.delete_planning_project(uuid) to authenticated;

alter table public.tasks add column if not exists description text;

create or replace function public.save_task(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare tid uuid:=nullif(payload->>'id','')::uuid; p public.projects; t public.tasks; owner uuid:=nullif(payload->>'ownerStudentId','')::uuid; manager boolean; owner_user boolean; progress_value int:=coalesce(nullif(payload->>'progress','')::int,0);
begin
 if nullif(trim(payload->>'title'),'') is null then raise exception 'Task title is required' using errcode='22023'; end if;
 if payload->>'priority' not in ('low','medium','high') or payload->>'status' not in ('todo','in_progress','blocked','done') or progress_value<0 or progress_value>100 then raise exception 'Invalid task priority, status, or progress' using errcode='22023'; end if;
 select * into p from public.projects where id=(payload->>'projectId')::uuid; if not found then raise exception 'Project not found' using errcode='P0002'; end if;
 if not exists(select 1 from public.team_members where team_id=p.team_id and student_id=owner) then raise exception 'Task owner must be a member of the project team' using errcode='22023'; end if;
 manager:=public.current_role()='admin' or exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) or exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid());
 if tid is null then
   if not manager then raise exception 'Only a coordinator, admin, or project faculty can create tasks' using errcode='42501'; end if;
   insert into public.tasks(project_id,title,description,owner_student_id,priority,deadline,status,progress) values(p.id,trim(payload->>'title'),nullif(payload->>'description',''),owner,payload->>'priority',nullif(payload->>'deadline','')::date,payload->>'status',case when payload->>'status'='done' then 100 else progress_value end) returning id into tid;
 else
   select * into t from public.tasks where id=tid; if not found or t.project_id<>p.id then raise exception 'Task not found in project' using errcode='P0002'; end if;
   owner_user:=exists(select 1 from public.students s where s.id=t.owner_student_id and s.user_id=auth.uid());
   if not manager and not owner_user then raise exception 'You are not authorized to update this task' using errcode='42501'; end if;
   if not manager and (owner<>t.owner_student_id or trim(payload->>'title')<>t.title or coalesce(nullif(payload->>'description',''),'') is distinct from t.description or payload->>'priority'<>t.priority or nullif(payload->>'deadline','')::date is distinct from t.deadline) then raise exception 'Task owners may only update task status' using errcode='42501'; end if;
   update public.tasks set title=trim(payload->>'title'),description=nullif(payload->>'description',''),owner_student_id=owner,priority=payload->>'priority',deadline=nullif(payload->>'deadline','')::date,status=payload->>'status',progress=case when payload->>'status'='done' then 100 else progress_value end where id=tid;
 end if;
 insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),case when t.id is null then 'create_task' else 'update_task' end,'tasks',tid::text); return jsonb_build_object('ok',true,'id',tid);
end; $$;
revoke all on function public.save_task(jsonb) from public; grant execute on function public.save_task(jsonb) to authenticated;

create or replace function public.delete_task(task_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare t public.tasks; p public.projects; begin select * into t from public.tasks where id=task_id; if not found then raise exception 'Task not found'; end if; select * into p from public.projects where id=t.project_id; if public.current_role()<>'admin' and not exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) and not exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid()) then raise exception 'Only a coordinator, admin, or project faculty can delete tasks' using errcode='42501'; end if; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_task','tasks',task_id::text); delete from public.tasks where id=task_id; return jsonb_build_object('ok',true); end; $$;
revoke all on function public.delete_task(uuid) from public; grant execute on function public.delete_task(uuid) to authenticated;

create or replace function public.save_subtask(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare sid uuid:=nullif(payload->>'id','')::uuid; t public.tasks; p public.projects; manager boolean; owner_user boolean; begin if nullif(trim(payload->>'title'),'') is null then raise exception 'Subtask title is required'; end if; select * into t from public.tasks where id=(payload->>'taskId')::uuid; if not found then raise exception 'Task not found'; end if; select * into p from public.projects where id=t.project_id; manager:=public.current_role()='admin' or exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) or exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid()); owner_user:=exists(select 1 from public.students s where s.id=t.owner_student_id and s.user_id=auth.uid()); if not manager and not owner_user then raise exception 'Not authorized for this subtask' using errcode='42501'; end if; if sid is null then insert into public.subtasks(task_id,title,done) values(t.id,trim(payload->>'title'),coalesce((payload->>'done')::boolean,false)) returning id into sid; else update public.subtasks set title=trim(payload->>'title'),done=coalesce((payload->>'done')::boolean,false) where id=sid and task_id=t.id; if not found then raise exception 'Subtask not found'; end if; end if; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_subtask','subtasks',sid::text); return jsonb_build_object('ok',true,'id',sid); end; $$;
revoke all on function public.save_subtask(jsonb) from public; grant execute on function public.save_subtask(jsonb) to authenticated;

create or replace function public.delete_subtask(subtask_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare s public.subtasks; begin select * into s from public.subtasks where id=subtask_id; if not found then raise exception 'Subtask not found'; end if; perform public.save_subtask(jsonb_build_object('id',s.id,'taskId',s.task_id,'title',s.title,'done',s.done)); delete from public.subtasks where id=subtask_id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_subtask','subtasks',subtask_id::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.delete_subtask(uuid) from public; grant execute on function public.delete_subtask(uuid) to authenticated;

create unique index if not exists task_dependencies_unique_pair on public.task_dependencies(task_id, depends_on_task_id);

create or replace function public.save_task_dependency(target_task_id uuid, prerequisite_task_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare task_row public.tasks; prerequisite public.tasks; project_row public.projects;
begin
 if target_task_id=prerequisite_task_id then raise exception 'A task cannot depend on itself' using errcode='22023'; end if;
 select * into task_row from public.tasks where id=target_task_id; select * into prerequisite from public.tasks where id=prerequisite_task_id; if task_row.id is null or prerequisite.id is null or task_row.project_id<>prerequisite.project_id then raise exception 'Dependencies must use tasks in the same project' using errcode='22023'; end if;
 select * into project_row from public.projects where id=task_row.project_id;
 if public.current_role()<>'admin' and not exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=project_row.department_id and a.cycle_id=project_row.cycle_id and a.project_type=project_row.project_type and a.active) and not exists(select 1 from public.faculty f where f.id=project_row.faculty_id and f.user_id=auth.uid()) then raise exception 'Only a coordinator, admin, or project faculty can manage dependencies' using errcode='42501'; end if;
 if exists(with recursive chain(id) as (select depends_on_task_id from public.task_dependencies where task_id=prerequisite_task_id union select d.depends_on_task_id from public.task_dependencies d join chain c on d.task_id=c.id) select 1 from chain where id=target_task_id) then raise exception 'Dependency would create a cycle' using errcode='22023'; end if;
 insert into public.task_dependencies(task_id,depends_on_task_id) values(target_task_id,prerequisite_task_id) on conflict do nothing;
 if not found then raise exception 'Dependency already exists' using errcode='23505'; end if;
 insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'create_task_dependency','tasks',target_task_id::text||':'||prerequisite_task_id::text); return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.save_task_dependency(uuid,uuid) from public; grant execute on function public.save_task_dependency(uuid,uuid) to authenticated;

create or replace function public.delete_task_dependency(dependency_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare d public.task_dependencies; t public.tasks; p public.projects; begin select * into d from public.task_dependencies where id=dependency_id; if not found then raise exception 'Dependency not found'; end if; select * into t from public.tasks where id=d.task_id; select * into p from public.projects where id=t.project_id; if public.current_role()<>'admin' and not exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) and not exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid()) then raise exception 'Not authorized to remove dependency' using errcode='42501'; end if; delete from public.task_dependencies where id=dependency_id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_task_dependency','tasks',dependency_id::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.delete_task_dependency(uuid) from public; grant execute on function public.delete_task_dependency(uuid) to authenticated;

alter table public.milestones add column if not exists description text;
alter table public.milestones add column if not exists start_date date;
alter table public.milestones add column if not exists end_date date;

create or replace function public.save_milestone(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare mid uuid:=nullif(payload->>'id','')::uuid; p public.projects; manager boolean; start_value date:=nullif(payload->>'startDate','')::date; end_value date:=coalesce(nullif(payload->>'endDate','')::date,nullif(payload->>'dueDate','')::date);
begin
 if nullif(trim(payload->>'title'),'') is null or end_value is null or payload->>'status' not in ('upcoming','completed','missed') then raise exception 'Milestone title, end date, and valid status are required' using errcode='22023'; end if;
 if start_value is not null and end_value<start_value then raise exception 'Milestone end date cannot precede start date' using errcode='22023'; end if;
 select * into p from public.projects where id=(payload->>'projectId')::uuid; if not found then raise exception 'Project not found'; end if;
 manager:=public.current_role()='admin' or exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) or exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid()); if not manager then raise exception 'Not authorized to manage milestones' using errcode='42501'; end if;
 if mid is null then insert into public.milestones(project_id,title,description,start_date,end_date,due_date,status) values(p.id,trim(payload->>'title'),nullif(payload->>'description',''),start_value,end_value,end_value,payload->>'status') returning id into mid; else update public.milestones set title=trim(payload->>'title'),description=nullif(payload->>'description',''),start_date=start_value,end_date=end_value,due_date=end_value,status=payload->>'status' where id=mid and project_id=p.id; if not found then raise exception 'Milestone not found'; end if; end if;
 insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_milestone','milestones',mid::text); return jsonb_build_object('ok',true,'id',mid); end; $$;
revoke all on function public.save_milestone(jsonb) from public; grant execute on function public.save_milestone(jsonb) to authenticated;
create or replace function public.delete_milestone(milestone_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare m public.milestones; begin select * into m from public.milestones where id=milestone_id; if not found then raise exception 'Milestone not found'; end if; perform public.save_milestone(jsonb_build_object('id',m.id,'projectId',m.project_id,'title',m.title,'description',m.description,'startDate',m.start_date,'endDate',m.end_date,'dueDate',m.due_date,'status',m.status)); delete from public.milestones where id=milestone_id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_milestone','milestones',milestone_id::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.delete_milestone(uuid) from public; grant execute on function public.delete_milestone(uuid) to authenticated;
create or replace function public.update_project_progress(project_id uuid, progress_value int) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare p public.projects; begin if progress_value<0 or progress_value>100 then raise exception 'Progress must be between 0 and 100' using errcode='22023'; end if; select * into p from public.projects where id=project_id; if not found then raise exception 'Project not found'; end if; if public.current_role()<>'admin' and not exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) and not exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid()) then raise exception 'Not authorized to update progress' using errcode='42501'; end if; update public.projects set progress=progress_value where id=p.id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'update_project_progress','projects',p.id::text||':'||progress_value::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.update_project_progress(uuid,int) from public; grant execute on function public.update_project_progress(uuid,int) to authenticated;

create or replace function public.save_weekly_report(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare rid uuid:=nullif(payload->>'id','')::uuid; p public.projects; existing public.weekly_reports; author boolean; requested_status text:=coalesce(nullif(payload->>'status',''),'draft');
begin
 if nullif(trim(payload->>'content'),'') is null then raise exception 'Report content is required'; end if;
 if requested_status not in ('draft','submitted') then raise exception 'Reports may only be saved as draft or submitted' using errcode='22023'; end if;
 select * into p from public.projects where id=(payload->>'projectId')::uuid; if not found then raise exception 'Project not found'; end if;
 author:=exists(select 1 from public.team_members tm join public.students s on s.id=tm.student_id where tm.team_id=p.team_id and s.user_id=auth.uid()); if not author then raise exception 'Only project team members may write reports' using errcode='42501'; end if;
 if rid is null then
   insert into public.weekly_reports(project_id,week_of,submitted_by,content,status,submitted_at) values(p.id,coalesce(nullif(payload->>'weekOf','')::date,current_date),auth.uid(),trim(payload->>'content'),requested_status,now()) returning id into rid;
 else
   select * into existing from public.weekly_reports where id=rid;
   if not found or existing.project_id<>p.id or existing.submitted_by<>auth.uid() or existing.status not in ('draft','rejected') then raise exception 'Only your draft or rejected report may be edited' using errcode='42501'; end if;
   update public.weekly_reports set content=trim(payload->>'content'),week_of=coalesce(nullif(payload->>'weekOf','')::date,week_of),status=requested_status where id=rid;
 end if;
 insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_weekly_report','weekly_reports',rid::text);
 return jsonb_build_object('ok',true,'id',rid);
end; $$;
revoke all on function public.save_weekly_report(jsonb) from public; grant execute on function public.save_weekly_report(jsonb) to authenticated;
create or replace function public.review_weekly_report(report_id uuid, decision text, feedback text) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare r public.weekly_reports; p public.projects; f uuid; begin if decision not in ('approved','rejected') then raise exception 'Invalid review decision'; end if; select * into r from public.weekly_reports where id=report_id; select * into p from public.projects where id=r.project_id; select id into f from public.faculty where id=p.faculty_id and user_id=auth.uid(); if f is null then raise exception 'Only the assigned faculty may review this report' using errcode='42501'; end if; if r.status<>'submitted' then raise exception 'Only submitted reports may be reviewed'; end if; update public.weekly_reports set status=decision where id=report_id; insert into public.reviews(report_id,faculty_id,decision,feedback) values(report_id,f,decision,nullif(feedback,'')); insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'review_weekly_report','weekly_reports',report_id::text||':'||decision); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.review_weekly_report(uuid,text,text) from public; grant execute on function public.review_weekly_report(uuid,text,text) to authenticated;

create or replace function public.save_project_risk(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare p public.projects; begin if payload->>'level' not in ('low','medium','high') or coalesce((payload->>'score')::int,-1)<0 or coalesce((payload->>'score')::int,101)>100 then raise exception 'Invalid risk level or score' using errcode='22023'; end if; select * into p from public.projects where id=(payload->>'projectId')::uuid; if not found then raise exception 'Project not found'; end if; if public.current_role()<>'admin' and not exists(select 1 from public.coordinator_assignments a where a.user_id=auth.uid() and a.department_id=p.department_id and a.cycle_id=p.cycle_id and a.project_type=p.project_type and a.active) and not exists(select 1 from public.faculty f where f.id=p.faculty_id and f.user_id=auth.uid()) then raise exception 'Not authorized to refresh project risk' using errcode='42501'; end if; delete from public.project_risks where project_id=p.id; insert into public.project_risks(project_id,level,score,reasons,updated_at) values(p.id,payload->>'level',(payload->>'score')::int,coalesce(array(select jsonb_array_elements_text(payload->'reasons')),array[]::text[]),now()); insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_project_risk','project_risks',p.id::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.save_project_risk(jsonb) from public; grant execute on function public.save_project_risk(jsonb) to authenticated;

-- Scheduled risk refresh is a separate trusted server path. It accepts no arbitrary
-- project state from users, and rechecks the Feature 1 gate plus the Feature 6
-- eligibility rule at the persistence boundary.
create or replace function public.save_scheduled_project_risk(target_project_id uuid, risk_level text, risk_score int, risk_reasons text[])
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.projects;
begin
  if auth.role() <> 'service_role' then raise exception 'Trusted scheduler required' using errcode='42501'; end if;
  if risk_level is null or risk_level not in ('low','medium','high') or risk_score is null or risk_score < 0 or risk_score > 100 then raise exception 'Invalid risk level or score' using errcode='22023'; end if;
  select * into p from public.projects where id=target_project_id for update;
  if not found then raise exception 'Project not found'; end if;
  if p.idea_approval_status is distinct from 'approved' or p.status is null or p.status not in ('active','review') then
    raise exception 'Project is not eligible for scheduled risk refresh' using errcode='55000';
  end if;
  delete from public.project_risks where project_id=p.id;
  insert into public.project_risks(project_id,level,score,reasons,updated_at)
    values(p.id,risk_level,risk_score,coalesce(risk_reasons,array[]::text[]),now());
  insert into public.audit_logs(actor_id,action,entity,details)
    values(null,'save_project_risk','project_risks',p.id::text||':scheduled');
  return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.save_scheduled_project_risk(uuid,text,int,text[]) from public, anon, authenticated;
grant execute on function public.save_scheduled_project_risk(uuid,text,int,text[]) to service_role;

-- Scheduled report persistence rechecks eligibility while holding a lock on the
-- project row, closing the gap between the scheduler's enumeration and its insert.
create or replace function public.persist_scheduled_ai_weekly_report(
  target_project_id uuid, target_period_start date, target_period_end date, target_model text, target_report jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.projects; saved public.ai_weekly_performance_reports;
begin
  if auth.role() <> 'service_role' then raise exception 'Trusted scheduler required' using errcode='42501'; end if;
  if target_period_start is null or target_period_end is null or target_period_end <> target_period_start + 6 or extract(isodow from target_period_start) <> 1 then
    raise exception 'Invalid UTC reporting period' using errcode='22023';
  end if;
  if nullif(trim(target_model),'') is null or target_report is null or jsonb_typeof(target_report) <> 'object' then
    raise exception 'Invalid report data' using errcode='22023';
  end if;
  select * into p from public.projects where id=target_project_id for update;
  if not found then raise exception 'Project not found'; end if;
  if p.idea_approval_status is distinct from 'approved' or p.status is null or p.status not in ('active','review') then
    raise exception 'Project is not eligible for scheduled report generation' using errcode='55000';
  end if;
  insert into public.ai_weekly_performance_reports(project_id,period_start,period_end,generated_at,generated_by,model,report)
    values(p.id,target_period_start,target_period_end,now(),null,target_model,target_report)
    on conflict (project_id,period_start,period_end) do nothing returning * into saved;
  if found then return jsonb_build_object('outcome','created','report',to_jsonb(saved)); end if;
  select * into saved from public.ai_weekly_performance_reports
    where project_id=p.id and period_start=target_period_start and period_end=target_period_end;
  if not found then raise exception 'Unable to retrieve the existing report'; end if;
  return jsonb_build_object('outcome','existing','report',to_jsonb(saved));
end; $$;
revoke all on function public.persist_scheduled_ai_weekly_report(uuid,date,date,text,jsonb) from public, anon, authenticated;
grant execute on function public.persist_scheduled_ai_weekly_report(uuid,date,date,text,jsonb) to service_role;

create or replace function public.set_notification_read(notification_id uuid, read_value boolean) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ begin update public.notifications set read=read_value where id=notification_id and user_id=auth.uid(); if not found then raise exception 'Notification not found' using errcode='P0002'; end if; return jsonb_build_object('ok',true); end; $$;
revoke all on function public.set_notification_read(uuid,boolean) from public; grant execute on function public.set_notification_read(uuid,boolean) to authenticated;

-- Transactional domain-event notifications. Recipients are always resolved from
-- persisted relationships, and each trigger fires only on the relevant change.
create or replace function public.notify_project_event() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$ begin
  if tg_op='INSERT' or (new.team_id is distinct from old.team_id or new.faculty_id is distinct from old.faculty_id) then
    insert into public.notifications(user_id,title,body,kind) select f.user_id,'Project assigned',new.title,'project' from public.faculty f where f.id=new.faculty_id and f.user_id is not null;
    insert into public.notifications(user_id,title,body,kind) select s.user_id,'Project assigned',new.title,'project' from public.team_members tm join public.students s on s.id=tm.student_id where tm.team_id=new.team_id and s.user_id is not null;
  end if; return new; end; $$;
create or replace function public.notify_task_event() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$ begin if tg_op='INSERT' or new.owner_student_id is distinct from old.owner_student_id then insert into public.notifications(user_id,title,body,kind) select s.user_id,'Task assigned',new.title,'task' from public.students s where s.id=new.owner_student_id and s.user_id is not null; end if; return new; end; $$;
create or replace function public.notify_team_publication() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$ begin if old.status is distinct from new.status and new.status='published' then insert into public.notifications(user_id,title,body,kind) select s.user_id,'Team published',new.name,'project' from public.team_members tm join public.students s on s.id=tm.student_id where tm.team_id=new.id and s.user_id is not null; insert into public.notifications(user_id,title,body,kind) select f.user_id,'Team published',new.name,'project' from public.faculty f where f.id=new.faculty_id and f.user_id is not null; end if; return new; end; $$;
create or replace function public.notify_report_event() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$ declare p public.projects; begin select * into p from public.projects where id=new.project_id; if new.status='submitted' and (tg_op='INSERT' or old.status is distinct from new.status) then insert into public.notifications(user_id,title,body,kind) select f.user_id,'Weekly report submitted','A project report awaits review.','report' from public.faculty f where f.id=p.faculty_id and f.user_id is not null; elsif tg_op='UPDATE' and old.status is distinct from new.status and new.status in ('approved','rejected') then insert into public.notifications(user_id,title,body,kind) values(new.submitted_by,'Faculty feedback','Your weekly report was '||new.status||'.','feedback'); end if; return new; end; $$;
create or replace function public.notify_review_lifecycle() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$ begin if old.status is distinct from new.status and new.status in ('published','locked') then insert into public.notifications(user_id,title,body,kind) select f.user_id,'Review '||new.status,new.name,'review' from public.review_panels p join public.review_panel_faculty pf on pf.panel_id=p.id join public.faculty f on f.id=pf.faculty_id where p.review_round_id=new.id and f.user_id is not null; end if; return new; end; $$;
drop trigger if exists project_notification_event on public.projects; create trigger project_notification_event after insert or update on public.projects for each row execute function public.notify_project_event();
drop trigger if exists task_notification_event on public.tasks; create trigger task_notification_event after insert or update on public.tasks for each row execute function public.notify_task_event();
drop trigger if exists team_publication_notification on public.teams; create trigger team_publication_notification after update on public.teams for each row execute function public.notify_team_publication();
drop trigger if exists report_notification_event on public.weekly_reports; create trigger report_notification_event after insert or update on public.weekly_reports for each row execute function public.notify_report_event();
drop trigger if exists review_lifecycle_notification on public.review_rounds; create trigger review_lifecycle_notification after update on public.review_rounds for each row execute function public.notify_review_lifecycle();

-- BUGFIX: this function is security definer, so it bypasses the "publications team update" /
-- "publications faculty update" RLS split entirely -- before this fix it only checked
-- can_access_project() (true for any team member), so any student on the project could set
-- status to 'accepted'/'published' directly, with nothing left to actually enforce
-- "Faculty can verify..." (PRD Sec19). Only a status CHANGE into a verified state is
-- blocked for non-faculty -- re-saving a record whose status isn't moving (e.g. attaching
-- the acceptance mail to an already-accepted publication) is still allowed, so that
-- existing workflow keeps working.
create or replace function public.save_publication(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare rid uuid:=nullif(payload->>'id','')::uuid; existing public.publications; target_project_id uuid:=nullif(payload->>'projectId','')::uuid; mail_file_id uuid:=nullif(payload->>'acceptanceMailFileId','')::uuid; requested_status text:=payload->>'status'; is_faculty boolean; status_changing boolean; begin if nullif(trim(payload->>'title'),'') is null or nullif(trim(payload->>'authors'),'') is null or requested_status not in ('draft','submitted','under_review','accepted','published') then raise exception 'Publication title, authors, and valid status are required'; end if; if target_project_id is null or not public.can_access_project(target_project_id) then raise exception 'Invalid project scope' using errcode='42501'; end if; is_faculty := public.is_project_faculty(target_project_id); if rid is not null then select * into existing from public.publications where id=rid; if not found or existing.project_id is null or not public.can_access_project(existing.project_id) then raise exception 'Publication not found' using errcode='P0002'; end if; end if; status_changing := rid is null or existing.status is distinct from requested_status; if not is_faculty and status_changing and requested_status not in ('draft','submitted','under_review') then raise exception 'Only the assigned Faculty Guide may verify or publish this record' using errcode='42501'; end if; if mail_file_id is not null and not exists (select 1 from public.uploaded_files f where f.id=mail_file_id and f.related_type='publication' and (rid is null or f.related_id=rid)) then raise exception 'Acceptance mail must be uploaded against this publication first' using errcode='42501'; end if; if rid is null then insert into public.publications(project_id,title,authors,venue,doi,submission_date,publication_date,abstract_deadline,submission_deadline,acceptance_mail_file_id,status) values(target_project_id,trim(payload->>'title'),trim(payload->>'authors'),nullif(payload->>'venue',''),nullif(payload->>'doi',''),nullif(payload->>'submissionDate','')::date,nullif(payload->>'publicationDate','')::date,nullif(payload->>'abstractDeadline','')::date,nullif(payload->>'submissionDeadline','')::date,mail_file_id,requested_status) returning id into rid; else update public.publications set project_id=target_project_id,title=trim(payload->>'title'),authors=trim(payload->>'authors'),venue=nullif(payload->>'venue',''),doi=nullif(payload->>'doi',''),submission_date=nullif(payload->>'submissionDate','')::date,publication_date=nullif(payload->>'publicationDate','')::date,abstract_deadline=nullif(payload->>'abstractDeadline','')::date,submission_deadline=nullif(payload->>'submissionDeadline','')::date,acceptance_mail_file_id=coalesce(mail_file_id,existing.acceptance_mail_file_id),status=requested_status where id=rid; end if; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_publication','publications',rid::text); return jsonb_build_object('ok',true,'id',rid); end; $$;
revoke all on function public.save_publication(jsonb) from public; grant execute on function public.save_publication(jsonb) to authenticated;
-- BUGFIX: was gated by can_access_project() (any team member) instead of
-- is_project_faculty(), so any student could delete a publication outright.
create or replace function public.delete_publication(record_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare p public.publications; begin select * into p from public.publications where id=record_id; if not found then raise exception 'Publication not found' using errcode='P0002'; end if; if not public.is_project_faculty(p.project_id) then raise exception 'Only the assigned Faculty Guide may delete this publication' using errcode='42501'; end if; delete from public.publications where id=record_id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_publication','publications',record_id::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.delete_publication(uuid) from public; grant execute on function public.delete_publication(uuid) to authenticated;
-- BUGFIX: same issue as save_publication() above -- was security definer with no role check
-- beyond can_access_project(), so any team member could set a patent straight to 'granted'.
-- Same status_changing carve-out: a non-faculty re-save that doesn't move the status is fine.
create or replace function public.save_patent(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare rid uuid:=nullif(payload->>'id','')::uuid; existing public.patents; target_project_id uuid:=nullif(payload->>'projectId','')::uuid; requested_status text:=payload->>'status'; is_faculty boolean; status_changing boolean; begin if nullif(trim(payload->>'title'),'') is null or nullif(trim(payload->>'inventors'),'') is null or requested_status not in ('draft','filed','under_examination','granted','rejected') then raise exception 'Patent title, inventors, and valid status are required'; end if; if target_project_id is null or not public.can_access_project(target_project_id) then raise exception 'Invalid project scope' using errcode='42501'; end if; is_faculty := public.is_project_faculty(target_project_id); if rid is not null then select * into existing from public.patents where id=rid; if not found or existing.project_id is null or not public.can_access_project(existing.project_id) then raise exception 'Patent not found' using errcode='P0002'; end if; end if; status_changing := rid is null or existing.status is distinct from requested_status; if not is_faculty and status_changing and requested_status not in ('draft','filed') then raise exception 'Only the assigned Faculty Guide may move this patent past filing' using errcode='42501'; end if; if rid is null then insert into public.patents(project_id,title,inventors,filing_date,application_number,patent_office,grant_date,status) values(target_project_id,trim(payload->>'title'),trim(payload->>'inventors'),nullif(payload->>'filingDate','')::date,nullif(payload->>'number',''),nullif(payload->>'office',''),nullif(payload->>'grantDate','')::date,requested_status) returning id into rid; else update public.patents set project_id=target_project_id,title=trim(payload->>'title'),inventors=trim(payload->>'inventors'),filing_date=nullif(payload->>'filingDate','')::date,application_number=nullif(payload->>'number',''),patent_office=nullif(payload->>'office',''),grant_date=nullif(payload->>'grantDate','')::date,status=requested_status where id=rid; end if; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_patent','patents',rid::text); return jsonb_build_object('ok',true,'id',rid); end; $$;
revoke all on function public.save_patent(jsonb) from public; grant execute on function public.save_patent(jsonb) to authenticated;
-- BUGFIX: same issue as delete_publication() above.
create or replace function public.delete_patent(record_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare p public.patents; begin select * into p from public.patents where id=record_id; if not found then raise exception 'Patent not found' using errcode='P0002'; end if; if not public.is_project_faculty(p.project_id) then raise exception 'Only the assigned Faculty Guide may delete this patent' using errcode='42501'; end if; delete from public.patents where id=record_id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_patent','patents',record_id::text); return jsonb_build_object('ok',true); end; $$;
revoke all on function public.delete_patent(uuid) from public; grant execute on function public.delete_patent(uuid) to authenticated;

create or replace function public.save_uploaded_file(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  related_id uuid := nullif(payload->>'relatedId','')::uuid;
  related_type text := coalesce(nullif(payload->>'relatedType',''), 'project');
  target_project_id uuid;
  fid uuid;
  file_size int := nullif(payload->>'size','')::int;
  storage_path text := nullif(payload->>'storagePath','');
begin
  if related_type not in ('project','publication','patent','report') then
    raise exception 'Invalid file category' using errcode='22023';
  end if;
  -- Resolve the owning project for whichever record type the file is attached to, so a
  -- publication/patent/report attachment (e.g. an acceptance-mail upload, PRD §15) is
  -- scoped by the same can_access_project() check as a plain project file, rather than
  -- always being force-mapped onto related_type='project' as before.
  if related_type = 'project' then
    target_project_id := related_id;
  elsif related_type = 'publication' then
    select project_id into target_project_id from public.publications where id = related_id;
  elsif related_type = 'patent' then
    select project_id into target_project_id from public.patents where id = related_id;
  else
    select project_id into target_project_id from public.weekly_reports where id = related_id;
  end if;
  if target_project_id is null or not public.can_access_project(target_project_id) then raise exception 'Invalid file project scope' using errcode='42501'; end if;
  if storage_path is null or nullif(payload->>'name','') is null or file_size is null or file_size<0 then raise exception 'Valid file metadata is required' using errcode='22023'; end if;
  if storage_path !~ ('^' || auth.uid()::text || '/') then raise exception 'Files must be stored in the uploader folder' using errcode='42501'; end if;
  insert into public.uploaded_files(name,mime,size_bytes,related_type,related_id,uploaded_by,storage_path) values(payload->>'name',nullif(payload->>'mime',''),file_size,related_type,related_id,auth.uid(),storage_path) returning id into fid;
  insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'save_uploaded_file','uploaded_files',fid::text);
  return jsonb_build_object('ok',true,'id',fid);
end;
$$;
revoke all on function public.save_uploaded_file(jsonb) from public; grant execute on function public.save_uploaded_file(jsonb) to authenticated;
create or replace function public.delete_uploaded_file(file_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare f public.uploaded_files; begin select * into f from public.uploaded_files where id=file_id; if not found or (f.uploaded_by<>auth.uid() and public.current_role()<>'admin') then raise exception 'File not found' using errcode='P0002'; end if; delete from public.uploaded_files where id=file_id; insert into public.audit_logs(actor_id,action,entity,details) values(auth.uid(),'delete_uploaded_file','uploaded_files',file_id::text); return jsonb_build_object('ok',true,'storagePath',f.storage_path); end; $$;
revoke all on function public.delete_uploaded_file(uuid) from public; grant execute on function public.delete_uploaded_file(uuid) to authenticated;

-- Academic cycles are institution-wide administrative records. Creating the
-- next active cycle archives the prior active cycle in the same transaction.
create or replace function public.create_academic_cycle(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  institution_value uuid := nullif(payload->>'institutionId','')::uuid;
  cycle_name text := nullif(trim(payload->>'name'),'');
  start_value date := nullif(payload->>'startDate','')::date;
  end_value date := nullif(payload->>'endDate','')::date;
  cycle_id uuid;
begin
  if public.current_role() <> 'admin' then
    raise exception 'Only administrators may create academic cycles' using errcode='42501';
  end if;
  if institution_value is null or cycle_name is null or start_value is null or end_value is null then
    raise exception 'Institution, cycle name, start date, and end date are required' using errcode='22023';
  end if;
  if end_value <= start_value then
    raise exception 'Academic cycle end date must be after its start date' using errcode='22023';
  end if;
  if not exists (select 1 from public.institutions where id=institution_value) then
    raise exception 'Institution not found' using errcode='P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(institution_value::text, 0));
  if exists (select 1 from public.academic_cycles where institution_id=institution_value and lower(name)=lower(cycle_name)) then
    raise exception 'An academic cycle with this name already exists for the institution' using errcode='23505';
  end if;

  update public.academic_cycles set active=false where institution_id=institution_value and active;
  insert into public.academic_cycles(institution_id,name,start_date,end_date,active)
  values(institution_value,cycle_name,start_value,end_value,true)
  returning id into cycle_id;
  insert into public.audit_logs(actor_id,action,entity,details)
  values(auth.uid(),'create_academic_cycle','academic_cycles',format('id=%s institution=%s name=%s',cycle_id,institution_value,cycle_name));
  return jsonb_build_object('ok',true,'id',cycle_id);
end;
$$;
revoke all on function public.create_academic_cycle(jsonb) from public;
grant execute on function public.create_academic_cycle(jsonb) to authenticated;

-- Project idea approval is separate from the established project lifecycle status.
-- Existing projects predate the gate and must remain executable; new rows default pending.
alter table public.projects add column if not exists idea_approval_status text;
alter table public.projects add column if not exists idea_rejection_reason text;
update public.projects set idea_approval_status = 'approved' where idea_approval_status is null;
alter table public.projects alter column idea_approval_status set default 'pending';
alter table public.projects alter column idea_approval_status set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.projects'::regclass and conname = 'projects_idea_approval_status_check') then
    alter table public.projects add constraint projects_idea_approval_status_check check (idea_approval_status in ('pending','approved','rejected'));
  end if;
end $$;

-- Stop project lifecycle/progress writes from crossing into execution while the idea is
-- unapproved. This keeps the existing RPC surface and ProjectStatus values intact.
create or replace function public.enforce_project_idea_approval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' and new.idea_approval_status <> 'pending' then
    raise exception 'New projects must begin pending Faculty Guide approval' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and new.idea_approval_status is distinct from old.idea_approval_status then
    if new.idea_approval_status = 'pending' then
      if old.idea_approval_status not in ('pending','rejected') or not exists (
        select 1 from public.team_members tm join public.students s on s.id = tm.student_id
        where tm.team_id = old.team_id and s.user_id = auth.uid()
      ) then raise exception 'Only this project team may submit or resubmit its idea' using errcode = '42501'; end if;
    elsif new.idea_approval_status in ('approved','rejected') then
      if old.idea_approval_status <> 'pending' or not exists (
        select 1 from public.faculty f where f.id = old.faculty_id and f.user_id = auth.uid()
      ) then raise exception 'Only the assigned Faculty Guide may decide a pending idea' using errcode = '42501'; end if;
      if new.idea_approval_status = 'rejected' and nullif(trim(new.idea_rejection_reason), '') is null then raise exception 'A rejection reason is required' using errcode = '22023'; end if;
    else raise exception 'Invalid project idea approval state' using errcode = '22023'; end if;
  elsif tg_op = 'UPDATE' and new.idea_rejection_reason is distinct from old.idea_rejection_reason then
    if new.idea_approval_status <> 'pending' or not exists (
      select 1 from public.team_members tm join public.students s on s.id = tm.student_id
      where tm.team_id = old.team_id and s.user_id = auth.uid()
    ) then raise exception 'Only the project team may revise a rejected idea' using errcode = '42501'; end if;
  end if;
  if new.idea_approval_status <> 'approved' and new.status in ('active','review','completed') then
    raise exception 'The Faculty Guide must approve the project idea before project execution can proceed' using errcode = '55000';
  end if;
  if new.idea_approval_status <> 'approved' then
    if tg_op = 'INSERT' and new.progress > 0 then raise exception 'The Faculty Guide must approve the project idea before project progress can advance' using errcode = '55000'; end if;
    if tg_op = 'UPDATE' and coalesce(new.progress, 0) > coalesce(old.progress, 0) then raise exception 'The Faculty Guide must approve the project idea before project progress can advance' using errcode = '55000'; end if;
  end if;
  return new;
end; $$;
drop trigger if exists projects_require_idea_approval on public.projects;
create trigger projects_require_idea_approval before insert or update on public.projects
for each row execute function public.enforce_project_idea_approval();

create or replace function public.submit_project_idea(target_team_id uuid, idea_title text, idea_description text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.teams; p public.projects; project_id uuid;
begin
  if public.current_role() not in ('student','team_lead') then raise exception 'Only a student team member may submit a project idea' using errcode = '42501'; end if;
  if nullif(trim(idea_title), '') is null or nullif(trim(idea_description), '') is null then raise exception 'Project title and idea description are required' using errcode = '22023'; end if;
  select * into t from public.teams where id = target_team_id;
  if not found or t.status = 'draft' or t.faculty_id is null then raise exception 'Select a formed team with an assigned Faculty Guide' using errcode = '22023'; end if;
  if not exists (select 1 from public.team_members tm join public.students s on s.id = tm.student_id where tm.team_id = t.id and s.user_id = auth.uid()) then raise exception 'You are not a member of this team' using errcode = '42501'; end if;
  select * into p from public.projects where team_id = t.id order by start_date desc nulls last, id limit 1 for update;
  if found then
    if p.idea_approval_status = 'approved' then raise exception 'This project idea has already been approved' using errcode = '55000'; end if;
    update public.projects set title = trim(idea_title), objectives = trim(idea_description), idea_approval_status = 'pending', idea_rejection_reason = null where id = p.id;
    project_id := p.id;
  else
    insert into public.projects(title, objectives, project_type, cycle_id, department_id, team_id, faculty_id, status, progress, start_date, idea_approval_status)
    values (trim(idea_title), trim(idea_description), t.project_type, t.cycle_id, t.department_id, t.id, t.faculty_id, 'planning', 0, current_date, 'pending') returning id into project_id;
  end if;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'submit_project_idea', 'projects', project_id::text);
  return jsonb_build_object('ok', true, 'id', project_id, 'approvalStatus', 'pending');
end; $$;
revoke all on function public.submit_project_idea(uuid,text,text) from public;
grant execute on function public.submit_project_idea(uuid,text,text) to authenticated;

create or replace function public.review_project_idea(target_project_id uuid, decision text, rejection_reason text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.projects;
begin
  if decision not in ('approved','rejected') then raise exception 'Invalid project idea decision' using errcode = '22023'; end if;
  if decision = 'rejected' and nullif(trim(rejection_reason), '') is null then raise exception 'A rejection reason is required' using errcode = '22023'; end if;
  select * into p from public.projects where id = target_project_id for update;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.faculty f where f.id = p.faculty_id and f.user_id = auth.uid()) then raise exception 'Only the assigned Faculty Guide may review this idea' using errcode = '42501'; end if;
  if p.idea_approval_status <> 'pending' then raise exception 'Only pending project ideas may be reviewed' using errcode = '55000'; end if;
  update public.projects set idea_approval_status = decision, idea_rejection_reason = case when decision = 'rejected' then trim(rejection_reason) else null end where id = p.id;
  insert into public.audit_logs(actor_id, action, entity, details) values (auth.uid(), 'review_project_idea', 'projects', p.id::text || ':' || decision);
  insert into public.notifications(user_id, title, body, kind)
  select distinct s.user_id, 'Project idea ' || decision, case when decision = 'rejected' then trim(rejection_reason) else 'Your project idea was approved.' end, 'feedback'
  from public.team_members tm join public.students s on s.id = tm.student_id where tm.team_id = p.team_id and s.user_id is not null;
  return jsonb_build_object('ok', true, 'id', p.id, 'approvalStatus', decision);
end; $$;
revoke all on function public.review_project_idea(uuid,text,text) from public;
grant execute on function public.review_project_idea(uuid,text,text) to authenticated;

-- One narrow write trigger protects both save_task (SECURITY DEFINER) and direct table
-- writes allowed by the existing task RLS policy. SELECT/list behavior and RLS stay intact.
create or replace function public.require_approved_project_for_task_write()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare target_project_id uuid; approval_status text;
begin
  target_project_id := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
  select idea_approval_status into approval_status from public.projects where id = target_project_id;
  if approval_status is distinct from 'approved' then
    raise exception 'The Faculty Guide must approve the project idea before task work can proceed' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end; $$;
drop trigger if exists tasks_require_approved_project on public.tasks;
create trigger tasks_require_approved_project before insert or update or delete on public.tasks
for each row execute function public.require_approved_project_for_task_write();
