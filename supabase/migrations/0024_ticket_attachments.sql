-- =============================================================================
-- 0024 — Image attachments on tickets.
--
-- Binary data lives in Supabase Storage; Postgres holds only metadata. The
-- bucket is PRIVATE, so every read goes through a signed URL and every write
-- through the policies below.
--
-- Shape of the thing:
--
--   storage object   ticket-images/{ticket_id}/{uuid}.{ext}
--   metadata row     public.ticket_attachments
--
-- The path is not cosmetic. Putting the ticket id in the first path segment is
-- what lets a storage policy answer "may this person touch this file?" — it
-- parses the id back out and asks the same question the tickets policies ask.
-- Storage has no foreign keys, so the path IS the relationship.
--
-- Permissions deliberately mirror the ticket itself rather than inventing a
-- second model:
--
--   see an attachment      you can SELECT the ticket
--   add / delete one       you can UPDATE the ticket
--
-- which means staff act on any ticket in their project, a MEMBER only on the
-- ones they raised, and a VIEWER can look but not touch.
-- =============================================================================


-- =============================================================================
-- Helpers shared by the table policies and the storage policies.
-- =============================================================================

-- SECURITY INVOKER on purpose: the EXISTS runs as the caller, so the tickets
-- SELECT policy is what decides, and this can never drift out of step with it.
create or replace function public.can_view_ticket(p_ticket uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.tickets t where t.id = p_ticket)
$$;

-- The update side cannot use that trick — there is no way to "test" an UPDATE
-- policy with a SELECT — so this restates the tickets_update expression and
-- must be changed with it. SECURITY DEFINER so it can read the ticket row it is
-- judging, with the real check applied explicitly below.
create or replace function public.can_modify_ticket(p_ticket uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tickets t
    where t.id = p_ticket
      and public.is_active_user()
      and (
        public.is_admin()
        or public.is_project_staff(t.project_id)
        or (
          public.project_role_of(t.project_id) = 'MEMBER'
          and t.created_by = (select auth.uid())
        )
      )
  )
$$;

-- Pull the ticket id back out of a storage path, or null when the path is not
-- shaped like one. The null matters: a bare `::uuid` cast would RAISE on a
-- hand-crafted path such as "../etc/passwd/x.png", turning a denial into a
-- 500. Returning null makes the policy simply refuse.
create or replace function public.ticket_id_from_storage_path(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1]
         ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then ((storage.foldername(p_name))[1])::uuid
  end
$$;

revoke execute on function public.can_view_ticket(uuid) from public;
revoke execute on function public.can_modify_ticket(uuid) from public;
revoke execute on function public.ticket_id_from_storage_path(text) from public;
grant execute on function public.can_view_ticket(uuid) to authenticated;
grant execute on function public.can_modify_ticket(uuid) to authenticated;
grant execute on function public.ticket_id_from_storage_path(text) to authenticated;


-- =============================================================================
-- Metadata.
-- =============================================================================

create table if not exists public.ticket_attachments (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.tickets (id) on delete cascade,

  -- What the user called it, shown in the UI and used for the download name.
  -- Never used to build the storage path: a filename is user input, and letting
  -- it near a path is how you get traversal.
  file_name   text not null check (char_length(file_name) between 1 and 255),

  -- Path inside the bucket. Unique so the same object cannot be recorded twice.
  file_path   text not null unique,

  -- Size of what was actually STORED, after the browser compressed it — not the
  -- size of the file the user picked.
  file_size   integer not null check (file_size > 0),
  mime_type   text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),

  -- Kept so the gallery can reserve the right box before the image loads;
  -- nullable because a browser that cannot decode dimensions still uploads.
  width       integer check (width is null or width > 0),
  height      integer check (height is null or height > 0),

  -- Survives the uploader being deleted, same as project_members.added_by.
  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),

  -- The path must live under its own ticket's folder. Without this a row could
  -- claim a file belonging to another ticket and the storage policies — which
  -- trust the path — would happily serve it.
  constraint ticket_attachments_path_scoped
    check (file_path like (ticket_id::text || '/%'))
);

create index if not exists ticket_attachments_ticket_idx
  on public.ticket_attachments (ticket_id, created_at);


-- =============================================================================
-- Cap the number of images per ticket.
--
-- In a trigger rather than a policy because RLS cannot count sibling rows, and
-- the client-side check in lib/attachments/constants.ts is a courtesy that a
-- direct API call would skip. MUST be kept equal to MAX_ATTACHMENTS_PER_TICKET.
-- =============================================================================

create or replace function public.guard_ticket_attachment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit constant integer := 5;
  v_count integer;
begin
  select count(*) into v_count
  from public.ticket_attachments
  where ticket_id = new.ticket_id;

  if v_count >= v_limit then
    raise exception 'A ticket can have at most % images', v_limit
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists ticket_attachments_guard_insert on public.ticket_attachments;
create trigger ticket_attachments_guard_insert
  before insert on public.ticket_attachments
  for each row execute function public.guard_ticket_attachment_insert();


-- =============================================================================
-- RLS on the metadata table.
-- =============================================================================

alter table public.ticket_attachments enable row level security;

drop policy if exists ticket_attachments_select on public.ticket_attachments;
create policy ticket_attachments_select
  on public.ticket_attachments
  for select
  to authenticated
  using (public.can_view_ticket(ticket_id));

drop policy if exists ticket_attachments_insert on public.ticket_attachments;
create policy ticket_attachments_insert
  on public.ticket_attachments
  for insert
  to authenticated
  with check (
    public.can_modify_ticket(ticket_id)
    and uploaded_by = (select auth.uid())
  );

drop policy if exists ticket_attachments_delete on public.ticket_attachments;
create policy ticket_attachments_delete
  on public.ticket_attachments
  for delete
  to authenticated
  using (public.can_modify_ticket(ticket_id));

-- No UPDATE policy. An attachment is added or removed, never edited, which
-- keeps file_path, file_size and uploaded_by honest.


-- =============================================================================
-- The bucket.
--
-- private (public = false) so nothing is readable without a signed URL, with a
-- hard 5 MB ceiling and a MIME allow-list enforced by Storage itself — the
-- browser-side checks are for feedback, not for safety.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ticket-images',
  'ticket-images',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;


-- =============================================================================
-- Storage policies.
--
-- If this section errors with "must be owner of table objects", your project
-- does not grant the SQL editor ownership of storage.objects — create the four
-- equivalent policies from Storage -> Policies in the dashboard instead. The
-- rest of this migration is unaffected.
-- =============================================================================

drop policy if exists ticket_images_select on storage.objects;
create policy ticket_images_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'ticket-images'
    and public.can_view_ticket(public.ticket_id_from_storage_path(name))
  );

drop policy if exists ticket_images_insert on storage.objects;
create policy ticket_images_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'ticket-images'
    and public.can_modify_ticket(public.ticket_id_from_storage_path(name))
    -- Ties the object to the uploader, so the "owner" column cannot be spoofed
    -- to make a file look like someone else's.
    and owner = (select auth.uid())
  );

drop policy if exists ticket_images_delete on storage.objects;
create policy ticket_images_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'ticket-images'
    and public.can_modify_ticket(public.ticket_id_from_storage_path(name))
  );

-- Deliberately NO update policy: objects are write-once. Without it an upsert
-- could replace the bytes behind an existing, already-approved attachment row.
