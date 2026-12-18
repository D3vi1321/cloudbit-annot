-- ============================================================================
-- claim_task(): atomic task locking for annotators
-- ============================================================================
-- Replaces the client-side "select pending -> conditional update" pattern.
-- Runs as SECURITY DEFINER so it can perform the lock without requiring a
-- broad UPDATE policy on pending tasks. The SELECT ... FOR UPDATE SKIP LOCKED
-- inside a single transaction guarantees two annotators can never claim the
-- same task.
-- ============================================================================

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
  -- Caller must be an annotator belonging to the project's organization.
  select p.org_id into v_org
  from public.projects p
  where p.id = p_project_id;

  if v_org is null
     or public.current_role() <> 'annotator'
     or public.current_org_id() <> v_org then
    raise exception 'not authorized to claim tasks in this project';
  end if;

  -- Grab the oldest pending task, skipping rows locked by concurrent claims.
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
      assigned_to = auth.uid()
  where id = v_task.id
  returning * into v_task;

  return v_task;
end;
$$;

-- Only authenticated users may execute it (the function itself enforces role).
grant execute on function public.claim_task(uuid) to authenticated;
revoke execute on function public.claim_task(uuid) from anon, public;
