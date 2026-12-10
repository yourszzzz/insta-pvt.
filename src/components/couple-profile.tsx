"use client";

/* eslint-disable @next/next/no-img-element -- Supabase media uses signed URLs. */
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Heart, ImagePlus, LogOut, Pencil, UserRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { signPrivateMedia } from "@/lib/sign-private-media";
import { initials } from "@/lib/utils";
import type { Highlight, HighlightItem, Post, PostMedia, Profile } from "@/types/database";

type GridPost = Post & { previewUrl: string | null; contentType: string | null; bucketId: string | null };
type Album = Highlight & { coverUrl: string | null };

export default function CoupleProfile() {
  const router = useRouter();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [userId, setUserId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [posts, setPosts] = useState<GridPost[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"posts" | "reels" | "spotted">("posts");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedPost, setSelectedPost] = useState<GridPost | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [signingOut, setSigningOut] = useState(false);

  const profile = profiles.find((item) => item.id === selectedId) ?? null;
  const displayedPosts = useMemo(() => posts.filter((post) => {
    if (activeTab === "reels") return post.user_id === selectedId && post.post_type === "reel";
    if (activeTab === "spotted") return post.spotted_user_id === selectedId;
    return post.user_id === selectedId;
  }), [activeTab, posts, selectedId]);
  const postCount = posts.filter((post) => post.user_id === selectedId).length;
  const loveCount = posts.filter((post) => post.user_id === selectedId).reduce((sum, post) => sum + Number(post.like_count), 0);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setError(authError?.message ?? "Please sign in to view your profiles.");
      setLoading(false);
      return;
    }
    setUserId(user.id);
    const [membersResult, profilesResult, postsResult, mediaResult, albumsResult, itemsResult, settingsResult] = await Promise.all([
      supabase.from("couple_members").select("id,slot").order("slot"),
      supabase.from("profiles").select("*"),
      supabase.from("posts").select("*").order("created_at", { ascending: false }),
      supabase.from("post_media").select("*").order("position"),
      supabase.from("highlights").select("*").order("created_at", { ascending: true }),
      supabase.from("highlight_items").select("*").order("position"),
      supabase.from("couple_settings").select("*").eq("id", true).maybeSingle(),
    ]);
    const issue = membersResult.error ?? profilesResult.error ?? postsResult.error ?? mediaResult.error ?? albumsResult.error ?? itemsResult.error ?? settingsResult.error;
    if (issue) {
      setError(issue.message);
      setLoading(false);
      return;
    }
    const memberOrder = membersResult.data ?? [];
    const profileRows = (profilesResult.data ?? []) as Profile[];
    const orderedProfiles = memberOrder.flatMap((member) => {
      const row = profileRows.find((candidate) => candidate.id === member.id);
      return row ? [row] : [];
    });
    setProfiles(orderedProfiles);
    setSelectedId((previous) => orderedProfiles.some((row) => row.id === previous) ? previous : user.id);
    const postRows = (postsResult.data ?? []) as Post[];
    const mediaRows = (mediaResult.data ?? []) as PostMedia[];
    const { urls: signedMedia } = await signPrivateMedia(supabase, mediaRows);
    const mediaCards = mediaRows.map((media) => ({
      ...media,
      url: signedMedia.get(media.id) ?? null,
    }));
    setPosts(postRows.map((post) => {
      const firstMedia = mediaCards.find((media) => media.post_id === post.id && media.url);
      return {
        ...post,
        previewUrl: firstMedia?.url ?? null,
        contentType: firstMedia?.content_type ?? null,
        bucketId: firstMedia?.bucket_id ?? null,
      };
    }));
    const allItems = (itemsResult.data ?? []) as HighlightItem[];
    setAlbums(((albumsResult.data ?? []) as Highlight[]).map((album) => {
      const coverItem = allItems.find((item) =>
        item.storage_path === album.cover_path &&
        ((albumsResult.data ?? []) as Highlight[]).find((candidate) => candidate.id === item.highlight_id)?.id === album.id,
      );
      const coverMedia = coverItem && mediaCards.find((media) => media.storage_path === coverItem.storage_path);
      return { ...album, coverUrl: coverMedia?.url ?? null };
    }));
    const coverPath = settingsResult.data?.cover_path;
    if (coverPath) {
      const { data: signedCover } = await supabase.storage.from("avatars").createSignedUrl(coverPath, 3600);
      setCoverUrl(signedCover?.signedUrl ?? null);
    } else {
      setCoverUrl(null);
    }
    setError("");
    setLoading(false);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load, reloadKey]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("live-couple-profiles");
    for (const table of ["profiles", "couple_settings", "posts", "post_media", "highlights", "highlight_items", "likes"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, () => setReloadKey((value) => value + 1));
    }
    channel.subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, []);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || profile.id !== userId) return;
    setSaving(true);
    const { error: saveError } = await createClient().from("profiles").update({
      display_name: profile.display_name.trim(),
      username: profile.username?.trim().replace(/^@/, "").toLowerCase() || null,
      bio: profile.bio.trim(),
    }).eq("id", userId);
    if (saveError) setError(saveError.message);
    else {
      setEditing(false);
      await load();
    }
    setSaving(false);
  }

  async function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const supabase = createClient();
    setSaving(true);
    const path = `${userId}/avatar-${crypto.randomUUID()}.${file.type === "image/png" ? "png" : "jpg"}`;
    const { error: uploadError } = await supabase.storage.from("avatars").upload(path, file, { contentType: file.type });
    if (uploadError) {
      setError(uploadError.message);
      setSaving(false);
      return;
    }
    const { error: updateError } = await supabase.from("profiles").update({ avatar_path: path }).eq("id", userId);
    if (updateError) setError(updateError.message);
    else await load();
    setSaving(false);
  }

  async function uploadCover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const supabase = createClient();
    setSaving(true);
    const path = `${userId}/couple-cover-${crypto.randomUUID()}.${file.type === "image/png" ? "png" : "jpg"}`;
    const { error: uploadError } = await supabase.storage.from("avatars").upload(path, file, { contentType: file.type });
    if (uploadError) {
      setError(uploadError.message);
      setSaving(false);
      return;
    }
    const { error: updateError } = await supabase.from("couple_settings").update({
      cover_path: path,
      updated_by: userId,
    }).eq("id", true);
    if (updateError) setError(updateError.message);
    else await load();
    setSaving(false);
  }

  async function signOut() {
    setSigningOut(true);
    const { error: signOutError } = await createClient().auth.signOut();
    if (signOutError) {
      setError(signOutError.message);
      setSigningOut(false);
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="px-4 pb-10 pt-5 sm:px-6">
      <div className="relative mb-5 h-44 overflow-hidden rounded-3xl border border-line bg-gradient-to-br from-[#4c3038] via-panel to-ink">
        {coverUrl && <img src={coverUrl} alt="Couple cover" className="absolute inset-0 h-full w-full object-cover opacity-75" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
        <div className="absolute bottom-4 left-5 text-white">
          <p className="text-[9px] uppercase tracking-[0.3em] text-rose">Our private world</p>
          <h1 className="mt-1 text-2xl font-light">Bhavuu <span className="text-rose">&</span> Hribhu</h1>
        </div>
        <label className="absolute bottom-4 right-4 flex cursor-pointer items-center gap-2 rounded-full bg-black/50 px-3 py-2 text-[10px] text-white">
          <Camera size={14} /> {coverUrl ? "Change cover" : "Add our cover"}
          <input type="file" accept="image/*" className="sr-only" onChange={(event) => void uploadCover(event)} />
        </label>
      </div>

      <div className="mb-5 flex gap-2">
        {profiles.map((person) => (
          <button key={person.id} onClick={() => { setSelectedId(person.id); setEditing(false); }} className={`rounded-full border px-4 py-2 text-xs ${selectedId === person.id ? "border-rose bg-rose/10 text-rose" : "border-line text-muted"}`}>
            {person.display_name}
          </button>
        ))}
      </div>

      {loading ? <div className="h-56 animate-pulse rounded-3xl bg-panel" /> : profile ? (
        <>
          <section className="rounded-3xl border border-line bg-panel p-5">
            <div className="flex items-start gap-4">
              <label className={`relative flex h-[76px] w-[76px] shrink-0 items-center justify-center overflow-hidden rounded-full border border-rose/30 bg-rose/10 text-xl text-rose ${profile.id === userId ? "cursor-pointer" : ""}`}>
                {profile.avatar_path ? (
                  <AvatarImage path={profile.avatar_path} />
                ) : initials(profile.display_name) || <UserRound />}
                {profile.id === userId && <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition hover:opacity-100"><Camera size={19} /></span>}
                {profile.id === userId && <input type="file" accept="image/*" className="sr-only" onChange={(event) => void uploadAvatar(event)} />}
              </label>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-light">{profile.display_name}</h2>
                <p className="mt-0.5 text-xs text-muted">@{profile.username || profile.display_name.toLowerCase().replace(/\s+/g, "")}</p>
                <div className="mt-4 flex justify-between gap-2 text-center">
                  <div><p className="text-sm font-medium">{postCount}</p><p className="text-[9px] text-muted">Posts</p></div>
                  <div><p className="text-sm font-medium">1</p><p className="text-[9px] text-muted">Mutual</p></div>
                  <div><p className="flex items-center justify-center gap-1 text-sm font-medium"><Heart size={12} className="fill-rose text-rose" />{loveCount.toLocaleString()}</p><p className="text-[9px] text-muted">Love received</p></div>
                </div>
              </div>
            </div>
            {editing && profile.id === userId ? (
              <form onSubmit={saveProfile} className="mt-5 space-y-3 border-t border-line pt-4">
                <label className="block text-xs text-muted">Display name<input required value={profile.display_name} onChange={(event) => setProfiles((rows) => rows.map((row) => row.id === profile.id ? { ...row, display_name: event.target.value } : row))} maxLength={60} className="mt-1 h-10 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none" /></label>
                <label className="block text-xs text-muted">Username<input value={profile.username ?? ""} onChange={(event) => setProfiles((rows) => rows.map((row) => row.id === profile.id ? { ...row, username: event.target.value } : row))} maxLength={30} placeholder="yourname" className="mt-1 h-10 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none" /></label>
                <label className="block text-xs text-muted">Bio<textarea value={profile.bio} onChange={(event) => setProfiles((rows) => rows.map((row) => row.id === profile.id ? { ...row, bio: event.target.value } : row))} maxLength={300} rows={3} className="mt-1 w-full rounded-xl border border-line bg-ink p-3 text-sm text-white outline-none" /></label>
                <div className="flex gap-2"><button disabled={saving} className="rounded-full bg-rose px-4 py-2 text-xs font-medium text-ink">Save profile</button><button type="button" onClick={() => { setEditing(false); void load(); }} className="rounded-full border border-line px-4 py-2 text-xs">Cancel</button></div>
              </form>
            ) : (
              <div className="mt-4 flex items-start justify-between gap-3 border-t border-line pt-4">
                <p className="whitespace-pre-wrap text-sm text-white/85">{profile.bio || "A little bit of us, saved here."}</p>
                {profile.id === userId && <button onClick={() => setEditing(true)} aria-label="Edit profile" className="rounded-full border border-line p-2 text-rose"><Pencil size={14} /></button>}
              </div>
            )}
          </section>

          <section className="mt-6">
            <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-medium">Highlights</h3><span className="text-[10px] text-muted">{albums.filter((album) => album.user_id === selectedId).length} collections</span></div>
            <div className="flex gap-4 overflow-x-auto pb-2">
              {albums.filter((album) => album.user_id === selectedId).map((album) => (
                <a key={album.id} href="/highlights" className="w-[76px] shrink-0 text-center">
                  <span className="mx-auto flex h-[68px] w-[68px] items-center justify-center overflow-hidden rounded-full border border-rose/40 p-1">
                    {album.coverUrl ? <img src={album.coverUrl} alt="" className="h-full w-full rounded-full object-cover" /> : <Heart size={20} className="text-rose" />}
                  </span>
                  <span className="mt-1 block truncate text-[10px]">{album.title}</span>
                </a>
              ))}
              {albums.every((album) => album.user_id !== selectedId) && <a href="/highlights" className="flex h-[68px] w-[68px] shrink-0 items-center justify-center rounded-full border border-dashed border-line text-muted"><ImagePlus size={19} /></a>}
            </div>
          </section>

          <section className="mt-6">
            <div className="grid grid-cols-3 border-b border-line">
              {(["posts", "reels", "spotted"] as const).map((tab) => (
                <button key={tab} onClick={() => setActiveTab(tab)} className={`border-b-2 py-3 text-xs capitalize ${activeTab === tab ? "border-rose text-rose" : "border-transparent text-muted"}`}>{tab === "spotted" ? "Spotted 👀" : tab === "reels" ? "Reels" : "Posts"}</button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1 pt-1">
              {displayedPosts.map((post) => (
                <button key={post.id} onClick={() => setSelectedPost(post)} className="relative aspect-square overflow-hidden bg-panel">
                  {post.previewUrl && post.contentType?.startsWith("video/")
                    ? <video src={post.previewUrl} muted playsInline className="h-full w-full object-cover" />
                    : post.previewUrl
                      ? <img src={post.previewUrl} alt={post.caption || "Shared memory"} className="h-full w-full object-cover" />
                      : <Heart className="mx-auto mt-10 text-rose" />}
                  {post.post_type === "reel" && <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-1 text-[8px] text-white">REEL</span>}
                  {post.spotted_user_id === selectedId && <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-1 text-[8px] text-white">SPOTTED</span>}
                </button>
              ))}
            </div>
            {!displayedPosts.length && <p className="py-9 text-center text-xs text-muted">Nothing here yet — the next memory is yours.</p>}
          </section>
        </>
      ) : <p className="rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted">Profile details will appear once the two member accounts are set up.</p>}

      {error && <p role="alert" className="mt-4 rounded-xl border border-red-900 bg-red-950/40 p-3 text-xs text-red-200">{error}</p>}
      <button type="button" onClick={() => void signOut()} disabled={signingOut} className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl border border-line py-3 text-xs text-muted transition-colors hover:text-white disabled:opacity-50">
        <LogOut size={15} />{signingOut ? "Signing out…" : "Sign out"}
      </button>
      {selectedPost && (
        <div onClick={() => setSelectedPost(null)} className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-4">
          <button aria-label="Close post" className="absolute right-5 top-6 rounded-full bg-white/10 p-2"><XIcon /></button>
          {selectedPost.previewUrl && (selectedPost.contentType?.startsWith("video/")
            ? <video onClick={(event) => event.stopPropagation()} src={selectedPost.previewUrl} controls playsInline className="max-h-[80svh] max-w-full rounded-xl" />
            : <img onClick={(event) => event.stopPropagation()} src={selectedPost.previewUrl} alt={selectedPost.caption} className="max-h-[80svh] max-w-full rounded-xl object-contain" />)}
        </div>
      )}
    </div>
  );
}

function AvatarImage({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    void createClient().storage.from("avatars").createSignedUrl(path, 3600).then(({ data, error }) => {
      if (error) console.error("Could not load profile avatar", error);
      else if (active) setUrl(data.signedUrl);
    });
    return () => { active = false; };
  }, [path]);
  return url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <UserRound size={24} />;
}

function XIcon() {
  return <span aria-hidden="true" className="block h-4 w-4 text-white">×</span>;
}
