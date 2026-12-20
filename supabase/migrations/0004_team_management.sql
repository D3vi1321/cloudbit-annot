-- ============================================================================
-- CloudBit Annot — Phase 3b: workforce management
-- ============================================================================
-- * profiles.is_active — admin can deactivate members
-- * profiles_update_admin_org — admins may update roles/active flags for
--   members of their own org (self-update policy already exists)
-- * claim_task() — rejects deactivated annotators
-- ============================================================================

alter table public.profiles
  add column if not exists is_active boolean not null default true;

create policy "profiles_update_admin_org" on public.profiles
  for update to authenticated
  using (
    org_id = public.current_org_id()
    and public.current_role() = 'admin'
  )
  with check (
    org_id = public.current_org_id()
    and public.current_role() = 'admin'
  );

-- Re-create claim_task with an is_active guard (same body as 0003 + check)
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

  -- Deactivated members cannot claim work
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active
  ) then
    raise exception 'account is deactivated';
  end if;

  -- Assignment enforcement (unchanged from 0003)
  if exists (select 1 from public.project_assignments where project_id = p_project_id)
     and not exists (
       select 1 from public.project_assignments
       where project_id = p_project_id and user_id = auth.uid()
     ) then
    raise exception 'not assigned to this project';
  end if;

  -- Stale-lock release (unchanged)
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
