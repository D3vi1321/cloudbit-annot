-- ============================================================================
-- CloudBit Annot — Row Level Security (RLS) hardening
-- ============================================================================
-- Scope: all access is restricted to rows belonging to the caller's
-- organization (profiles.org_id), further restricted by role.
--
-- Helper functions are SECURITY DEFINER so they can read `profiles`
-- without triggering recursive RLS evaluation on the profiles table.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------

create or replace function public.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select org_id from profiles where id = auth.uid()
$$;

create or replace function public.current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from profiles where id = auth.uid()
$$;

-- True when the given project belongs to the caller's organization.
create or replace function public.project_in_caller_org(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from projects p
    where p.id = p_project_id and p.org_id = public.current_org_id()
  )
$$;

-- True when the given task belongs to a project in the caller's organization.
create or replace function public.task_in_caller_org(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from tasks t
    join projects p on p.id = t.project_id
    where t.id = p_task_id and p.org_id = public.current_org_id()
  )
$$;

-- ---------------------------------------------------------------------------
-- Enable RLS
-- ---------------------------------------------------------------------------

alter table public.organizations enable row level security;
alter table public.profiles      enable row level security;
alter table public.projects      enable row level security;
alter table public.tasks         enable row level security;
alter table public.annotations   enable row level security;

-- ============================================================================
-- organizations
-- ============================================================================
-- Members can read their own org. Any authenticated user may create an org
-- (required for admin self-serve signup); membership is established via the
-- profiles row created by the handle_new_user trigger.
-- ============================================================================

create policy "orgs_select_member" on public.organizations
  for select to authenticated
  using (id = public.current_org_id());

create policy "orgs_insert_authenticated" on public.organizations
  for insert to authenticated
  with check (true);

-- ============================================================================
-- profiles
-- ============================================================================

create policy "profiles_select_same_org" on public.profiles
  for select to authenticated
  using (org_id = public.current_org_id());

create policy "profiles_insert_self" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

create policy "profiles_update_self" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ============================================================================
-- projects  (org-scoped; writes are admin-only)
-- ============================================================================

create policy "projects_select_same_org" on public.projects
  for select to authenticated
  using (org_id = public.current_org_id());

create policy "projects_insert_admin" on public.projects
  for insert to authenticated
  with check (
    org_id = public.current_org_id()
    and public.current_role() = 'admin'
  );

create policy "projects_update_admin" on public.projects
  for update to authenticated
  using (
    org_id = public.current_org_id()
    and public.current_role() = 'admin'
  )
  with check (
    org_id = public.current_org_id()
    and public.current_role() = 'admin'
  );

create policy "projects_delete_admin" on public.projects
  for delete to authenticated
  using (
    org_id = public.current_org_id()
    and public.current_role() = 'admin'
  );

-- ============================================================================
-- tasks  (org-scoped via project)
-- ============================================================================
-- Reads: any org member (dashboard counts, queues).
-- Writes:
--   admin    -> full control within org
--   reviewer -> may only flip submitted tasks to approved/rejected(pending)
--   annotator-> may only submit their own locked (in_progress) task.
--               Claiming is done exclusively through the claim_task() RPC.
-- ============================================================================

create policy "tasks_select_same_org" on public.tasks
  for select to authenticated
  using (public.task_in_caller_org(id));

create policy "tasks_insert_admin" on public.tasks
  for insert to authenticated
  with check (
    public.project_in_caller_org(project_id)
    and public.current_role() = 'admin'
  );

create policy "tasks_update" on public.tasks
  for update to authenticated
  using (
    public.task_in_caller_org(id)
    and (
      public.current_role() = 'admin'
      or (
        public.current_role() = 'reviewer'
        and status = 'submitted'
      )
      or (
        public.current_role() = 'annotator'
        and status = 'in_progress'
        and assigned_to = auth.uid()
      )
    )
  )
  with check (
    public.task_in_caller_org(id)
    and (
      public.current_role() = 'admin'
      or (
        public.current_role() = 'reviewer'
        and status in ('approved', 'pending')
      )
      or (
        public.current_role() = 'annotator'
        and assigned_to = auth.uid()
        and status = 'submitted'
      )
    )
  );

create policy "tasks_delete_admin" on public.tasks
  for delete to authenticated
  using (
    public.task_in_caller_org(id)
    and public.current_role() = 'admin'
  );

-- Protect admin/gold fields from non-admin modification. Annotators can update
-- their locked task row (e.g. status -> submitted) but cannot tamper with the
-- payload, gold flag/answer, or project linkage.
create or replace function public.protect_task_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_role() = 'admin' or auth.role() = 'service_role' then
    return new;
  end if;

  new.project_id  := old.project_id;
  new.payload     := old.payload;
  new.is_gold     := old.is_gold;
  new.gold_answer := old.gold_answer;
  return new;
end;
$$;

create trigger tasks_protect_fields
  before update on public.tasks
  for each row
  execute function public.protect_task_fields();

-- ============================================================================
-- annotations  (org-scoped via task -> project)
-- ============================================================================
-- Annotators insert their own results; reviewers/admins may update review
-- fields. Nobody deletes annotations.
-- ============================================================================

create policy "annotations_select_same_org" on public.annotations
  for select to authenticated
  using (public.task_in_caller_org(task_id));

create policy "annotations_insert_annotator" on public.annotations
  for insert to authenticated
  with check (
    annotator_id = auth.uid()
    and public.current_role() = 'annotator'
    and public.task_in_caller_org(task_id)
  );

create policy "annotations_update_reviewer" on public.annotations
  for update to authenticated
  using (
    public.task_in_caller_org(task_id)
    and public.current_role() in ('reviewer', 'admin')
  )
  with check (
    public.task_in_caller_org(task_id)
    and public.current_role() in ('reviewer', 'admin')
  );

-- Reviewer updates should only touch review fields; protect the annotation
-- content itself from tampering.
create or replace function public.protect_annotation_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_role() = 'admin' or auth.role() = 'service_role' then
    return new;
  end if;

  new.task_id      := old.task_id;
  new.annotator_id := old.annotator_id;
  new.result       := old.result;
  new.created_at   := old.created_at;
  return new;
end;
$$;

create trigger annotations_protect_fields
  before update on public.annotations
  for each row
  execute function public.protect_annotation_fields();

-- ============================================================================
-- Storage: `datasets` bucket
-- ============================================================================
-- Objects are stored under <project_id>/<filename>. Uploads are restricted to
-- org members for projects in their org. Reads go through public URLs, but we
-- still scope API-level select for completeness.
-- ============================================================================

create policy "datasets_insert_org_member" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'datasets'
    and exists (
      select 1 from public.projects p
      where p.id::text = (storage.foldername(name))[1]
        and p.org_id = public.current_org_id()
    )
  );

create policy "datasets_select_org_member" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'datasets'
    and exists (
      select 1 from public.projects p
      where p.id::text = (storage.foldername(name))[1]
        and p.org_id = public.current_org_id()
    )
  );
