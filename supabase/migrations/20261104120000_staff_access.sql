-- =====================================================================
-- Staff access (2026-11-04)
--
-- A second kind of panel account, "staff": someone who works with the children (writes their
-- reports) and must not see money. Staff read the children, their lessons and lessons left, the
-- calendar and the weekly themes; they write nothing.
--   * app_admins.role: 'admin' (everything, as before) or 'staff'. Existing rows stay admins.
--   * is_admin() is now true for admins only, so every existing policy and database function
--     stays admin-only without being touched. is_member() is true for both; my_role() says which.
--   * events, event_participants and weekly_themes hold no money: members read them directly.
--   * registrations, extension_history and package_types mix money with lesson facts. Their
--     policies stay admin-only; staff read them through registrations_basic,
--     extension_history_basic and package_types_basic: the same columns, with every payment
--     field and the free-text notes (they often carry payment details) always null. Each view is
--     security_invoker over a SECURITY DEFINER function that returns rows only to members.
--   * list_admins() also returns the role. grant_admin(email, role) gives access or changes the
--     role; without a role (the apps released before this) a new account becomes staff and an
--     existing one keeps its role.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Roles
-- ---------------------------------------------------------------------
alter table public.app_admins
  add column role text not null default 'admin'
  constraint app_admins_role_check check (role in ('admin', 'staff'));

comment on column public.app_admins.role is
  'admin: the whole panel. staff: children, lessons and the calendar without any money, read only.';

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_admins where user_id = (select auth.uid()) and role = 'admin');
$$;

create function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_admins where user_id = (select auth.uid()));
$$;

create function public.my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.app_admins where user_id = (select auth.uid());
$$;

revoke execute on function public.is_member() from public, anon;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.is_member() to authenticated, service_role;
grant execute on function public.my_role() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. The access list in Settings
-- ---------------------------------------------------------------------
drop function public.list_admins();

create function public.list_admins()
returns table (user_id uuid, email text, created_at timestamptz, is_self boolean, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_admin();
  return query
    select a.user_id, u.email::text, a.created_at, coalesce(a.user_id = (select auth.uid()), false), a.role
    from public.app_admins a
    join auth.users u on u.id = a.user_id
    order by a.created_at, u.email;
end;
$$;

drop function public.grant_admin(text);

create function public.grant_admin(p_email text, p_role text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  perform public.assert_admin();
  if p_role is not null and p_role not in ('admin', 'staff') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1;
  if v_user is null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  -- Someone must always be able to hand admin rights back: nobody takes their own away
  if v_user = (select auth.uid()) and p_role = 'staff' then
    raise exception 'cannot_change_self' using errcode = 'P0001';
  end if;
  insert into public.app_admins as a (user_id, created_by, role)
  values (v_user, (select auth.uid()), coalesce(p_role, 'staff'))
  on conflict (user_id) do update set role = coalesce(p_role, a.role);
  return v_user;
end;
$$;

revoke execute on function public.list_admins() from public, anon;
revoke execute on function public.grant_admin(text, text) from public, anon;
grant execute on function public.list_admins() to authenticated, service_role;
grant execute on function public.grant_admin(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. Tables without money: every member reads them
-- ---------------------------------------------------------------------
alter policy "Etkinlik görüntüleme politikası" on public.events using ((select public.is_member()));
alter policy "Katılımcı görüntüleme politikası" on public.event_participants using ((select public.is_member()));
alter policy "Haftalık konu görüntüleme politikası" on public.weekly_themes using ((select public.is_member()));

-- ---------------------------------------------------------------------
-- 4. Money-free views of the three mixed tables
-- ---------------------------------------------------------------------
create function public.member_registrations()
returns table (
  id uuid, registration_code text, student_id uuid, student_name text, student_age text,
  parent_id uuid, parent_name text, parent_phone text, package_id uuid, package_type text,
  package_start_date timestamptz, package_end_date timestamptz, payment_id uuid,
  payment_status text, payment_method text, payment_amount numeric, payment_date timestamptz,
  notes text, is_active boolean, created_at timestamptz, updated_at timestamptz,
  extension_count integer, last_extension_date timestamptz, initial_package_type text,
  initial_start_date timestamptz, initial_end_date timestamptz, initial_payment_method text,
  initial_payment_amount numeric, initial_notes text, extra_lessons integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.registration_code, r.student_id, r.student_name, r.student_age,
         r.parent_id, r.parent_name, r.parent_phone, r.package_id, r.package_type,
         r.package_start_date, r.package_end_date, null::uuid,
         null::text, null::text, null::numeric, null::timestamptz,
         null::text, r.is_active, r.created_at, r.updated_at,
         null::integer, null::timestamptz, r.initial_package_type,
         r.initial_start_date, r.initial_end_date, null::text,
         null::numeric, null::text, r.extra_lessons
  from public.registrations r
  where (select public.is_member());
$$;

create function public.member_extension_history()
returns table (
  id uuid, registration_id uuid, previous_end_date timestamptz, new_end_date timestamptz,
  extension_date timestamptz, previous_package_type text, new_package_type text,
  payment_status text, payment_method text, payment_amount numeric, payment_date timestamptz,
  notes text, created_at timestamptz, new_start_date timestamptz, previous_start_date timestamptz,
  previous_carried_lessons integer, previous_extra_lessons integer, added_extra_lessons integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.registration_id, e.previous_end_date, e.new_end_date,
         e.extension_date, e.previous_package_type, e.new_package_type,
         null::text, null::text, null::numeric, null::timestamptz,
         null::text, e.created_at, e.new_start_date, e.previous_start_date,
         e.previous_carried_lessons, e.previous_extra_lessons, e.added_extra_lessons
  from public.extension_history e
  where (select public.is_member());
$$;

create function public.member_package_types()
returns table (
  id uuid, code text, name_tr text, name_en text, name_uk text, lessons integer, family text,
  default_price numeric, sort_order integer, is_active boolean, updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.code, p.name_tr, p.name_en, p.name_uk, p.lessons, p.family,
         null::numeric, p.sort_order, p.is_active, p.updated_at
  from public.package_types p
  where (select public.is_member());
$$;

create view public.registrations_basic with (security_invoker = true) as
  select * from public.member_registrations();
create view public.extension_history_basic with (security_invoker = true) as
  select * from public.member_extension_history();
create view public.package_types_basic with (security_invoker = true) as
  select * from public.member_package_types();

comment on view public.registrations_basic is 'registrations for staff: payment fields and notes are always null.';
comment on view public.extension_history_basic is 'extension_history for staff: payment fields and notes are always null.';
comment on view public.package_types_basic is 'package_types for staff: default_price is always null.';

revoke all on public.registrations_basic, public.extension_history_basic, public.package_types_basic from public, anon, authenticated;
grant select on public.registrations_basic, public.extension_history_basic, public.package_types_basic to authenticated;

revoke execute on function public.member_registrations(), public.member_extension_history(), public.member_package_types() from public, anon;
grant execute on function public.member_registrations(), public.member_extension_history(), public.member_package_types() to authenticated, service_role;

notify pgrst, 'reload schema';
