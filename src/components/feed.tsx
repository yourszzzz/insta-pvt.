"use client";

/* eslint-disable @next/next/no-img-element -- Supabase media uses short-lived signed URLs. */
import { AnimatePresence, motion } from "framer-motion";
import { formatDistanceToNow } from "date-fns";
import { Heart, MapPin, MessageCircle, MoreHorizontal, Pin, Send, Trash2, Pencil, X } from "lucide-react";
import Link from "next/link";
import imageCompression from "browser-image-compression";
import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import StoryStrip from "@/components/story-strip";
import { createClient } from "@/lib/supabase/client";
import { signPrivateMedia } from "@/lib/sign-private-media";
import { initials } from "@/lib/utils";
import type { Comment, Post, PostMedia, Profile } from "@/types/database";

type FeedPost = {
  post: Post;
  media: { url: string; id: string; path: string; bucket: string; contentType: string }[];
  author: Profile | null;
  comments: (Comment & { author: Profile | null })[];
  likes: number;
};
const PAGE_SIZE = 20;

function FeedVideo({ src, label }: { src: string; label: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry && entry.intersectionRatio >= 0.65) {
        void video.play().catch((reason: unknown) => {
          if (!(reason instanceof DOMException && reason.name === "NotAllowedError")) {
            console.error("Could not start feed video playback", reason);
          }
        });
      } else {
        video.pause();
      }
    }, { threshold: [0, 0.65] });
    observer.observe(video);
    return () => {
      observer.disconnect();
      video.pause();
    };
  }, [src]);

  return <video ref={videoRef} src={src} aria-label={label} controls playsInline muted loop preload="none" className="h-full w-full object-cover" />;
}

export default function Feed() {
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [userId, setUserId] = useState("");
  const [activePhoto, setActivePhoto] = useState<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [heartBurst, setHeartBurst] = useState<{ postId: string; sequence: number } | null>(null);
  const [editingPost, setEditingPost] = useState<FeedPost | null>(null);
  const [editCaption, setEditCaption] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [activeFilter, setActiveFilter] = useState<"all" | "reels" | "spotted">("all");
  const lastTap = useRef(0);
  const carouselRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pageEndRef = useRef<HTMLDivElement>(null);
  const pagingRef = useRef(false);
  const jumpedPostRef = useRef<string | null>(null);

  useEffect(() => {
    for (const [postId, index] of Object.entries(activePhoto)) {
      const carousel = carouselRefs.current[postId];
      const slide = carousel?.children.item(index);
      if (slide instanceof HTMLElement) slide.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }, [activePhoto]);

  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith("#post-")) return;
    const postId = hash.slice("#post-".length);
    if (!postId || jumpedPostRef.current === postId) return;
    const postElement = document.getElementById(`post-${postId}`);
    if (!postElement) return;
    jumpedPostRef.current = postId;
    postElement.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [posts]);

  const load = useCallback(async (offset = 0, append = false) => {
    if (append && pagingRef.current) return;
    if (append) {
      pagingRef.current = true;
      setLoadingMore(true);
    }
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError) {
      setError(authError.message);
      setLoading(false);
      setLoadingMore(false);
      pagingRef.current = false;
      return;
    }
    if (!user) {
      setError("Your session expired. Please sign in again.");
      setLoading(false);
      setLoadingMore(false);
      pagingRef.current = false;
      return;
    }
    setUserId(user.id);
    const { data: pageRows, error: postError } = await supabase
      .from("posts").select("*").order("created_at", { ascending: false }).range(offset, offset + PAGE_SIZE - 1);
    if (postError) {
      setError(postError.message);
      setLoading(false);
      setLoadingMore(false);
      pagingRef.current = false;
      return;
    }
    let rows = pageRows ?? [];
    if (offset === 0 && !append && window.location.hash.startsWith("#post-")) {
      const targetId = window.location.hash.slice("#post-".length);
      if (targetId && !rows.some((post) => post.id === targetId)) {
        const targetResult = await supabase.from("posts").select("*").eq("id", targetId).maybeSingle();
        if (targetResult.error) {
          setError(targetResult.error.message);
          setLoading(false);
          setLoadingMore(false);
          pagingRef.current = false;
          return;
        }
        if (targetResult.data) rows = [...rows, targetResult.data];
      }
    }
    setHasMore((rows?.length ?? 0) === PAGE_SIZE);
    if (!rows?.length) {
      if (!append) setPosts([]);
      setLoading(false);
      setLoadingMore(false);
      pagingRef.current = false;
      return;
    }
    const postIds = rows.map((row) => row.id);
    const memberIds = [...new Set(rows.map((row) => row.user_id))];
    const [mediaResult, commentsResult, profilesResult] = await Promise.all([
      supabase.from("post_media").select("*").in("post_id", postIds).order("position"),
      supabase.from("comments").select("*").in("post_id", postIds).order("created_at").limit(500),
      supabase.from("profiles").select("*").in("id", memberIds),
    ]);
    const queryError = mediaResult.error ?? commentsResult.error ?? profilesResult.error;
    if (queryError) {
      setError(queryError.message);
      setLoading(false);
      setLoadingMore(false);
      pagingRef.current = false;
      return;
    }
    const mediaRows = (mediaResult.data ?? []) as PostMedia[];
    const commentRows = (commentsResult.data ?? []) as Comment[];
    const profileRows = (profilesResult.data ?? []) as Profile[];
    const { urls: fileUrls, errors: signingErrors } = await signPrivateMedia(supabase, mediaRows);
    const nextPosts = rows.map((post) => ({
      post,
      media: mediaRows.flatMap((media) => {
        const url = fileUrls.get(media.id);
        return media.post_id === post.id && url
          ? [{ id: media.id, url, path: media.storage_path, bucket: media.bucket_id, contentType: media.content_type }]
          : [];
      }),
      author: profileRows.find((profile) => profile.id === post.user_id) ?? null,
      comments: commentRows
        .filter((comment) => comment.post_id === post.id)
        .map((comment) => ({
          ...comment,
          author: profileRows.find((profile) => profile.id === comment.user_id) ?? null,
        })),
      likes: Number(post.like_count ?? 0),
    }));
    setPosts((current) => append
      ? [...current, ...nextPosts.filter((next) => !current.some((item) => item.post.id === next.post.id))]
      : nextPosts);
    setError(signingErrors.length ? `A post photo could not be loaded: ${signingErrors[0]}` : "");
    setLoading(false);
    setLoadingMore(false);
  }, []);

  useEffect(() => { void Promise.resolve().then(() => load()); }, [load]);
  useEffect(() => {
    const target = pageEndRef.current;
    if (!target || loading || loadingMore || !hasMore || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void load(posts.length, true);
    }, { rootMargin: "700px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, load, loading, loadingMore, posts.length]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("live-couple-feed");
    for (const table of ["posts", "post_media", "stories", "likes", "comments", "profiles"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, () => void load());
    }
    channel.subscribe();
    const refreshSignedMedia = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", refreshSignedMedia);
    return () => {
      document.removeEventListener("visibilitychange", refreshSignedMedia);
      void supabase.removeChannel(channel);
    };
  }, [load]);

  async function toggleLike(item: FeedPost) {
    const supabase = createClient();
    setPosts((current) => current.map((entry) => entry.post.id === item.post.id
      ? { ...entry, likes: entry.likes + 1 }
      : entry));
    const result = await supabase.from("likes").insert({ post_id: item.post.id, user_id: userId });
    if (result.error) {
      setError(result.error.message);
      await load();
    }
  }

  function onPhotoTap(event: React.MouseEvent<HTMLDivElement>, postId: string) {
    const now = event.timeStamp;
    if (now - lastTap.current < 300) {
      const item = posts.find((post) => post.post.id === postId);
      if (item) void toggleLike(item);
      setHeartBurst((current) => ({ postId, sequence: (current?.sequence ?? 0) + 1 }));
      window.setTimeout(() => setHeartBurst(null), 850);
    }
    lastTap.current = now;
  }

  async function savePostEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingPost) return;
    setSavingEdit(true);
    const { error: updateError } = await createClient().from("posts").update({
      caption: editCaption.trim(),
      location_name: editLocation.trim() || null,
      latitude: editLocation.trim() === editingPost.post.location_name ? editingPost.post.latitude : null,
      longitude: editLocation.trim() === editingPost.post.location_name ? editingPost.post.longitude : null,
    }).eq("id", editingPost.post.id).eq("user_id", userId);
    if (updateError) setError(updateError.message);
    else {
      setEditingPost(null);
      await load();
    }
    setSavingEdit(false);
  }

  async function deletePost(item: FeedPost) {
    if (!window.confirm("Delete this post and its photos/videos? This cannot be undone.")) return;
    const supabase = createClient();
    const grouped = new Map<string, string[]>();
    for (const media of item.media) grouped.set(media.bucket, [...(grouped.get(media.bucket) ?? []), media.path]);
    for (const [bucket, paths] of grouped) {
      const { error: storageError } = await supabase.storage.from(bucket).remove(paths);
      if (storageError) {
        setError(`Could not delete the post media: ${storageError.message}`);
        return;
      }
    }
    const { error: deleteError } = await supabase.from("posts").delete().eq("id", item.post.id).eq("user_id", userId);
    if (deleteError) setError(`Media was removed, but the post could not be deleted: ${deleteError.message}`);
    else await load();
  }

  async function deleteMedia(item: FeedPost, media: FeedPost["media"][number]) {
    if (!window.confirm("Remove this photo or video from the post?")) return;
    const supabase = createClient();
    const { error: storageError } = await supabase.storage.from(media.bucket).remove([media.path]);
    if (storageError) {
      setError(storageError.message);
      return;
    }
    const { error: rowError } = await supabase.from("post_media").delete().eq("id", media.id);
    if (rowError) setError(`Media file was removed, but its post entry could not be deleted: ${rowError.message}`);
    else await load();
  }

  async function replaceMedia(media: FeedPost["media"][number], file?: File) {
    if (!file || (!file.type.startsWith("image/") && !file.type.startsWith("video/"))) return;
    if (file.size > 50 * 1024 * 1024) {
      setError("Choose a video smaller than 50 MB.");
      return;
    }
    const supabase = createClient();
    const uploadFile = file.type.startsWith("image/")
      ? await imageCompression(file, { maxSizeMB: 1.5, maxWidthOrHeight: 2400, useWebWorker: true, fileType: "image/jpeg" })
      : file;
    const extension = uploadFile.type === "image/jpeg" ? "jpg" : file.name.split(".").pop() || "mp4";
    const path = `${userId}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await supabase.storage.from(media.bucket).upload(path, uploadFile, {
      contentType: uploadFile.type,
    });
    if (uploadError) {
      setError(uploadError.message);
      return;
    }
    const { error: updateError } = await supabase.from("post_media").update({
      storage_path: path,
      content_type: uploadFile.type,
    }).eq("id", media.id);
    if (updateError) {
      const { error: cleanupError } = await supabase.storage.from(media.bucket).remove([path]);
      setError(`${updateError.message}${cleanupError ? ` Cleanup failed: ${cleanupError.message}` : ""}`);
      return;
    }
    const { error: removeError } = await supabase.storage.from(media.bucket).remove([media.path]);
    if (removeError) setError(`Media was replaced, but the old file could not be removed: ${removeError.message}`);
    await load();
  }

  async function addComment(event: FormEvent<HTMLFormElement>, postId: string) {
    event.preventDefault();
    const body = drafts[postId]?.trim();
    if (!body) return;
    const { error: insertError } = await createClient().from("comments").insert({
      post_id: postId,
      user_id: userId,
      body,
    });
    if (insertError) setError(insertError.message);
    else {
      setDrafts((value) => ({ ...value, [postId]: "" }));
      await load();
    }
  }

  async function pinComment(postId: string, commentId: string, currentlyPinned: boolean) {
    const supabase = createClient();
    const { error: clearError } = await supabase.from("comments").update({ is_pinned: false }).eq("post_id", postId).eq("is_pinned", true);
    if (clearError) {
      setError(clearError.message);
      return;
    }
    if (!currentlyPinned) {
      const { error: pinError } = await supabase.from("comments").update({ is_pinned: true }).eq("id", commentId);
      if (pinError) setError(pinError.message);
    }
    await load();
  }

  const visiblePosts = posts.filter((item) => {
    if (activeFilter === "reels") return item.post.post_type === "reel";
    if (activeFilter === "spotted") return Boolean(item.post.spotted_user_id);
    return true;
  });

  return (
    <div>
      <StoryStrip />
      <div className="flex items-center justify-between px-5 pb-2 pt-6">
        <div>
          <p className="text-[10px] uppercase tracking-[0.3em] text-rose">A little more us</p>
          <h1 className="mt-1 text-2xl font-light">The moments</h1>
        </div>
        <div className="flex gap-2 px-4 pb-2">
          {(["all", "reels", "spotted"] as const).map((filter) => (
            <button key={filter} onClick={() => setActiveFilter(filter)} className={`rounded-full border px-3 py-1.5 text-[10px] capitalize ${activeFilter === filter ? "border-rose bg-rose/10 text-rose" : "border-line text-muted"}`}>
              {filter === "all" ? "All moments" : filter === "spotted" ? "Spotted 👀" : "Reels"}
            </button>
          ))}
        </div>
        <Link href="/create" aria-label="Create a post" className="flex h-10 w-10 items-center justify-center rounded-full border border-line text-rose"><Send size={17} /></Link>
      </div>
      {error && <p role="alert" className="mx-5 my-3 rounded-xl border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}
      {loading ? (
        <div className="space-y-5 p-5"><div className="h-80 animate-pulse rounded-3xl bg-panel" /><div className="h-80 animate-pulse rounded-3xl bg-panel" /></div>
      ) : visiblePosts.length === 0 ? (
        <div className="mx-5 my-8 rounded-3xl border border-dashed border-line px-6 py-14 text-center">
          <Heart className="mx-auto mb-4 text-rose" size={27} />
          <h2 className="text-lg font-light">Your story starts here</h2>
          <p className="mt-2 text-sm text-muted">Save your first little moment together.</p>
          <Link href="/create" className="mt-5 inline-flex rounded-full bg-rose px-5 py-2.5 text-sm font-medium text-ink">Share a memory</Link>
        </div>
      ) : (
        <div className="space-y-6 px-3 pb-6 pt-3 sm:px-5">
          {visiblePosts.map((item) => {
            const current = activePhoto[item.post.id] ?? 0;
            const pinned = item.comments.find((comment) => comment.is_pinned);
            return (
              <article id={`post-${item.post.id}`} key={item.post.id} className="overflow-hidden border-y border-white/[0.08] bg-black">
                <div className="flex items-center gap-3 px-4 py-3.5">
                  <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-rose/15 text-xs text-rose">
                    {initials(item.author?.display_name ?? "Us")}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.author?.display_name ?? "Us"}</p>
                    {item.post.location_name && <p className="mt-0.5 flex items-center gap-1 text-[10px] text-muted"><MapPin size={11} />{item.post.location_name}</p>}
                  </div>
                  {item.post.user_id === userId && (
                    <div className="flex gap-2">
                      <button aria-label="Edit post" onClick={() => { setEditingPost(item); setEditCaption(item.post.caption); setEditLocation(item.post.location_name ?? ""); }} className="text-muted"><Pencil size={16} /></button>
                      <button aria-label="Delete post" onClick={() => void deletePost(item)} className="text-muted"><Trash2 size={16} /></button>
                    </div>
                  )}
                  <button aria-label="More options" className="text-muted"><MoreHorizontal size={19} /></button>
                </div>
                <div
                  className="relative aspect-square touch-pan-y bg-ink"
                  onClick={(event) => onPhotoTap(event, item.post.id)}
                >
                  {item.media.length ? (
                    <div
                      ref={(node) => { carouselRefs.current[item.post.id] = node; }}
                      className="horizontal-scroll snap-carousel flex h-full w-full snap-x snap-mandatory"
                      onScroll={(event) => {
                        const element = event.currentTarget;
                        const next = Math.round(element.scrollLeft / element.clientWidth);
                        setActivePhoto((value) => value[item.post.id] === next ? value : { ...value, [item.post.id]: next });
                      }}
                    >
                      {item.media.map((media, index) => (
                        <div key={media.id} className="relative h-full w-full shrink-0 snap-center bg-ink">
                          {media.contentType.startsWith("video/")
                            ? <FeedVideo src={media.url} label={item.post.caption || "A shared reel"} />
                            : <img src={media.url} alt={item.post.caption || "A shared memory"} loading="lazy" decoding="async" className="h-full w-full object-cover" />}
                          {item.post.user_id === userId && current === index && (
                            <div className="absolute bottom-3 right-3 flex gap-2">
                              <label aria-label="Replace current photo or video" onClick={(event) => event.stopPropagation()} className="cursor-pointer rounded-full bg-black/70 p-2 text-white">
                                <Pencil size={14} />
                                <input type="file" accept="image/*,video/*" className="sr-only" onChange={(event: ChangeEvent<HTMLInputElement>) => { void replaceMedia(media, event.target.files?.[0]); event.target.value = ""; }} />
                              </label>
                              <button aria-label="Remove current photo or video" onClick={(event) => { event.stopPropagation(); void deleteMedia(item, media); }} className="rounded-full bg-black/70 p-2 text-white"><Trash2 size={15} /></button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); void load(); }}
                      className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-muted"
                    >
                      <span>Photo unavailable</span>
                      <span className="text-xs text-rose">Tap to retry</span>
                    </button>
                  )}
                  <AnimatePresence>
                    {heartBurst?.postId === item.post.id && <motion.div key={heartBurst.sequence} initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1.15, opacity: 1 }} exit={{ scale: 1.4, opacity: 0 }} className="pointer-events-none absolute inset-0 flex items-center justify-center"><Heart size={100} className="fill-white text-white drop-shadow-lg" /></motion.div>}
                  </AnimatePresence>
                  {item.post.spotted_user_id && (
                    <span className="absolute left-3 top-3 rounded-full bg-black/65 px-3 py-1 text-[10px] text-white">Spotted 👀</span>
                  )}
                  {item.media.length > 1 && (
                    <>
                      <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-[10px]">{current + 1} / {item.media.length}</span>
                      <div className="absolute bottom-3 left-0 right-0 flex justify-center gap-1">
                        {item.media.slice(Math.max(0, current - 4), current + 5).map((media, index) => {
                          const dotIndex = Math.max(0, current - 4) + index;
                          return <button key={media.id} aria-label={`Go to photo ${dotIndex + 1}`} onClick={(event) => { event.stopPropagation(); setActivePhoto((value) => ({ ...value, [item.post.id]: dotIndex })); }} className={`h-1.5 w-1.5 rounded-full transition-colors ${dotIndex === current ? "bg-rose" : "bg-white/60"}`} />;
                        })}
                      </div>
                    </>
                  )}
                </div>
                <div className="px-4 pb-4 pt-3">
                  <div className="flex items-center gap-4">
                    <button aria-label="Send a heart" onClick={() => void toggleLike(item)} className="text-rose active:scale-125">
                      <Heart size={23} className="fill-rose" />
                    </button>
                    <a href={`#comments-${item.post.id}`} aria-label="View comments"><MessageCircle size={22} /></a>
                    <span className="ml-auto text-[11px] text-muted">{item.likes.toLocaleString()} {item.likes === 1 ? "heart" : "hearts"}</span>
                  </div>
                  {item.post.caption && <p className="mt-3 whitespace-pre-wrap text-sm"><span className="mr-2 font-medium">{item.author?.display_name ?? "Us"}</span>{item.post.caption}</p>}
                  {pinned && (
                    <div className="mt-3 flex gap-2 rounded-xl border border-rose/15 bg-rose/[0.06] p-3 text-xs">
                      <Pin size={14} className="mt-0.5 shrink-0 text-rose" />
                      <p><span className="mr-1 font-medium">{pinned.author?.display_name ?? "Us"}</span>{pinned.body}</p>
                    </div>
                  )}
                  {editingPost && (
                    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/75 p-3 sm:items-center">
                      <form onSubmit={savePostEdit} className="w-full max-w-md rounded-3xl border border-line bg-panel p-5 pb-[max(env(safe-area-inset-bottom),20px)]">
                        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-light">Edit your post</h2><button type="button" onClick={() => setEditingPost(null)} aria-label="Close edit form"><X size={18} /></button></div>
                        <label className="block text-xs text-muted">Caption<textarea value={editCaption} onChange={(event) => setEditCaption(event.target.value)} maxLength={2200} rows={4} className="mt-2 w-full rounded-xl border border-line bg-ink p-3 text-sm text-white outline-none" /></label>
                        <label className="mt-3 block text-xs text-muted">Place<input value={editLocation} onChange={(event) => setEditLocation(event.target.value)} maxLength={200} className="mt-2 h-11 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none" /></label>
                        <button disabled={savingEdit} className="mt-4 h-11 w-full rounded-xl bg-rose text-sm font-medium text-ink disabled:opacity-50">{savingEdit ? "Saving…" : "Save changes"}</button>
                      </form>
                    </div>
                  )}
                  {item.comments.filter((comment) => !comment.is_pinned).slice(-2).map((comment) => (
                    <div key={comment.id} className="group mt-2 flex items-start gap-2 text-xs">
                      <p className="flex-1"><span className="mr-1 font-medium">{comment.author?.display_name ?? "Us"}</span>{comment.body}<span className="ml-2 text-[9px] text-muted">{formatDistanceToNow(new Date(comment.created_at), { addSuffix: true })}</span></p>
                      <button onClick={() => void pinComment(item.post.id, comment.id, false)} title="Pin this note" className="text-muted opacity-0 transition group-hover:opacity-100 focus:opacity-100"><Pin size={13} /></button>
                    </div>
                  ))}
                  {item.comments.length > 2 && <a href={`#comments-${item.post.id}`} className="mt-2 inline-block text-[11px] text-muted">View all {item.comments.length} notes</a>}
                  <p className="mt-3 text-[9px] uppercase tracking-wider text-muted">{formatDistanceToNow(new Date(item.post.created_at), { addSuffix: true })}</p>
                  <div id={`comments-${item.post.id}`} className="mt-3 max-h-36 space-y-2 overflow-y-auto scroll-smooth">
                    {item.comments.map((comment) => (
                      <div key={comment.id} className="flex items-center gap-2 text-xs">
                        {comment.is_pinned && <Pin size={12} className="text-rose" />}
                        <p className="flex-1"><span className="mr-1 font-medium">{comment.author?.display_name ?? "Us"}</span>{comment.body}<span className="ml-2 text-[9px] text-muted">{formatDistanceToNow(new Date(comment.created_at), { addSuffix: true })}</span></p>
                        <button onClick={() => void pinComment(item.post.id, comment.id, comment.is_pinned)} title={comment.is_pinned ? "Unpin note" : "Pin note"} className={comment.is_pinned ? "text-rose" : "text-muted"}><Pin size={13} /></button>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={(event) => void addComment(event, item.post.id)} className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                    <input value={drafts[item.post.id] ?? ""} onChange={(event) => setDrafts((value) => ({ ...value, [item.post.id]: event.target.value }))} placeholder="Leave a sweet note…" maxLength={1000} className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted" />
                    <button disabled={!drafts[item.post.id]?.trim()} className="text-xs font-medium text-rose disabled:opacity-40">Post</button>
                  </form>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <div ref={pageEndRef} className="h-1" aria-hidden="true" />
      {loadingMore && <p className="py-5 text-center text-xs text-muted">Loading more moments…</p>}
    </div>
  );
}
