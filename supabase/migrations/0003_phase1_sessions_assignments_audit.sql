-- ============================================================================
-- CloudBit Annot — Phase 1: assignments, sessions, audit, provenance, locks
-- ============================================================================
-- Adds:
--   * project_assignments  — per-annotator project/task-batch access control
--   * task_sessions        — active-time tracking + inactivity/script flags
--   * audit_logs           — admin-visible activity trail
--   * tasks.locked_by/locked_at + projects/tasks provenance columns
--   * claim_task() upgraded: stale-lock release, lock timestamps, assignment
--     enforcement, GUC bypass for field-protection trigger
--   * release_task() RPC — annotator self-release on inactivity/script kick
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. New columns
-- ---------------------------------------------------------------------------

alter table public.tasks
  add column if not exists locked_by uuid references auth.users(id) on delete set null,
  add column if not exists locked_at timestamptz;

alter table public.projects
  add column if not exists client_name text,
  add column if not exists data_source text not null default 'upload'
    check (data_source in ('upload', 'client_provided', 'connector', 'sample')),
  add column if not exists source_ref text;

-- Denormalized provenance copied onto each task for per-row export auditing.
alter table public.tasks
  add column if not exists client_name text;

-- ---------------------------------------------------------------------------
-- 2. New tables
-- ---------------------------------------------------------------------------

create table if not exists public.project_assignments (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (project_id, user_id)
);

create table if not exists public.task_sessions (
  id             uuid primary key default gen_random_uuid(),
  task_id        uuid not null references public.tasks(id) on delete cascade,
  annotator_id   uuid not null references public.profiles(id) on delete cascade,
  started_at     timestamptz not null default now(),
  ended_at       timestamptz,
  active_seconds integer not null default 0 check (active_seconds >= 0),
  status         text not null default 'active'
    check (status in ('active', 'submitted', 'timed_out', 'flagged_script')),
  flag_reason    text
);
create index if not exists task_sessions_task_idx    on public.task_sessions (task_id);
create index if not exists task_sessions_annotator_idx on public.task_sessions (annotator_id);
create index if not exists task_sessions_status_idx  on public.task_sessions (status);

create table if not exists public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  actor_id    uuid references public.profiles(id) on delete set null,
  action      text not null,
  entity_type text,
  entity_id   uuid,
  metadata    jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_logs_org_idx    on public.audit_logs (org_id);
create index if not exists audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------------

alter table public.project_assignments enable row level security;
alter table public.task_sessions       enable row level security;
alter table public.audit_logs          enable row level security;

-- project_assignments -------------------------------------------------------
-- Admins manage all assignments in their org. Members may read their own rows
-- (used by dashboards/claim checks).

create policy "pa_select" on public.project_assignments
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      public.current_role() = 'admin'
      and exists (
        select 1 from public.projects p
        where p.id = project_id and p.org_id = public.current_org_id()
      )
    )
  );

create policy "pa_insert_admin" on public.project_assignments
  for insert to authenticated
  with check (
    public.current_role() = 'admin'
    and public.project_in_caller_org(project_id)
  );

create policy "pa_delete_admin" on public.project_assignments
  for delete to authenticated
  using (
    public.current_role() = 'admin'
    and public.project_in_caller_org(project_id)
  );

-- task_sessions -------------------------------------------------------------
-- Annotators create/update only their own sessions. Admins and reviewers can
-- read sessions for tasks inside their org (flag review on analytics).

create policy "ts_select" on public.task_sessions
  for select to authenticated
  using (
    annotator_id = auth.uid()
    or (
      public.current_role() in ('admin', 'reviewer')
      and public.task_in_caller_org(task_id)
    )
  );

create policy "ts_insert_own" on public.task_sessions
  for insert to authenticated
  with check (
    annotator_id = auth.uid()
    and public.current_role() = 'annotator'
    and public.task_in_caller_org(task_id)
  );

create policy "ts_update_own" on public.task_sessions
  for update to authenticated
  using (annotator_id = auth.uid())
  with check (annotator_id = auth.uid());

-- audit_logs -----------------------------------------------------------------
-- Any org member may append audit events; only admin/reviewer may read them.

create policy "al_insert_member" on public.audit_logs
  for insert to authenticated
  with check (org_id = public.current_org_id());

create policy "al_select_admin_reviewer" on public.audit_logs
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and public.current_role() in ('admin', 'reviewer')
  );

-- ---------------------------------------------------------------------------
-- 4. Field-protection trigger: respect RPC bypass flag + protect lock fields
-- ---------------------------------------------------------------------------

create or replace function public.protect_task_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- claim_task()/release_task() set a transaction-local flag so their
  -- privileged field writes (locks, assignment) are not reverted here.
  if current_setting('app.task_rpc', true) = '1'
     or public.current_role() = 'admin'
     or auth.role() = 'service_role' then
    return new;
  end if;

  new.project_id   := old.project_id;
  new.payload      := old.payload;
  new.is_gold      := old.is_gold;
  new.gold_answer  := old.gold_answer;
  new.client_name  := old.client_name;
  new.locked_by    := old.locked_by;
  new.locked_at    := old.locked_at;
  new.assigned_to  := old.assigned_to;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. claim_task() — hardened
--    * releases stale locks (>15 min)
--    * enforces project_assignments when assignments exist
--    * stamps locked_by/locked_at
-- ---------------------------------------------------------------------------

create or replace function public.claim_task(p_project_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org    uuid;
  v_task   public.tasks;
begin
  perform set_config('app.task_rpc', '1', true);

  select p.org_id into v_org
  from public.projects p
  where p.id = p_project_id;

  if v_org is null
     or public.current_role() <> 'annotator'
     or public.current_org_id() <> v_org then
    raise exception 'not authorized to claim tasks in this project';
  end if;

  -- If the admin has restricted this project via assignments, the caller
  -- must have an explicit project_assignments row.
  if exists (select 1 from public.project_assignments where project_id = p_project_id)
     and not exists (
       select 1 from public.project_assignments
       where project_id = p_project_id and user_id = auth.uid()
     ) then
    raise exception 'not assigned to this project';
  end if;

  -- Auto-release locks older than 15 minutes so abandoned tasks return
  -- to the queue instead of staying stuck.
  update public.tasks
  set status = 'pending',
      assigned_to = null,
      locked_by = null,
      locked_at = null
  where project_id = p_project_id
    and status = 'in_progress'
    and locked_at is not null
    and locked_at < now() - interval '15 minutes';

  select * into v_task
  from public.tasks
  where project_id = p_project_id
    and status = 'pending'
  order by created_at asc
  limit 1
  for update skip locked;

  if not found then
    return null;
  end if;

  update public.tasks
  set status = 'in_progress',
      assigned_to = auth.uid(),
      locked_by = auth.uid(),
      locked_at = now()
  where id = v_task.id
  returning * into v_task;

  return v_task;
end;
$$;

grant execute on function public.claim_task(uuid) to authenticated;
revoke execute on function public.claim_task(uuid) from anon, public;

-- ---------------------------------------------------------------------------
-- 6. release_task() — annotator releases their own locked task
--    Used by the inactivity auto-kick and anti-script detector (Phase 2).
-- ---------------------------------------------------------------------------

create or replace function public.release_task(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform set_config('app.task_rpc', '1', true);

  if public.current_role() <> 'annotator' then
    raise exception 'only annotators can release tasks';
  end if;

  update public.tasks
  set status = 'pending',
      assigned_to = null,
      locked_by = null,
      locked_at = null
  where id = p_task_id
    and status = 'in_progress'
    and (assigned_to = auth.uid() or locked_by = auth.uid())
    and public.task_in_caller_org(p_task_id);

  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

grant execute on function public.release_task(uuid) to authenticated;
revoke execute on function public.release_task(uuid) from anon, public;

-- ---------------------------------------------------------------------------
-- 7. Helper: audit event writer (server-side convenience)
-- ---------------------------------------------------------------------------

create or replace function public.log_audit(
  p_action text,
  p_entity_type text default null,
  p_entity_id uuid default null,
  p_metadata jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if public.current_org_id() is null then
    raise exception 'no organization for caller';
  end if;

  insert into public.audit_logs (org_id, actor_id, action, entity_type, entity_id, metadata)
  values (public.current_org_id(), auth.uid(), p_action, p_entity_type, p_entity_id, p_metadata)
  returning id into v_id;

  return v_id;
end;
$$;

grant execute on function public.log_audit(text, text, uuid, jsonb) to authenticated;
revoke execute on function public.log_audit(text, text, uuid, jsonb) from anon, public;
