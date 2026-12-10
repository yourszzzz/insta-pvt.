"use client";

/* eslint-disable @next/next/no-img-element -- Activity thumbnails and media use private signed URLs. */
import { formatDistanceToNow, isToday } from "date-fns";
import { Bell, Heart, MessageCircle, MapPin, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { signPrivateMedia } from "@/lib/sign-private-media";
import { initials } from "@/lib/utils";
import type { Notification, PostMedia, Profile } from "@/types/database";

type Activity = Notification & { actor: Profile | null; thumbnail: string | null };

function activityIcon(type: Notification["type"]) {
  if (type === "like") return <Heart size={15} className="fill-rose text-rose" />;
  if (type === "comment" || type === "story_reply") return <MessageCircle size={15} className="text-rose" />;
  if (type === "trip_pin") return <MapPin size={15} className="text-rose" />;
  return <Sparkles size={15} className="text-rose" />;
}

function activityMessage(activity: Activity) {
  if (activity.type === "like" && activity.occurrence_count > 1) {
    return `sent +${activity.occurrence_count} hearts to your memory`;
  }
  if (activity.type === "story" && activity.occurrence_count > 1) {
    return `added ${activity.occurrence_count} new stories`;
  }
  return activity.message;
}

export default function ActivityCenter() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const supabase = createClient();
    const [{ data: { user }, error: authError }, activityResult] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(100),
    ]);
    if (authError || !user) {
      setError(authError?.message ?? "Please sign in to view activity.");
      setLoading(false);
      return;
    }
    if (activityResult.error) {
      setError(activityResult.error.message);
      setLoading(false);
      return;
    }

    const rows = (activityResult.data ?? []) as Notification[];
    const actorIds = [...new Set(rows.map((row) => row.actor_id))];
    const postIds = [...new Set(rows.flatMap((row) =>
      ["like", "comment", "post"].includes(row.type) && row.entity_id ? [row.entity_id] : [],
    ))];
    const storyIds = [...new Set(rows.flatMap((row) =>
      ["story", "story_reply"].includes(row.type) && row.entity_id ? [row.entity_id] : [],
    ))];
    const [profileResult, mediaResult, storyResult] = await Promise.all([
      actorIds.length ? supabase.from("profiles").select("*").in("id", actorIds) : Promise.resolve({ data: [], error: null }),
      postIds.length ? supabase.from("post_media").select("*").in("post_id", postIds).order("position") : Promise.resolve({ data: [], error: null }),
      storyIds.length ? supabase.from("stories").select("id,storage_path,bucket_id").in("id", storyIds) : Promise.resolve({ data: [], error: null }),
    ]);
    const queryError = profileResult.error ?? mediaResult.error ?? storyResult.error;
    if (queryError) {
      setError(queryError.message);
      setLoading(false);
      return;
    }
    const mediaRows = (mediaResult.data ?? []) as PostMedia[];
    const storyRows = storyResult.data ?? [];
    const signedRows = [
      ...mediaRows,
      ...storyRows.map((story) => ({ id: story.id, storage_path: story.storage_path, bucket_id: story.bucket_id })),
    ];
    const { urls, errors } = await signPrivateMedia(supabase, signedRows);
    const mediaByEntity = new Map<string, string>();
    for (const media of mediaRows) {
      const url = urls.get(media.id);
      if (url && !mediaByEntity.has(media.post_id)) mediaByEntity.set(media.post_id, url);
    }
    for (const story of storyRows) {
      const url = urls.get(story.id);
      if (url) mediaByEntity.set(story.id, url);
    }
    const profiles = (profileResult.data ?? []) as Profile[];
    const next = rows.map((row) => ({
      ...row,
      actor: profiles.find((profile) => profile.id === row.actor_id) ?? null,
      thumbnail: row.entity_id ? mediaByEntity.get(row.entity_id) ?? null : null,
    }));

    const unreadIds = rows.filter((row) => !row.read_at).map((row) => row.id);
    if (unreadIds.length) {
      const readAt = new Date().toISOString();
      const { error: updateError } = await supabase.from("notifications").update({ read_at: readAt }).in("id", unreadIds);
      if (updateError) {
        setError(updateError.message);
        setLoading(false);
        return;
      }
      for (const activity of next) if (unreadIds.includes(activity.id)) activity.read_at = readAt;
    }
    setActivities(next);
    setError(errors.length ? `Some activity photos could not be loaded: ${errors[0]}` : "");
    setLoading(false);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("activity-center")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load]);

  const newItems = activities.filter((activity) => !activity.read_at);
  const todayItems = activities.filter((activity) => activity.read_at && isToday(new Date(activity.created_at)));
  const earlierItems = activities.filter((activity) => activity.read_at && !isToday(new Date(activity.created_at)));

  function group(title: string, rows: Activity[]) {
    if (!rows.length) return null;
    return (
      <section key={title}>
        <h2 className="sticky top-[calc(env(safe-area-inset-top)+52px)] z-10 border-y border-white/[0.06] bg-black/90 px-4 py-2 text-xs font-semibold backdrop-blur-xl">{title}</h2>
        <div>
          {rows.map((activity) => (
            <Link key={activity.id} href={activity.route} className={`flex min-h-[76px] items-center gap-3 px-4 py-3 transition-colors active:bg-white/[0.05] ${!activity.read_at ? "bg-white/[0.035]" : ""}`}>
              <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-rose/15 text-xs font-medium text-rose">
                {activity.actor?.avatar_path
                  ? <ActivityAvatar path={activity.actor.avatar_path} />
                  : initials(activity.actor?.display_name ?? "Us")}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-snug"><strong className="font-semibold">{activity.actor?.display_name ?? "Your person"}</strong> {activityMessage(activity)}</span>
                <span className="mt-1 block text-[10px] text-muted">{formatDistanceToNow(new Date(activity.created_at), { addSuffix: true })}</span>
              </span>
              <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-panel">
                {activity.thumbnail
                  ? <img src={activity.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
                  : activityIcon(activity.type)}
                {activity.occurrence_count > 1 && <span className="absolute bottom-0 right-0 rounded-tl-md bg-black/80 px-1 text-[9px] text-white">+{activity.occurrence_count}</span>}
              </span>
            </Link>
          ))}
        </div>
      </section>
    );
  }

  return (
    <div className="min-h-[calc(100svh-128px)] pb-6">
      <header className="sticky top-[calc(env(safe-area-inset-top)+52px)] z-20 border-b border-white/[0.08] bg-black/90 px-4 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-2"><Bell size={17} className="text-rose" /><h1 className="text-lg font-semibold">Activity</h1></div>
      </header>
      {error && <p role="alert" className="m-4 rounded-xl border border-red-900 bg-red-950/40 p-3 text-xs text-red-200">{error}</p>}
      {loading ? (
        <div className="space-y-4 p-4"><div className="h-4 w-16 animate-pulse rounded bg-panel" /><div className="h-16 animate-pulse rounded-2xl bg-panel" /><div className="h-16 animate-pulse rounded-2xl bg-panel" /></div>
      ) : activities.length ? (
        <>{group("New", newItems)}{group("Today", todayItems)}{group("Earlier", earlierItems)}</>
      ) : (
        <div className="px-8 py-20 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-line text-rose"><Heart size={23} /></span>
          <h2 className="mt-4 text-base font-medium">All caught up</h2>
          <p className="mt-1 text-xs text-muted">Little notes from your person will show up here.</p>
        </div>
      )}
    </div>
  );
}

function ActivityAvatar({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void createClient().storage.from("avatars").createSignedUrl(path, 3600).then(({ data, error }) => {
      if (!active) return;
      if (error) console.error("Could not load activity avatar", error);
      else setUrl(data.signedUrl);
    });
    return () => { active = false; };
  }, [path]);
  return url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span aria-hidden="true" />;
}
