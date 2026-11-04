-- =====================================================================
-- Child reports (2026-11-04)
--
-- After a lesson, whoever ran it writes a short report on each child who came: how it went
-- (great, good or hard) and, if they like, a note. One report per child per lesson.
--   * Reports stay inside the panel: parents never see them and anon has no access.
--   * Every member (admin or staff) reads them and writes new ones. The author changes their own;
--     admins change or delete any. Only the mood and the note can be changed.
--   * author_id and author_email are taken from the signed-in user and never change afterwards.
--     Staff cannot read the access list, so the email is kept with the report to show who wrote it.
--   * A report belongs to a seat (event_participants): it follows the seat if the seat moves and
--     goes away with it.
-- =====================================================================

create table public.child_reports (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  registration_id uuid not null references public.registrations (id) on delete cascade,
  mood text not null constraint child_reports_mood_check check (mood in ('great', 'good', 'hard')),
  note text constraint child_reports_note_check check (note is null or (btrim(note) <> '' and char_length(note) <= 2000)),
  author_id uuid references auth.users (id) on delete set null,
  author_email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint child_reports_one_per_seat unique (event_id, registration_id),
  constraint child_reports_seat_fkey foreign key (event_id, registration_id)
    references public.event_participants (event_id, registration_id) on update cascade on delete cascade
);

comment on table public.child_reports is 'How a lesson went for one child, written in the panel after the lesson. Never sent to parents.';
comment on column public.child_reports.mood is 'great, good or hard (Çok iyi, İyi, Zorlandı).';
comment on column public.child_reports.author_email is 'The writer''s email when the report was written, shown as the author.';

create index idx_child_reports_registration on public.child_reports using btree (registration_id, created_at desc);
create index idx_child_reports_created on public.child_reports using btree (created_at desc);
create index idx_child_reports_author on public.child_reports using btree (author_id);

-- The writer is whoever is signed in; afterwards the author and the time of writing stay as they were
create function public.set_child_report_author()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Without a signed-in user (the service role) the given values are kept
    if (select auth.uid()) is not null then
      new.author_id := (select auth.uid());
      new.author_email := coalesce(nullif(btrim((select auth.jwt()) ->> 'email'), ''), '');
    end if;
    new.created_at := now();
  else
    new.author_id := old.author_id;
    new.author_email := old.author_email;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.set_child_report_author() from public, anon, authenticated;

create trigger set_child_report_author before insert or update on public.child_reports
  for each row execute function public.set_child_report_author();
create trigger audit_child_reports after insert or delete or update on public.child_reports
  for each row execute function public.log_row_change();

alter table public.child_reports enable row level security;

create policy "Members read child reports" on public.child_reports for select to authenticated
  using ((select public.is_member() as is_member));
create policy "Members write child reports" on public.child_reports for insert to authenticated
  with check ((select public.is_member() as is_member) and author_id = (select auth.uid() as uid));
create policy "Authors and admins change child reports" on public.child_reports for update to authenticated
  using ((select public.is_admin() as is_admin) or ((select public.is_member() as is_member) and author_id = (select auth.uid() as uid)))
  with check ((select public.is_admin() as is_admin) or ((select public.is_member() as is_member) and author_id = (select auth.uid() as uid)));
create policy "Admins delete child reports" on public.child_reports for delete to authenticated
  using ((select public.is_admin() as is_admin));

revoke all on public.child_reports from public, anon, authenticated;
grant select, insert, delete on public.child_reports to authenticated;
grant update (mood, note) on public.child_reports to authenticated;
grant all on public.child_reports to service_role;

notify pgrst, 'reload schema';
