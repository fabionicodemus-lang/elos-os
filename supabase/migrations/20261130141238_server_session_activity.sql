-- Session metadata, not business data. Never exposed as a Data API table.
create schema if not exists app_session_private;
revoke all on schema app_session_private from public, anon, authenticated, service_role;
grant usage on schema app_session_private to authenticated;

create table app_session_private.activity (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_active_at timestamptz not null default clock_timestamp(),
  expired_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index app_session_activity_user_idx on app_session_private.activity(user_id);
alter table app_session_private.activity enable row level security;
revoke all on app_session_private.activity from public, anon, authenticated, service_role;
-- Only the narrowly scoped function below can read/write these rows. No direct
-- client policy/grant: timestamps and ownership cannot be supplied by a caller.

create function app_session_private.sync_activity(p_activity boolean default false)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog
as $$
declare
  actor uuid := auth.uid();
  sid uuid;
  checked_at timestamptz;
  state app_session_private.activity%rowtype;
begin
  if actor is null or coalesce(auth.jwt()->>'session_id', '') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
    raise exception 'Sessão autenticada obrigatória.' using errcode='42501';
  end if;
  sid := (auth.jwt()->>'session_id')::uuid;
  -- A JWT alone is insufficient after revocation. Match both session and user,
  -- and respect Auth's own absolute session limit when configured.
  if not exists(select 1 from auth.sessions s where s.id=sid and s.user_id=actor
    and (s.not_after is null or s.not_after > clock_timestamp())) then
    return jsonb_build_object('status','expired','reason','revoked','remaining_ms',0);
  end if;
  insert into app_session_private.activity(session_id,user_id)
    values(sid,actor) on conflict(session_id) do nothing;
  select * into state from app_session_private.activity where session_id=sid and user_id=actor for update;
  if not found then raise exception 'Sessão indisponível.' using errcode='42501'; end if;
  checked_at := clock_timestamp();
  -- Check expiry BEFORE accepting activity. A click, reload, token refresh or
  -- delayed import request cannot revive a session whose deadline already passed.
  if state.expired_at is not null or checked_at >= state.last_active_at + interval '30 minutes' then
    update app_session_private.activity set expired_at=coalesce(expired_at,checked_at) where session_id=sid;
    return jsonb_build_object('status','expired','reason','idle','remaining_ms',0);
  end if;
  if p_activity is true then
    update app_session_private.activity set last_active_at=checked_at where session_id=sid;
    state.last_active_at := checked_at;
  end if;
  return jsonb_build_object('status','active','remaining_ms',
    least(1800000,greatest(1,ceil(extract(epoch from (state.last_active_at + interval '30 minutes' - checked_at))*1000)::integer)));
end;
$$;
revoke all on function app_session_private.sync_activity(boolean) from public, anon, authenticated, service_role;
grant execute on function app_session_private.sync_activity(boolean) to authenticated;

-- Exposed wrapper stays INVOKER; the definer implementation is in a private
-- schema with a fixed search_path and has no user/session/timestamp parameters.
create function public.sync_app_session_activity(p_activity boolean default false)
returns jsonb language sql volatile security invoker set search_path=pg_catalog
as $$ select app_session_private.sync_activity(p_activity); $$;
revoke all on function public.sync_app_session_activity(boolean) from public, anon, authenticated, service_role;
grant execute on function public.sync_app_session_activity(boolean) to authenticated;

comment on function public.sync_app_session_activity(boolean) is
  'Server-clock idle deadline for the authenticated JWT session. Polls never renew it; user activity or authorized processing does. Expired sessions cannot be revived.';
