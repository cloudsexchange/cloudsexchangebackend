-- ---------------------------------------------------------------------------
-- Privileged profile field protection
--
-- profiles_update_self only constrains id = auth.uid(), which let any
-- authenticated user PATCH their own row and set role = 'admin' — instantly
-- satisfying public.is_admin() and unlocking every admin policy (treasury,
-- audit events, private profiles). The insert policy likewise only checks
-- id = auth.uid(), so a missing profile row could be created already-admin.
-- Server writes use the service role (auth.uid() is null) and admins keep
-- full control; everyone else is limited to role='user'/auth_mode='supabase'.
-- ---------------------------------------------------------------------------

create or replace function public.protect_profile_privileged_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Service-role writes carry no auth.uid(); admins pass is_admin().
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if TG_OP = 'INSERT' then
    if new.role <> 'user' or new.auth_mode <> 'supabase' then
      raise exception 'cannot create a profile with privileged fields';
    end if;
    return new;
  end if;

  if new.role is distinct from old.role
     or new.auth_mode is distinct from old.auth_mode then
    raise exception 'role and auth_mode cannot be modified by users';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_privileged on public.profiles;
create trigger profiles_protect_privileged
  before insert or update on public.profiles
  for each row execute function public.protect_profile_privileged_fields();
