# Bhavuu & Hribhu

A mobile-first Next.js PWA for a private, pre-approved pair. The app uses Supabase Auth, PostgreSQL, Realtime, and private Storage. It has no public sign-up flow.

Current app release: **1.2.0**.

## Stack

- Next.js App Router and TypeScript
- Tailwind CSS, Lucide, and Framer Motion
- Supabase Auth, PostgreSQL with RLS, Realtime, and private Storage
- React Leaflet and OpenStreetMap tiles
- `browser-image-compression` for client-side photo compression

## Run locally

1. Use Node.js 20.9 or later and install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` plus `NEXT_PUBLIC_SUPABASE_ANON_KEY` to your project URL and publishable key.
3. Run the full SQL in `supabase/schema.sql` in the Supabase SQL Editor. It is re-runnable and upgrades the original schema without deleting posts.
4. Create two users manually in Supabase Dashboard → Authentication → Users. Disable public sign-ups in Authentication settings.
5. Add those two UUIDs to `public.couple_members` with slots `1` and `2`; profiles are created automatically. The schema enables Realtime for feed, chat, profile, map, and planner tables and creates private `avatars`, `posts`, `stories`, `chat-media`, and `plan-media` buckets.
6. Run `npm run dev`, then open `http://localhost:3000`.

The login accepts the registered users' email and password. Password resets and account creation are intentionally not exposed in the app.

## Deploy to Vercel

1. Push this repository to GitHub and import it in Vercel as a Next.js project.
2. In Vercel → Project Settings → Environment Variables, add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` for Production and Preview. Use the Supabase **publishable** key, never the service-role key.
3. Confirm `supabase/schema.sql` has been run on the Supabase project, both users exist in Auth, and exactly those two user IDs are in `couple_members`.
4. In Supabase → Authentication → URL Configuration, set the Site URL to the Vercel production URL. Add the production domain and any preview URLs you use to the redirect allow list.
5. Redeploy in Vercel, then open the deployment URL and sign in with either member account.

## Privacy and operational notes

- The SQL creates `couple_members`; only the two UUIDs explicitly seeded into it can access app data. Do not seed any other ID. RLS is enabled on every application table and all media buckets. The original `couple-media` bucket remains for existing uploads. Re-run the updated schema after upgrades to add the shared planner table and private `plan-media` bucket.
- The updated SQL also creates the private `notifications` inbox, activity triggers, and Realtime publication. Notifications stay inside the app; no email notifications are configured. The media picker has no file-count cap, uploads in memory-conscious batches, and keeps the existing 50 MB per-file Storage limit.
- The database owner/service role can bypass RLS; never put the service-role key in a `NEXT_PUBLIC_` variable or browser code.
- The Next.js Proxy in `src/proxy.ts` refreshes persisted Supabase sessions and redirects unauthenticated or non-member requests before private pages render. Refreshable session tokens are stored in cookies for server-side route protection, with the user record in local storage; sessions persist across reloads but can still expire or be revoked by Supabase. RLS remains the data security boundary for direct database and Storage access.
- Couple-cover and avatar images use private Storage. The custom cover is shown in the signed-in profile, not on the unauthenticated login page; showing it before login would require making that photo public.
- The trip map uses OpenStreetMap tiles and user-initiated Nominatim place lookup. Keep lookup requests user-initiated and respect its usage policy; memory and planned-trip locations appear as private map pins.
- Story rows remain available to both members after the 24-hour active period so either can add them to highlights. The active story strip filters expired rows.

## Included routes

- `/login` — email/password authentication only
- `/` — stories and photo feed
- `/map` — geotagged memories and future wishlist pins
- `/plans` — shared tasks, dates, trips, bucket-list ideas, and surprises with a calendar
- `/notifications` — private realtime activity with unread counts, grouped likes, thumbnails, and in-app toasts
- `/create` — photo carousel or 24-hour story upload
- `/highlights` — saved story albums
- `/profile` — both member profiles, profile editing, cover image, stats, and post grids
- `/chat` — private real-time messaging, media, heartbeat, replies, and coupons

The database schema and private-bucket policies are in [`supabase/schema.sql`](./supabase/schema.sql).
