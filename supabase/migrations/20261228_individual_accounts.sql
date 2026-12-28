begin;

create table if not exists public.ktantan_private_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null check (key in ('name', 'feed', 'sleep') or key like 'entry:%'),
  value jsonb not null,
  revision uuid not null default gen_random_uuid(),
  primary key (user_id, key)
);

alter table public.ktantan_private_records enable row level security;
revoke all on public.ktantan_private_records from public, anon, authenticated;

create or replace function public.ktantan_private_accounts_available()
returns boolean
language sql
immutable
set search_path = ''
as $$ select true $$;

create or replace function public.ktantan_private_snapshot()
returns table (key text, value jsonb, revision uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select record.key, record.value, record.revision
  from public.ktantan_private_records as record
  where record.user_id = (select auth.uid())
  order by record.key;
$$;

create or replace function public.ktantan_private_apply(p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  change jsonb;
  record_key text;
  current_revision uuid;
begin
  if account_id is null then
    raise insufficient_privilege using message = 'Authentication required';
  end if;

  -- Serialize writes from the same account, including writes for keys that don't exist yet.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text, 7128));
  for change in select value from pg_catalog.jsonb_array_elements(p_changes) loop
    record_key := change->>'key';
    if record_key is null or not (change ? 'value') or not (change ? 'revision') then
      raise invalid_parameter_value using message = 'Invalid record change';
    end if;

    select record.revision into current_revision
    from public.ktantan_private_records as record
    where record.user_id = account_id and record.key = record_key;

    if current_revision is distinct from (change->>'revision')::uuid then
      raise serialization_failure using message = 'Record revision changed';
    end if;

    if change->'value' = 'null'::jsonb then
      delete from public.ktantan_private_records as record
      where record.user_id = account_id and record.key = record_key;
    else
      insert into public.ktantan_private_records (user_id, key, value)
      values (account_id, record_key, change->'value')
      on conflict (user_id, key) do update
        set value = excluded.value, revision = pg_catalog.gen_random_uuid();
    end if;
  end loop;
end;
$$;

revoke all on function public.ktantan_private_accounts_available() from public, anon, authenticated;
grant execute on function public.ktantan_private_accounts_available() to anon, authenticated;
revoke all on function public.ktantan_private_snapshot() from public, anon, authenticated;
revoke all on function public.ktantan_private_apply(jsonb) from public, anon, authenticated;
grant execute on function public.ktantan_private_snapshot() to authenticated;
grant execute on function public.ktantan_private_apply(jsonb) to authenticated;

commit;
