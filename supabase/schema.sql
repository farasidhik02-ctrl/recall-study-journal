-- Recall database setup
-- Run this in Supabase SQL Editor while signed in as the project owner.
-- Notes are private to the authenticated owner. The website can update only
-- revision fields; note content is synchronised from the private GitHub repo.

create table if not exists public.daily_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  note_date date not null,
  body_md text not null default '',
  revision_step smallint not null default 0 check (revision_step between 0 and 6),
  next_review_date date not null,
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint daily_notes_one_per_day unique (user_id, note_date)
);

alter table public.daily_notes enable row level security;

drop policy if exists "Users can read their own daily notes" on public.daily_notes;
create policy "Users can read their own daily notes"
  on public.daily_notes for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can update revision state on their own notes" on public.daily_notes;
create policy "Users can update revision state on their own notes"
  on public.daily_notes for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.daily_notes from anon;
grant usage on schema public to authenticated, service_role;
grant select on public.daily_notes to authenticated;
grant update (revision_step, next_review_date, last_reviewed_at) on public.daily_notes to authenticated;
grant all on public.daily_notes to service_role;

-- Private image bucket. GitHub Actions uploads files using the server-only
-- service-role key. Authenticated users can create signed URLs only for
-- files inside their own UUID folder.
insert into storage.buckets (id, name, public)
values ('study-media', 'study-media', false)
on conflict (id) do update set public = false;

drop policy if exists "Users can read their own Recall media" on storage.objects;
create policy "Users can read their own Recall media"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'study-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- No browser insert/update/delete policies are needed. Only the GitHub Action
-- service-role credential can synchronise note content and upload media.
