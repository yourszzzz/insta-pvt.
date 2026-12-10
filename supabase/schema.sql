-- Bhavuu & Hribhu private couples journal.
-- Run in Supabase SQL Editor as project owner. Disable public email sign-ups in Auth settings.
-- This is safe to re-run over the original Us schema; it adds the new columns and tables.

create extension if not exists pgcrypto;

create table if not exists public.couple_members (
  id uuid primary key references auth.users(id) on delete cascade,
  slot smallint not null unique check (slot in (1, 2)),
  created_at timestamptz not null default now()
);

create or replace function public.is_couple_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.couple_members
    where id = (select auth.uid())
  );
$$;
revoke all on function public.is_couple_member() from public;
grant execute on function public.is_couple_member() to authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  avatar_path text,
  username text unique,
  bio text not null default '',
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists bio text not null default '';
create unique index if not exists profiles_username_unique on public.profiles(username) where username is not null;

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, username)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'display_name', ''), split_part(new.email, '@', 1)),
    null
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.create_profile_for_auth_user() from public;
drop trigger if exists create_profile_after_auth_signup on auth.users;
create trigger create_profile_after_auth_signup
  after insert on auth.users
  for each row execute function public.create_profile_for_auth_user();

insert into public.profiles (id, display_name)
select id, coalesce(nullif(raw_user_meta_data->>'display_name', ''), split_part(email, '@', 1))
from auth.users
on conflict (id) do nothing;

create table if not exists public.couple_settings (
  id boolean primary key default true check (id),
  cover_path text,
  updated_by uuid references public.couple_members(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.couple_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.couple_members(id) on delete cascade,
  caption text not null default '' check (char_length(caption) <= 2200),
  location_name text check (char_length(location_name) <= 200),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  created_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null))
);
alter table public.posts add column if not exists like_count bigint not null default 0;
alter table public.posts add column if not exists post_type text not null default 'photo';
alter table public.posts add column if not exists spotted_user_id uuid references public.couple_members(id) on delete set null;
alter table public.posts drop constraint if exists posts_post_type_check;
alter table public.posts add constraint posts_post_type_check check (post_type in ('photo', 'reel'));

create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  storage_path text not null,
  position bigint not null default 0,
  unique (post_id, position)
);
alter table public.post_media alter column position type bigint;
alter table public.post_media drop constraint if exists post_media_position_check;
alter table public.post_media add column if not exists bucket_id text not null default 'couple-media';
alter table public.post_media add column if not exists content_type text not null default 'image/jpeg';

create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.couple_members(id) on delete cascade,
  storage_path text not null,
  caption text not null default '' check (char_length(caption) <= 1000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
alter table public.stories add column if not exists bucket_id text not null default 'couple-media';
alter table public.stories add column if not exists content_type text not null default 'image/jpeg';

create or replace function public.set_story_expiry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.expires_at := new.created_at + interval '24 hours';
  return new;
end;
$$;
revoke all on function public.set_story_expiry() from public;
drop trigger if exists set_story_expiry_before_insert on public.stories;
create trigger set_story_expiry_before_insert
  before insert on public.stories
  for each row execute function public.set_story_expiry();

create table if not exists public.highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.couple_members(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 40),
  cover_path text,
  created_at timestamptz not null default now()
);

create table if not exists public.highlight_items (
  id uuid primary key default gen_random_uuid(),
  highlight_id uuid not null references public.highlights(id) on delete cascade,
  story_id uuid references public.stories(id) on delete set null,
  storage_path text not null,
  position integer not null default 0,
  unique (highlight_id, storage_path)
);
alter table public.highlight_items add column if not exists bucket_id text not null default 'couple-media';

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.couple_members(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  is_pinned boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists one_pinned_comment_per_post
  on public.comments(post_id) where is_pinned;

-- Each tap is an immutable like event; this intentionally has no per-user uniqueness constraint.
create table if not exists public.likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.couple_members(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.likes drop constraint if exists likes_post_id_user_id_key;
create index if not exists likes_post_id_idx on public.likes(post_id);

create or replace function public.increment_post_likes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.posts set like_count = like_count + 1 where id = new.post_id;
  return new;
end;
$$;
revoke all on function public.increment_post_likes() from public;
drop trigger if exists likes_increment_post_count on public.likes;
create trigger likes_increment_post_count
  after insert on public.likes
  for each row execute function public.increment_post_likes();
update public.posts p
set like_count = (select count(*) from public.likes l where l.post_id = p.id)
where p.like_count = 0;

create table if not exists public.story_reactions (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references public.couple_members(id) on delete cascade,
  emoji text not null check (char_length(emoji) <= 16),
  created_at timestamptz not null default now(),
  unique (story_id, user_id, emoji)
);
create table if not exists public.story_replies (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references public.couple_members(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create table if not exists public.story_views (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references public.couple_members(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  unique (story_id, user_id)
);
create table if not exists public.wishlist_pins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.couple_members(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  location_name text not null check (char_length(location_name) between 1 and 200),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  created_at timestamptz not null default now()
);

create table if not exists public.couple_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.couple_members(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  details text not null default '' check (char_length(details) <= 2000),
  category text not null default 'task'
    check (category in ('task', 'date', 'trip', 'surprise', 'bucket_list')),
  scheduled_for timestamptz,
  location_name text check (char_length(location_name) <= 200),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  image_path text,
  is_completed boolean not null default false,
  created_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null))
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.couple_members(id) on delete cascade,
  recipient_id uuid not null references public.couple_members(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  message_type text not null default 'text' check (message_type in ('text', 'media', 'heartbeat', 'coupon')),
  media_path text,
  media_content_type text,
  reply_to uuid references public.messages(id) on delete set null,
  coupon_title text,
  coupon_status text check (coupon_status in ('available', 'redeemed')),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id),
  check (
    (message_type = 'media' and media_path is not null)
    or (message_type <> 'media')
  ),
  check (
    (message_type = 'coupon' and coupon_title is not null and coupon_status is not null)
    or (message_type <> 'coupon')
  )
);
create index if not exists messages_created_idx on public.messages(created_at);
create index if not exists messages_recipient_unread_idx on public.messages(recipient_id, read_at);

create table if not exists public.heartbeat_events (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.couple_members(id) on delete cascade,
  recipient_id uuid not null references public.couple_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.couple_members(id) on delete cascade,
  actor_id uuid not null references public.couple_members(id) on delete cascade,
  type text not null check (type in ('like', 'comment', 'post', 'story', 'story_reply', 'trip_pin', 'plan', 'coupon')),
  entity_id uuid,
  route text not null default '/feed',
  message text not null,
  occurrence_count integer not null default 1 check (occurrence_count > 0),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (actor_id <> recipient_id)
);

create index if not exists notifications_inbox_idx
  on public.notifications(recipient_id, read_at, created_at desc);
create index if not exists notifications_grouped_likes_idx
  on public.notifications(recipient_id, actor_id, entity_id, created_at desc)
  where type = 'like' and read_at is null;

create or replace function public.create_partner_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid;
  recipient uuid;
  event_type text;
  event_entity uuid;
  spotted uuid;
  event_route text := '/feed';
  event_message text;
begin
  if tg_table_name = 'likes' then
    actor := new.user_id;
    event_entity := new.post_id;
    event_type := 'like';
    select user_id into recipient from public.posts where id = new.post_id;
    event_route := '/feed#post-' || new.post_id::text;
    event_message := 'sent hearts to your memory';
  elsif tg_table_name = 'comments' then
    actor := new.user_id;
    event_entity := new.post_id;
    event_type := 'comment';
    select user_id into recipient from public.posts where id = new.post_id;
    event_route := '/feed#post-' || new.post_id::text;
    event_message := 'left a note on your memory';
  elsif tg_table_name = 'post_media' then
    event_entity := new.post_id;
    event_type := 'post';
    select user_id, spotted_user_id into actor, spotted
      from public.posts where id = new.post_id;
    event_route := '/feed#post-' || new.post_id::text;
    event_message := case when spotted is not null then 'shared a Spotted memory' else 'shared a new memory' end;
  elsif tg_table_name = 'stories' then
    actor := new.user_id;
    event_entity := new.id;
    event_type := 'story';
    event_route := '/feed?story=' || new.id::text;
    event_message := 'added a new story';
  elsif tg_table_name = 'story_replies' then
    actor := new.user_id;
    event_entity := new.story_id;
    event_type := 'story_reply';
    select user_id into recipient from public.stories where id = new.story_id;
    event_route := '/feed?story=' || new.story_id::text;
    event_message := 'replied to your story';
  elsif tg_table_name = 'wishlist_pins' then
    actor := new.user_id;
    event_entity := new.id;
    event_type := 'trip_pin';
    event_route := '/map';
    event_message := 'added a future trip pin';
  elsif tg_table_name = 'couple_plans' then
    actor := new.user_id;
    event_entity := new.id;
    event_type := 'plan';
    event_route := '/plans';
    event_message := case new.category
      when 'date' then 'planned a date together'
      when 'trip' then 'planned a trip together'
      when 'surprise' then 'planned a surprise for you'
      when 'bucket_list' then 'added a bucket-list dream'
      else 'added a plan for you both'
    end;
  elsif tg_table_name = 'messages' and new.message_type = 'coupon' then
    actor := new.sender_id;
    recipient := new.recipient_id;
    event_entity := new.id;
    event_type := 'coupon';
    event_route := '/chat';
    event_message := 'sent you a date coupon';
  else
    return new;
  end if;

  if recipient is null then
    select id into recipient from public.couple_members where id <> actor limit 1;
  end if;
  if recipient is null or actor is null or recipient = actor then
    return new;
  end if;

  if event_type = 'like' then
    update public.notifications
    set occurrence_count = occurrence_count + 1,
        created_at = now()
    where recipient_id = recipient
      and actor_id = actor
      and type = 'like'
      and entity_id = event_entity
      and read_at is null
      and created_at > now() - interval '2 minutes';
    if found then
      return new;
    end if;
  elsif event_type = 'story' then
    update public.notifications
    set occurrence_count = occurrence_count + 1,
        entity_id = event_entity,
        created_at = now()
    where recipient_id = recipient
      and actor_id = actor
      and type = 'story'
      and read_at is null
      and created_at > now() - interval '2 minutes';
    if found then
      return new;
    end if;
  elsif event_type = 'post' and exists (
    select 1 from public.notifications
    where recipient_id = recipient
      and actor_id = actor
      and type = 'post'
      and entity_id = event_entity
  ) then
    return new;
  end if;

  insert into public.notifications (recipient_id, actor_id, type, entity_id, route, message)
  values (recipient, actor, event_type, event_entity, event_route, event_message);
  return new;
end;
$$;
revoke all on function public.create_partner_notification() from public;

drop trigger if exists notify_partner_like on public.likes;
create trigger notify_partner_like after insert on public.likes
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_comment on public.comments;
create trigger notify_partner_comment after insert on public.comments
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_post on public.posts;
drop trigger if exists notify_partner_post on public.post_media;
create trigger notify_partner_post after insert on public.post_media
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_story on public.stories;
create trigger notify_partner_story after insert on public.stories
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_story_reply on public.story_replies;
create trigger notify_partner_story_reply after insert on public.story_replies
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_trip_pin on public.wishlist_pins;
create trigger notify_partner_trip_pin after insert on public.wishlist_pins
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_plan on public.couple_plans;
create trigger notify_partner_plan after insert on public.couple_plans
  for each row execute function public.create_partner_notification();
drop trigger if exists notify_partner_coupon on public.messages;
create trigger notify_partner_coupon after insert on public.messages
  for each row execute function public.create_partner_notification();

create index if not exists posts_created_at_idx on public.posts(created_at desc);
create index if not exists stories_expires_at_idx on public.stories(expires_at);
create index if not exists post_media_post_id_idx on public.post_media(post_id, position);
create index if not exists comments_post_id_idx on public.comments(post_id, created_at);
create index if not exists highlight_items_album_idx on public.highlight_items(highlight_id, position);
create index if not exists couple_plans_schedule_idx on public.couple_plans(scheduled_for, created_at desc);

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'couple_members', 'profiles', 'couple_settings', 'posts', 'post_media',
    'stories', 'highlights', 'highlight_items', 'comments', 'likes',
    'story_reactions', 'story_replies', 'story_views', 'wishlist_pins', 'couple_plans',
    'messages', 'heartbeat_events', 'notifications'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
  end loop;
end $$;

grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.couple_members, public.profiles, public.couple_settings, public.posts,
  public.post_media, public.stories, public.highlights, public.highlight_items,
  public.comments, public.likes, public.story_reactions, public.story_replies,
  public.story_views, public.wishlist_pins, public.couple_plans, public.messages, public.heartbeat_events
to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

drop policy if exists "members read membership" on public.couple_members;
create policy "members read membership" on public.couple_members
  for select to authenticated using (public.is_couple_member());

drop policy if exists "members read profiles" on public.profiles;
create policy "members read profiles" on public.profiles
  for select to authenticated using (public.is_couple_member());
drop policy if exists "members update own profile" on public.profiles;
drop policy if exists "members update profiles" on public.profiles;
create policy "members update own profile" on public.profiles
  for update to authenticated using (public.is_couple_member() and id = (select auth.uid()))
  with check (public.is_couple_member() and id = (select auth.uid()));

drop policy if exists "members read couple settings" on public.couple_settings;
create policy "members read couple settings" on public.couple_settings
  for select to authenticated using (public.is_couple_member());
drop policy if exists "members update couple settings" on public.couple_settings;
create policy "members update couple settings" on public.couple_settings
  for update to authenticated using (public.is_couple_member())
  with check (public.is_couple_member());

drop policy if exists "members read posts" on public.posts;
create policy "members read posts" on public.posts for select to authenticated using (public.is_couple_member());
drop policy if exists "members create own posts" on public.posts;
create policy "members create own posts" on public.posts for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members update own posts" on public.posts;
create policy "members update own posts" on public.posts for update to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()))
  with check (public.is_couple_member() and user_id = (select auth.uid()));
revoke update on public.posts from authenticated;
grant update (caption, location_name, latitude, longitude) on public.posts to authenticated;
drop policy if exists "members delete own posts" on public.posts;
create policy "members delete own posts" on public.posts for delete to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read post media" on public.post_media;
create policy "members read post media" on public.post_media for select to authenticated using (public.is_couple_member());
drop policy if exists "members manage own post media" on public.post_media;
create policy "members manage own post media" on public.post_media for all to authenticated
  using (
    public.is_couple_member()
    and exists (select 1 from public.posts where posts.id = post_id and posts.user_id = (select auth.uid()))
  )
  with check (
    public.is_couple_member()
    and exists (select 1 from public.posts where posts.id = post_id and posts.user_id = (select auth.uid()))
  );

drop policy if exists "members read stories" on public.stories;
create policy "members read stories" on public.stories for select to authenticated using (public.is_couple_member());
drop policy if exists "members create own stories" on public.stories;
create policy "members create own stories" on public.stories for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members update own stories" on public.stories;
drop policy if exists "members delete own stories" on public.stories;
create policy "members delete own stories" on public.stories for delete to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read highlights" on public.highlights;
create policy "members read highlights" on public.highlights for select to authenticated using (public.is_couple_member());
drop policy if exists "members create highlights" on public.highlights;
create policy "members create highlights" on public.highlights for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members update highlights" on public.highlights;
create policy "members update highlights" on public.highlights for update to authenticated
  using (public.is_couple_member()) with check (public.is_couple_member());
drop policy if exists "members delete highlights" on public.highlights;
create policy "members delete highlights" on public.highlights for delete to authenticated
  using (public.is_couple_member());

drop policy if exists "members read highlight items" on public.highlight_items;
create policy "members read highlight items" on public.highlight_items for select to authenticated using (public.is_couple_member());
drop policy if exists "members manage highlight items" on public.highlight_items;
create policy "members manage highlight items" on public.highlight_items for all to authenticated
  using (public.is_couple_member()) with check (public.is_couple_member());

drop policy if exists "members read comments" on public.comments;
create policy "members read comments" on public.comments for select to authenticated using (public.is_couple_member());
drop policy if exists "members create own comments" on public.comments;
create policy "members create own comments" on public.comments for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members pin comments" on public.comments;
create policy "members pin comments" on public.comments for update to authenticated
  using (public.is_couple_member()) with check (public.is_couple_member());
revoke update on public.comments from authenticated;
grant update (is_pinned) on public.comments to authenticated;
drop policy if exists "members delete own comments" on public.comments;
create policy "members delete own comments" on public.comments for delete to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read likes" on public.likes;
create policy "members read likes" on public.likes for select to authenticated using (public.is_couple_member());
drop policy if exists "members create like events as self" on public.likes;
create policy "members create like events as self" on public.likes for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members remove own likes" on public.likes;
revoke update, delete on public.likes from authenticated;

drop policy if exists "members read story reactions" on public.story_reactions;
create policy "members read story reactions" on public.story_reactions for select to authenticated using (public.is_couple_member());
drop policy if exists "members react as self" on public.story_reactions;
create policy "members react as self" on public.story_reactions for all to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()))
  with check (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read story replies" on public.story_replies;
create policy "members read story replies" on public.story_replies for select to authenticated using (public.is_couple_member());
drop policy if exists "members reply as self" on public.story_replies;
create policy "members reply as self" on public.story_replies for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read story views" on public.story_views;
create policy "members read story views" on public.story_views for select to authenticated using (public.is_couple_member());
drop policy if exists "members mark own story views" on public.story_views;
create policy "members mark own story views" on public.story_views for all to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()))
  with check (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read wishlist pins" on public.wishlist_pins;
create policy "members read wishlist pins" on public.wishlist_pins for select to authenticated using (public.is_couple_member());
drop policy if exists "members create wishlist pins" on public.wishlist_pins;
create policy "members create wishlist pins" on public.wishlist_pins for insert to authenticated
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members update wishlist pins" on public.wishlist_pins;
create policy "members update wishlist pins" on public.wishlist_pins for update to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()))
  with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members delete wishlist pins" on public.wishlist_pins;
create policy "members delete wishlist pins" on public.wishlist_pins for delete to authenticated
  using (public.is_couple_member() and user_id = (select auth.uid()));

drop policy if exists "members read couple plans" on public.couple_plans;
create policy "members read couple plans" on public.couple_plans
  for select to authenticated using (public.is_couple_member());
drop policy if exists "members create couple plans" on public.couple_plans;
create policy "members create couple plans" on public.couple_plans
  for insert to authenticated with check (public.is_couple_member() and user_id = (select auth.uid()));
drop policy if exists "members update couple plans" on public.couple_plans;
create policy "members update couple plans" on public.couple_plans
  for update to authenticated using (public.is_couple_member()) with check (public.is_couple_member());
drop policy if exists "members delete couple plans" on public.couple_plans;
create policy "members delete couple plans" on public.couple_plans
  for delete to authenticated using (public.is_couple_member());

drop policy if exists "members read private messages" on public.messages;
create policy "members read private messages" on public.messages
  for select to authenticated using (public.is_couple_member());
drop policy if exists "members send messages as self" on public.messages;
create policy "members send messages as self" on public.messages
  for insert to authenticated with check (
    public.is_couple_member()
    and sender_id = (select auth.uid())
    and recipient_id in (select id from public.couple_members where id <> (select auth.uid()))
  );
drop policy if exists "recipient marks messages" on public.messages;
create policy "recipient marks messages" on public.messages
  for update to authenticated
  using (public.is_couple_member() and recipient_id = (select auth.uid()))
  with check (public.is_couple_member() and recipient_id = (select auth.uid()));
revoke update on public.messages from authenticated;
grant update (read_at, coupon_status) on public.messages to authenticated;

drop policy if exists "members read heartbeat events" on public.heartbeat_events;
create policy "members read heartbeat events" on public.heartbeat_events
  for select to authenticated using (public.is_couple_member());
drop policy if exists "members send heartbeat as self" on public.heartbeat_events;
create policy "members send heartbeat as self" on public.heartbeat_events
  for insert to authenticated with check (
    public.is_couple_member()
    and sender_id = (select auth.uid())
    and recipient_id in (select id from public.couple_members where id <> (select auth.uid()))
  );

drop policy if exists "members read own notifications" on public.notifications;
create policy "members read own notifications" on public.notifications
  for select to authenticated using (public.is_couple_member() and recipient_id = (select auth.uid()));
drop policy if exists "members mark own notifications read" on public.notifications;
create policy "members mark own notifications read" on public.notifications
  for update to authenticated using (public.is_couple_member() and recipient_id = (select auth.uid()))
  with check (public.is_couple_member() and recipient_id = (select auth.uid()));

drop policy if exists "couple can receive private typing" on realtime.messages;
create policy "couple can receive private typing" on realtime.messages
  for select to authenticated using (
    public.is_couple_member() and topic = 'couple-chat-typing'
  );
drop policy if exists "couple can send private typing" on realtime.messages;
create policy "couple can send private typing" on realtime.messages
  for insert to authenticated with check (
    public.is_couple_member() and topic = 'couple-chat-typing'
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('couple-media', 'couple-media', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm']),
  ('avatars', 'avatars', false, 10485760, array['image/jpeg','image/png','image/webp']),
  ('posts', 'posts', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm']),
  ('stories', 'stories', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm']),
  ('chat-media', 'chat-media', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm']),
  ('plan-media', 'plan-media', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "members read private couple media" on storage.objects;
drop policy if exists "members upload own couple media" on storage.objects;
drop policy if exists "members update own couple media" on storage.objects;
drop policy if exists "members delete own couple media" on storage.objects;
drop policy if exists "couple reads private media" on storage.objects;
create policy "couple reads private media" on storage.objects for select to authenticated
  using (bucket_id in ('couple-media', 'avatars', 'posts', 'stories', 'chat-media', 'plan-media') and public.is_couple_member());
drop policy if exists "members upload own private media" on storage.objects;
create policy "members upload own private media" on storage.objects for insert to authenticated
  with check (
    bucket_id in ('couple-media', 'avatars', 'posts', 'stories', 'chat-media', 'plan-media')
    and public.is_couple_member()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
drop policy if exists "members update own private media" on storage.objects;
create policy "members update own private media" on storage.objects for update to authenticated
  using (
    bucket_id in ('couple-media', 'avatars', 'posts', 'stories', 'chat-media', 'plan-media')
    and public.is_couple_member()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id in ('couple-media', 'avatars', 'posts', 'stories', 'chat-media', 'plan-media')
    and public.is_couple_member()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
drop policy if exists "members delete own private media" on storage.objects;
create policy "members delete own private media" on storage.objects for delete to authenticated
  using (
    bucket_id in ('couple-media', 'avatars', 'posts', 'stories', 'chat-media')
    and public.is_couple_member()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
drop policy if exists "members delete shared plan photos" on storage.objects;
create policy "members delete shared plan photos" on storage.objects for delete to authenticated
  using (bucket_id = 'plan-media' and public.is_couple_member());

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'profiles', 'couple_settings', 'posts', 'post_media', 'stories',
    'likes', 'comments', 'messages', 'heartbeat_events', 'highlights',
    'highlight_items', 'story_reactions', 'story_replies', 'story_views',
    'wishlist_pins', 'couple_plans', 'notifications'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;

-- Run this once after creating both Auth users (use the actual IDs).
-- insert into public.couple_members (id, slot) values
--   ('FIRST-AUTH-USER-UUID', 1),
--   ('SECOND-AUTH-USER-UUID', 2);
