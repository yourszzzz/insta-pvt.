"use client";

/* eslint-disable @next/next/no-img-element -- Supabase media uses short-lived signed URLs. */
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Archive, Heart, Plus, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { signPrivateMedia } from "@/lib/sign-private-media";
import { initials } from "@/lib/utils";
import type { Highlight, HighlightItem, Post, PostMedia, Profile, Story } from "@/types/database";

type ArchiveCard = {
  id: string;
  story_id: string | null;
  storage_path: string;
  bucket_id: string;
  url: string;
  caption: string;
  created_at: string;
  source: "story" | "photo";
};
type Album = Highlight & { coverUrl: string | null; items: ArchiveCard[] };

export default function HighlightsView({ profileMode = false }: { profileMode?: boolean }) {
  const [albums, setAlbums] = useState<Album[]>([]);
  const [archive, setArchive] = useState<ArchiveCard[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [postCount, setPostCount] = useState(0);
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [selectedMedia, setSelectedMedia] = useState<ArchiveCard | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setError(authError?.message ?? "Your session expired. Please sign in again.");
      return;
    }
    const [profileResult, postResult, storyResult, albumResult, itemResult, mediaResult] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      supabase.from("posts").select("*").order("created_at", { ascending: false }),
      supabase.from("stories").select("*").order("created_at", { ascending: false }),
      supabase.from("highlights").select("*").order("created_at", { ascending: true }),
      supabase.from("highlight_items").select("*").order("position"),
      supabase.from("post_media").select("*").order("position"),
    ]);
    const queryError = profileResult.error ?? postResult.error ?? storyResult.error ?? albumResult.error ?? itemResult.error ?? mediaResult.error;
    if (queryError) {
      setError(queryError.message);
      return;
    }
    setProfile(profileResult.data);
    const postRows = (postResult.data ?? []) as Post[];
    const storyRows = (storyResult.data ?? []) as Story[];
    const postMedia = (mediaResult.data ?? []) as PostMedia[];
    const allItems = (itemResult.data ?? []) as HighlightItem[];
    const allAlbums = albumResult.data ?? [];
    setPostCount(postRows.length);

    const sources = [
      ...storyRows.map((story) => ({
        id: story.id,
        story_id: story.id,
        storage_path: story.storage_path,
        bucket_id: story.bucket_id,
        caption: story.caption,
        created_at: story.created_at,
        source: "story" as const,
      })),
      ...postMedia.map((media) => {
        const post = postRows.find((candidate) => candidate.id === media.post_id);
        return {
          id: media.id,
          story_id: null,
          storage_path: media.storage_path,
          bucket_id: media.bucket_id,
          caption: post?.caption ?? "",
          created_at: post?.created_at ?? new Date().toISOString(),
          source: "photo" as const,
        };
      }),
    ];
    const { urls: signed } = await signPrivateMedia(supabase, sources);
    const archiveCards = sources.flatMap((source) => {
      const url = signed.get(source.id);
      return url ? [{ ...source, url }] : [];
    });
    const cardByPath = new Map(archiveCards.map((card) => [card.storage_path, card]));
    setArchive(archiveCards);
    setAlbums(allAlbums.map((album) => {
      const items = allItems
        .filter((item) => item.highlight_id === album.id)
        .flatMap((item) => {
          const card = cardByPath.get(item.storage_path);
          return card ? [card] : [];
        });
      return {
        ...album,
        items,
        coverUrl: (album.cover_path ? cardByPath.get(album.cover_path)?.url : null) ?? items[0]?.url ?? null,
      };
    }));
    setError("");
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load, reloadKey]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("live-highlights");
    for (const table of ["highlights", "highlight_items", "stories", "posts", "post_media"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, () => setReloadKey((value) => value + 1));
    }
    channel.subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, []);
  const openAlbum = albums.find((album) => album.id === selectedAlbum);
  const availableItems = useMemo(
    () => archive.filter((item) => !openAlbum?.items.some((albumItem) => albumItem.storage_path === item.storage_path)),
    [archive, openAlbum],
  );
  const storiesCount = archive.filter((item) => item.source === "story").length;

  async function createAlbum(event: FormEvent) {
    event.preventDefault();
    if (!newTitle.trim()) return;
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setError(authError?.message ?? "Your session expired. Please sign in again.");
      return;
    }
    setBusy(true);
    const { error: insertError } = await supabase.from("highlights").insert({ user_id: user.id, title: newTitle.trim() });
    if (insertError) setError(insertError.message);
    else {
      setNewTitle("");
      await load();
    }
    setBusy(false);
  }

  async function addItem(item: ArchiveCard) {
    if (!openAlbum) return;
    setBusy(true);
    const supabase = createClient();
    const { error: insertError } = await supabase.from("highlight_items").insert({
      highlight_id: openAlbum.id,
      story_id: item.story_id,
      storage_path: item.storage_path,
      bucket_id: item.bucket_id,
      position: openAlbum.items.length,
    });
    if (insertError) setError(insertError.message);
    else {
      const { error: coverError } = openAlbum.cover_path
        ? { error: null }
        : await supabase.from("highlights").update({ cover_path: item.storage_path }).eq("id", openAlbum.id);
      if (coverError) setError(coverError.message);
      await load();
    }
    setBusy(false);
  }

  async function updateName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    setBusy(true);
    const { error: updateError } = await createClient().from("profiles")
      .update({ display_name: profile.display_name.trim() })
      .eq("id", profile.id);
    if (updateError) setError(updateError.message);
    else await load();
    setBusy(false);
  }

  return (
    <div className="px-5 pb-10 pt-7">
      {profileMode ? (
        <section className="mb-8 rounded-3xl border border-line bg-panel p-5">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-rose/30 bg-rose/10 text-lg text-rose">{initials(profile?.display_name || "Us")}</div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] uppercase tracking-[0.3em] text-rose">Our private album</p>
              <h1 className="mt-1 truncate text-2xl font-light">{profile?.display_name ?? "Your profile"}</h1>
              <p className="mt-1 text-[11px] text-muted">{postCount} shared {postCount === 1 ? "post" : "posts"} · {storiesCount} {storiesCount === 1 ? "story" : "stories"}</p>
            </div>
          </div>
          {profile && (
            <form onSubmit={updateName} className="mt-5 flex gap-2 border-t border-line pt-4">
              <input aria-label="Display name" value={profile.display_name} onChange={(event) => setProfile({ ...profile, display_name: event.target.value })} maxLength={60} className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-ink px-3 text-xs outline-none focus:border-rose/70" />
              <button disabled={busy || !profile.display_name.trim()} className="rounded-xl border border-line px-3 text-xs text-rose disabled:opacity-40">Save name</button>
            </form>
          )}
        </section>
      ) : (
        <div className="mb-6"><p className="text-[10px] uppercase tracking-[0.3em] text-rose">The best bits</p><h1 className="mt-1 text-3xl font-light">Highlights</h1><p className="mt-2 text-sm text-muted">Little collections of our favorite chapters.</p></div>
      )}

      <section>
        <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-medium">Our collections</h2><span className="text-[10px] text-muted">{albums.length} saved</span></div>
        <div className="flex gap-4 overflow-x-auto pb-2">
          {albums.map((album) => (
            <button key={album.id} onClick={() => setSelectedAlbum(album.id)} className="w-[88px] shrink-0 text-center">
              <span className="block rounded-full border border-rose/50 p-[3px]">
                <span className="flex h-[78px] w-[78px] items-center justify-center overflow-hidden rounded-full bg-panel">
                  {album.coverUrl ? <img src={album.coverUrl} alt="" className="h-full w-full object-cover" /> : <Heart size={24} className="text-rose" />}
                </span>
              </span>
              <span className="mt-2 block truncate text-xs">{album.title}</span>
            </button>
          ))}
          {albums.length === 0 && <p className="py-4 text-xs text-muted">Your first collection is waiting to happen.</p>}
        </div>
      </section>

      <form onSubmit={createAlbum} className="mt-7 flex gap-2 rounded-2xl border border-line bg-panel p-3">
        <input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} required maxLength={40} placeholder="New highlight title…" className="h-10 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted" />
        <button disabled={busy || !newTitle.trim()} className="flex items-center gap-1 rounded-xl bg-rose px-3 text-xs font-medium text-ink disabled:opacity-40"><Plus size={15} /> Create</button>
      </form>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2"><Archive size={16} className="text-rose" /><h2 className="text-sm font-medium">Memory archive</h2></div>
        {archive.length === 0 ? <p className="rounded-2xl border border-dashed border-line p-6 text-center text-xs text-muted">Stories and photos you save will be ready to add to highlights.</p> : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {archive.map((item) => (
              <button key={item.storage_path} onClick={() => setSelectedMedia(item)} className="relative aspect-[3/4] overflow-hidden rounded-xl bg-panel text-left">
                <img src={item.url} alt="" className="h-full w-full object-cover" />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 p-2 text-[9px] text-white">{formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}</span>
                <span className="absolute left-2 top-2 rounded-full bg-black/50 px-2 py-1 text-[8px] uppercase tracking-wider">{item.source}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {error && <p role="alert" className="mt-4 rounded-xl border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}

      {openAlbum && (
        <div className="fixed inset-0 z-[60] overflow-y-auto bg-ink px-5 pb-10 pt-[max(env(safe-area-inset-top),20px)]">
          <div className="mx-auto max-w-xl">
            <div className="mb-5 flex items-center justify-between"><div><p className="text-[10px] uppercase tracking-[0.3em] text-rose">Our chapter</p><h2 className="text-2xl font-light">{openAlbum.title}</h2></div><button onClick={() => setSelectedAlbum(null)} aria-label="Close highlight" className="rounded-full border border-line p-2 text-muted"><X size={18} /></button></div>
            <div className="grid grid-cols-2 gap-3">
              {openAlbum.items.map((item) => <button key={item.storage_path} onClick={() => setSelectedMedia(item)} className="aspect-[3/4] overflow-hidden rounded-2xl"><img src={item.url} alt="" className="h-full w-full object-cover" /></button>)}
            </div>
            {openAlbum.items.length === 0 && <p className="rounded-2xl border border-dashed border-line p-8 text-center text-xs text-muted">Add a favorite story or photo to start this collection.</p>}
            <div className="mt-6">
              <p className="mb-3 text-xs text-muted">Add a story or photo from your archive</p>
              <div className="flex gap-2 overflow-x-auto pb-2">
                {availableItems.map((item) => <button disabled={busy} key={item.storage_path} onClick={() => void addItem(item)} className="relative h-24 w-20 shrink-0 overflow-hidden rounded-xl"><img src={item.url} alt="" className="h-full w-full object-cover" /><span className="absolute inset-0 flex items-center justify-center bg-black/25"><Plus size={19} /></span></button>)}
                {availableItems.length === 0 && <p className="text-xs text-muted">No more memories to add.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {selectedMedia && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/95 p-4" onClick={() => setSelectedMedia(null)}>
          <button onClick={() => setSelectedMedia(null)} aria-label="Close story" className="absolute right-4 top-[max(env(safe-area-inset-top),16px)] z-10 rounded-full bg-white/10 p-2"><X size={19} /></button>
          <img onClick={(event) => event.stopPropagation()} src={selectedMedia.url} alt={selectedMedia.caption || "Saved memory"} className="max-h-[85svh] max-w-full rounded-xl object-contain" />
        </div>
      )}
    </div>
  );
}
