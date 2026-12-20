-- ============================================================================
-- CloudBit Annot — Phase 6: skip corrupted/empty tasks in claim_task()
-- ============================================================================
-- Tasks whose payload has no usable content (no media_url, prompt, text, or
-- pairwise responses) are quarantined: claim_task never returns them, so they
-- can't block annotator queues with blank "Prompt / Text" cards.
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

  -- Assignment enforcement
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
    -- Quarantine rows with no usable job content
    and (
      payload->>'media_url'   is not null
      or payload->>'prompt'   is not null
      or payload->>'text'     is not null
      or payload->>'response_a' is not null
      or payload->>'response_b' is not null
    )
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
