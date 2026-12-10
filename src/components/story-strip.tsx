"use client";

/* eslint-disable @next/next/no-img-element -- Supabase media uses short-lived signed URLs. */
import { AnimatePresence, motion } from "framer-motion";
import { BookmarkPlus, Plus, X } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Profile, Story } from "@/types/database";
import { createClient } from "@/lib/supabase/client";
import { initials } from "@/lib/utils";

type StoryView = Story & { imageUrl: string; profile: Profile | null };
type StoryGroup = { userId: string; profile: Profile | null; stories: StoryView[] };
const reactions = ["❤️", "😍", "🥰", "🔥", "😘"];

export default function StoryStrip({ refreshKey = 0 }: { refreshKey?: number }) {
  const [stories, setStories] = useState<StoryView[]>([]);
  const [seenStoryIds, setSeenStoryIds] = useState<string[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [selectedStory, setSelectedStory] = useState(0);
  const [viewerUserId, setViewerUserId] = useState("");
  const [reply, setReply] = useState("");
  const [notice, setNotice] = useState("");
  const [paused, setPaused] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [currentProfile, setCurrentProfile] = useState<Profile | null>(null);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [highlightSaving, setHighlightSaving] = useState(false);
  const [highlightAlbums, setHighlightAlbums] = useState<{ id: string; title: string; cover_path: string | null }[]>([]);
  const [highlightId, setHighlightId] = useState("");
  const [highlightTitle, setHighlightTitle] = useState("");
  const deepLinkHandled = useRef(false);

  const groups = useMemo(() => {
    const grouped = new Map<string, StoryGroup>();
    for (const story of stories) {
      const group = grouped.get(story.user_id) ?? {
        userId: story.user_id,
        profile: story.profile,
        stories: [],
      };
      group.stories.push(story);
      grouped.set(story.user_id, group);
    }
    return [...grouped.values()];
  }, [stories]);
  const activeStories = selectedGroup === null ? [] : groups[selectedGroup]?.stories ?? [];
  const activeStory = activeStories[selectedStory];

  useEffect(() => {
    let active = true;
    async function load() {
      const supabase = createClient();
      const [{ data: { user } }, { data: storyRows, error }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.from("stories")
          .select("*")
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: true }),
      ]);
      if (error) {
        setNotice(error.message);
        return;
      }
      if (!user || !active) return;
      setViewerUserId(user.id);
      const { data: ownProfile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
      if (ownProfile && active) setCurrentProfile(ownProfile);
      if (!storyRows?.length) {
        setStories([]);
        setSeenStoryIds([]);
        return;
      }
      const ids = [...new Set(storyRows.map((story) => story.user_id))];
      const [{ data: profiles }, { data: views }, ...urls] = await Promise.all([
        supabase.from("profiles").select("*").in("id", ids),
        supabase.from("story_views").select("story_id").eq("user_id", user.id),
        ...storyRows.map((story) => supabase.storage.from(story.bucket_id).createSignedUrl(story.storage_path, 3600)),
      ]);
      if (!active) return;
      setSeenStoryIds((views ?? []).map((view) => view.story_id));
      const loadedStories = storyRows.flatMap((story, index) => {
          const imageUrl = urls[index]?.data?.signedUrl;
          return imageUrl
            ? [{ ...story, imageUrl, profile: profiles?.find((profile) => profile.id === story.user_id) ?? null }]
            : [];
        });
      setStories(loadedStories);
      const storyId = new URLSearchParams(window.location.search).get("story");
      if (storyId && !deepLinkHandled.current) {
        const story = loadedStories.find((candidate) => candidate.id === storyId);
        if (story) {
          const groupedStories = new Map<string, StoryView[]>();
          for (const candidate of loadedStories) {
            const userStories = groupedStories.get(candidate.user_id) ?? [];
            userStories.push(candidate);
            groupedStories.set(candidate.user_id, userStories);
          }
          const groupEntries = [...groupedStories.entries()];
          const groupIndex = groupEntries.findIndex(([userId]) => userId === story.user_id);
          const storyIndex = groupEntries[groupIndex]?.[1].findIndex((candidate) => candidate.id === story.id) ?? -1;
          if (groupIndex >= 0 && storyIndex >= 0) {
            deepLinkHandled.current = true;
            setSelectedGroup(groupIndex);
            setSelectedStory(storyIndex);
            const { error: viewError } = await supabase.from("story_views").upsert(
              { story_id: story.id, user_id: user.id },
              { onConflict: "story_id,user_id" },
            );
            if (viewError) setNotice(viewError.message);
            else setSeenStoryIds((current) => current.includes(story.id) ? current : [...current, story.id]);
          }
        }
      }
    }
    void load();
    return () => { active = false; };
  }, [refreshKey, reloadKey]);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("live-story-strip")
      .on("postgres_changes", { event: "*", schema: "public", table: "stories" }, () => setReloadKey((value) => value + 1))
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, []);

  async function markViewed(story: StoryView) {
    if (!viewerUserId) return;
    const { error } = await createClient().from("story_views").upsert(
      { story_id: story.id, user_id: viewerUserId },
      { onConflict: "story_id,user_id" },
    );
    if (error) setNotice(error.message);
    else setSeenStoryIds((current) => current.includes(story.id) ? current : [...current, story.id]);
  }

  function openStory(groupIndex: number) {
    const groupStories = groups[groupIndex]?.stories;
    if (!groupStories?.length) return;
    const firstUnseen = groupStories.findIndex((story) => !seenStoryIds.includes(story.id));
    const startIndex = firstUnseen >= 0 ? firstUnseen : 0;
    const story = groupStories[startIndex];
    if (!story) return;
    setSelectedGroup(groupIndex);
    setSelectedStory(startIndex);
    setPaused(false);
    setNotice("");
    setReply("");
    void markViewed(story);
  }

  function advanceStory() {
    const next = activeStories[selectedStory + 1];
    if (next) {
      setSelectedStory((current) => current + 1);
      void markViewed(next);
    } else {
      setSelectedGroup(null);
    }
  }

  function previousStory() {
    if (selectedStory === 0) return;
    const previous = activeStories[selectedStory - 1];
    setSelectedStory((current) => Math.max(0, current - 1));
    if (previous) void markViewed(previous);
  }

  async function react(emoji: string) {
    if (!activeStory) return;
    const { error } = await createClient().from("story_reactions").upsert(
      { story_id: activeStory.id, user_id: viewerUserId, emoji },
      { onConflict: "story_id,user_id,emoji" },
    );
    if (error) setNotice(error.message);
    else setNotice("Reaction sent");
  }

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    if (!activeStory || !reply.trim()) return;
    const { error } = await createClient().from("story_replies").insert({
      story_id: activeStory.id,
      user_id: viewerUserId,
      body: reply.trim(),
    });
    if (error) setNotice(error.message);
    else {
      setReply("");
      setNotice("Reply sent");
    }
  }

  async function openHighlightPicker() {
    const { data: { user }, error: authError } = await createClient().auth.getUser();
    if (authError || !user) {
      setNotice(authError?.message ?? "Please sign in again to save this story.");
      return;
    }
    const { data, error: albumsError } = await createClient().from("highlights")
      .select("id,title,cover_path")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true });
    if (albumsError) {
      setNotice(albumsError.message);
      return;
    }
    setHighlightAlbums(data ?? []);
    setHighlightId(data?.[0]?.id ?? "");
    setHighlightTitle("");
    setHighlightOpen(true);
  }

  async function saveToHighlight(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeStory) return;
    setHighlightSaving(true);
    setNotice("");
    const supabase = createClient();
    let albumId = highlightId;
    let newAlbum = false;
    if (!albumId) {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) {
        setNotice(authError?.message ?? "Please sign in again to save this story.");
        setHighlightSaving(false);
        return;
      }
      if (!highlightTitle.trim()) {
        setNotice("Choose a highlight name.");
        setHighlightSaving(false);
        return;
      }
      const { data: album, error: albumError } = await supabase.from("highlights")
        .insert({ user_id: user.id, title: highlightTitle.trim(), cover_path: activeStory.storage_path })
        .select("id")
        .single();
      if (albumError) {
        setNotice(albumError.message);
        setHighlightSaving(false);
        return;
      }
      albumId = album.id;
      newAlbum = true;
    }

    const { error: itemError } = await supabase.from("highlight_items").insert({
      highlight_id: albumId,
      story_id: activeStory.id,
      storage_path: activeStory.storage_path,
      bucket_id: activeStory.bucket_id,
      position: 0,
    });
    if (itemError) {
      const cleanup = newAlbum
        ? await supabase.from("highlights").delete().eq("id", albumId)
        : { error: null };
      setNotice(`${itemError.message}${cleanup.error ? ` Cleanup failed: ${cleanup.error.message}` : ""}`);
      setHighlightSaving(false);
      return;
    }
    const album = highlightAlbums.find((item) => item.id === albumId);
    if (!newAlbum && album && !album.cover_path) {
      const { error: coverError } = await supabase.from("highlights")
        .update({ cover_path: activeStory.storage_path }).eq("id", albumId);
      if (coverError) setNotice(`Story saved, but its highlight cover could not be updated: ${coverError.message}`);
    } else {
      setNotice("Story saved to Highlights");
    }
    setHighlightOpen(false);
    setHighlightSaving(false);
  }

  return (
    <>
      {(groups.length > 0 || viewerUserId) && (
        <section aria-label="Recent stories" className="border-b border-white/[0.08] px-4 py-3">
          <div className="horizontal-scroll flex gap-4 pb-1">
            {(() => {
              const ownIndex = groups.findIndex((group) => group.userId === viewerUserId);
              const ownStoryButton = (
                <span className="relative block rounded-full p-[3px]">
                  <span className="block h-[68px] w-[68px] overflow-hidden rounded-full border border-white/20 bg-[#151515]">
                    {currentProfile?.avatar_path ? <StoryAvatar path={currentProfile.avatar_path} /> : <span className="flex h-full items-center justify-center text-sm text-rose">{initials(currentProfile?.display_name ?? "You")}</span>}
                  </span>
                  <span className="absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-black bg-[#0095f6] text-white"><Plus size={13} strokeWidth={3} /></span>
                </span>
              );
              return ownIndex >= 0
                ? <button key="your-story" onClick={() => openStory(ownIndex)} className="flex w-[76px] shrink-0 flex-col items-center gap-1.5">{ownStoryButton}<span className="w-full truncate text-center text-[10px] text-muted">Your story</span></button>
                : <Link key="add-story" href="/create?kind=story" className="flex w-[76px] shrink-0 flex-col items-center gap-1.5">{ownStoryButton}<span className="w-full truncate text-center text-[10px] text-muted">Your story</span></Link>;
            })()}
            {groups.map((group, index) => {
              if (group.userId === viewerUserId) return null;
              const unseen = group.stories.some((story) => !seenStoryIds.includes(story.id));
              const cover = group.stories[group.stories.length - 1];
              return cover && (
                <button key={group.userId} onClick={() => openStory(index)} className="flex w-[76px] shrink-0 flex-col items-center gap-1.5">
                  <span className={`rounded-full p-[3px] ${unseen ? "story-ring" : "bg-[#45454a]"}`}>
                    <span className="block h-[68px] w-[68px] overflow-hidden rounded-full border-[2px] border-black bg-panel">
                      <img src={cover.imageUrl} alt="" className="h-full w-full object-cover" />
                    </span>
                  </span>
                  <span className="w-full truncate text-center text-[10px] text-muted">
                    {group.profile?.display_name ?? "Us"}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      <AnimatePresence>
        {selectedGroup !== null && activeStory && (
          <motion.div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onPointerDown={() => setPaused(true)}
            onPointerUp={() => setPaused(false)}
            onPointerCancel={() => setPaused(false)}
          >
            {activeStory.content_type.startsWith("video/")
              ? <video src={activeStory.imageUrl} autoPlay muted playsInline className="absolute inset-0 h-full w-full object-contain" />
              : <img src={activeStory.imageUrl} alt="" className="absolute inset-0 h-full w-full object-contain" />}
            <div className="absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 to-transparent px-4 pb-8 pt-[max(env(safe-area-inset-top),18px)]">
              <div className="mb-4 flex gap-1">
                {activeStories.map((story, index) => (
                  <span key={story.id} className="h-[2px] flex-1 overflow-hidden rounded bg-white/40">
                    <span
                      key={story.id}
                      className={`block h-full bg-white ${index < selectedStory ? "w-full" : index === selectedStory ? "story-progress" : "w-0"} ${paused ? "story-progress-paused" : ""}`}
                      onAnimationEnd={index === selectedStory ? advanceStory : undefined}
                    />
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-xs">
                  {initials(activeStory.profile?.display_name ?? "Us")}
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium">{activeStory.profile?.display_name ?? "Us"}</p>
                  <p className="text-[10px] text-white/70">{formatDistanceToNow(new Date(activeStory.created_at), { addSuffix: true })}</p>
                </div>
                <button aria-label="Close story" onClick={() => setSelectedGroup(null)} className="p-2 text-white"><X size={21} /></button>
              </div>
            </div>
            <div className="absolute inset-y-24 left-0 z-10 w-1/3" onClick={previousStory} />
            <div className="absolute inset-y-24 right-0 z-10 w-2/3" onClick={advanceStory} />
            <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 to-transparent px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-16">
              {activeStory.caption && <p className="mb-3 text-center text-sm">{activeStory.caption}</p>}
              <div className="mb-3 flex justify-center gap-3">
                {reactions.map((emoji) => (
                  <button key={emoji} aria-label={`React ${emoji}`} onClick={() => void react(emoji)} className="text-2xl transition active:scale-125">
                    {emoji}
                  </button>
                ))}
              </div>
              <form onSubmit={sendReply} className="flex gap-2">
                <input value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Send a little note…" className="h-11 min-w-0 flex-1 rounded-full border border-white/35 bg-black/30 px-4 text-sm outline-none placeholder:text-white/60" />
                <button type="submit" className="rounded-full border border-white/35 px-4 text-xs">Send</button>
              </form>
              <button type="button" onClick={() => void openHighlightPicker()} className="mx-auto mt-3 flex items-center gap-1.5 rounded-full border border-white/30 px-3 py-1.5 text-[10px] text-white"><BookmarkPlus size={13} />Save to Highlight</button>
              {notice && <p role="status" className="mt-2 text-center text-xs text-rose">{notice}</p>}
            </div>
            {highlightOpen && (
              <div className="absolute inset-0 z-[100] flex items-end justify-center bg-black/70 p-3 sm:items-center" onClick={() => setHighlightOpen(false)}>
                <form onSubmit={(event) => void saveToHighlight(event)} onClick={(event) => event.stopPropagation()} className="w-full max-w-sm rounded-3xl border border-line bg-panel p-5 pb-[max(env(safe-area-inset-bottom),20px)]">
                  <div className="mb-4 flex items-center justify-between"><div><p className="text-[10px] uppercase tracking-[0.2em] text-rose">Keep this story</p><h2 className="mt-1 text-lg">Save to Highlight</h2></div><button type="button" onClick={() => setHighlightOpen(false)} aria-label="Close" className="p-2 text-muted"><X size={17} /></button></div>
                  {highlightAlbums.length > 0 && <label className="block text-xs text-muted">Choose a collection<select value={highlightId} onChange={(event) => { setHighlightId(event.target.value); setHighlightTitle(""); }} className="mt-2 h-11 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white">{highlightAlbums.map((album) => <option key={album.id} value={album.id}>{album.title}</option>)}</select></label>}
                  <label className="mt-3 block text-xs text-muted">{highlightAlbums.length ? "Or create a new highlight" : "New highlight name"}
                    <input value={highlightTitle} onChange={(event) => { setHighlightTitle(event.target.value); if (event.target.value) setHighlightId(""); }} maxLength={40} placeholder="Trips, Dates, Us…" className="mt-2 h-11 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none" />
                  </label>
                  {notice && <p role="alert" className="mt-2 text-xs text-red-300">{notice}</p>}
                  <button disabled={highlightSaving || (!highlightId && !highlightTitle.trim())} className="mt-4 h-11 w-full rounded-xl bg-rose text-sm font-medium text-ink disabled:opacity-50">{highlightSaving ? "Saving…" : "Save story"}</button>
                </form>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function StoryAvatar({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    void createClient().storage.from("avatars").createSignedUrl(path, 3600).then(({ data, error }) => {
      if (error) console.error("Could not load story avatar", error);
      else if (active) setUrl(data.signedUrl);
    });
    return () => { active = false; };
  }, [path]);
  return url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span />;
}
