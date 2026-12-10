"use client";

import imageCompression from "browser-image-compression";
import { ArrowLeft, Check, ImagePlus, MapPin, X } from "lucide-react";
import Link from "next/link";
import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { geocodePlace } from "@/lib/geocode";
import { readableError } from "@/lib/utils";
import type { Profile } from "@/types/database";

export default function CreateMemory({ initialKind = "post" }: { initialKind?: "post" | "story" }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [caption, setCaption] = useState("");
  const [place, setPlace] = useState("");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [kind, setKind] = useState<"post" | "story">(initialKind);
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [partner, setPartner] = useState<Profile | null>(null);
  const [spotted, setSpotted] = useState(false);
  const previews = useMemo(() => files.slice(0, 12).map((file) => URL.createObjectURL(file)), [files]);

  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);
  useEffect(() => {
    let active = true;
    async function loadPartner() {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: otherMember } = await supabase.from("couple_members").select("id").neq("id", user.id).maybeSingle();
      if (!otherMember) return;
      const { data: partnerProfile } = await supabase.from("profiles").select("*").eq("id", otherMember.id).maybeSingle();
      if (active && partnerProfile) setPartner(partnerProfile);
    }
    void loadPartner();
    return () => { active = false; };
  }, []);

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (selected.some((file) => !file.type.startsWith("image/") && !file.type.startsWith("video/"))) {
      setError("Please choose image or video files only.");
      return;
    }
    if (selected.some((file) => file.size > 50 * 1024 * 1024)) {
      setError("Each photo or video must be smaller than 50 MB.");
      return;
    }
    setError("");
    setFiles((current) => [...current, ...selected]);
  }

  async function lookupPlace() {
    if (!place.trim()) return;
    setLookingUp(true);
    setError("");
    try {
      const result = await geocodePlace(place);
      if (!result) {
        setCoordinates(null);
        setError("We couldn't find that place. Try a nearby city or landmark.");
      } else {
        setPlace(result.name);
        setCoordinates({ latitude: result.latitude, longitude: result.longitude });
      }
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setLookingUp(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!files.length) {
      setError("Add at least one photo first.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("Preparing your photos…");
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setBusy(false);
      setError(authError?.message ?? "Your session expired. Please sign in again.");
      return;
    }
    const uploaded: string[] = [];
    const persistedStoryPaths: string[] = [];
    let postId: string | null = null;
    let firstStoryId: string | null = null;
    try {
      const bucket = kind === "post" ? "posts" : "stories";
      const paths: string[] = [];
      const contentTypes: string[] = [];
      for (let index = 0; index < files.length; index += 1) {
        const source = files[index];
        setStatus(`Preparing ${source.type.startsWith("video/") ? "video" : "photo"} ${index + 1} of ${files.length}…`);
        const mediaFile = source.type.startsWith("image/")
          ? await imageCompression(source, {
              maxSizeMB: 1.5,
              maxWidthOrHeight: 2400,
              useWebWorker: true,
              fileType: "image/jpeg",
            })
          : source;
        const ext = mediaFile.type === "image/jpeg" ? "jpg" : source.name.split(".").pop() || "mp4";
        const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
        setStatus(`Uploading ${files[index].type.startsWith("video/") ? "video" : "photo"} ${index + 1} of ${files.length}…`);
        const { error: uploadError } = await supabase.storage
          .from(bucket)
          .upload(path, mediaFile, { contentType: mediaFile.type, upsert: false });
        if (uploadError) throw uploadError;
        paths.push(path);
        contentTypes.push(mediaFile.type);
        uploaded.push(path);
      }

      if (kind === "post") {
        const { data: post, error: postError } = await supabase.from("posts").insert({
          user_id: user.id,
          caption: caption.trim(),
          location_name: place.trim() || null,
          latitude: coordinates?.latitude ?? null,
          longitude: coordinates?.longitude ?? null,
          post_type: files.some((file) => file.type.startsWith("video/")) ? "reel" : "photo",
          spotted_user_id: spotted ? partner?.id ?? null : null,
        }).select("id").single();
        if (postError) throw postError;
        postId = post.id;
        const mediaRows = paths.map((storage_path, position) => ({
            post_id: post.id,
            storage_path,
            position,
            bucket_id: bucket,
            content_type: contentTypes[position],
          }));
        for (let start = 0; start < mediaRows.length; start += 500) {
          const { error: mediaError } = await supabase.from("post_media").insert(mediaRows.slice(start, start + 500));
          if (mediaError) throw mediaError;
        }
      } else {
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        const storyRows = paths.map((storage_path, index) => ({
            user_id: user.id,
            storage_path,
            caption: caption.trim(),
            expires_at: expiresAt,
            bucket_id: bucket,
            content_type: contentTypes[index],
          }));
        for (let start = 0; start < storyRows.length; start += 500) {
          const batch = storyRows.slice(start, start + 500);
          const { data: insertedStories, error: storyError } = await supabase.from("stories").insert(batch).select("id,storage_path");
          if (storyError) throw storyError;
          persistedStoryPaths.push(...batch.map((story) => story.storage_path));
          firstStoryId ??= insertedStories?.find((story) => story.storage_path === batch[0]?.storage_path)?.id ?? null;
        }
      }
      setStatus("Saved to your little world.");
      router.replace(kind === "post" ? "/feed" : firstStoryId ? `/feed?story=${firstStoryId}` : "/feed");
      router.refresh();
    } catch (reason) {
      const cleanupErrors: string[] = [];
      if (uploaded.length) {
        const { error: storageError } = await supabase.storage.from(kind === "post" ? "posts" : "stories").remove(uploaded);
        if (storageError) cleanupErrors.push(storageError.message);
      }
      if (postId) {
        const { error: deleteError } = await supabase.from("posts").delete().eq("id", postId);
        if (deleteError) cleanupErrors.push(deleteError.message);
      }
      for (let start = 0; start < persistedStoryPaths.length; start += 500) {
        const { error: deleteError } = await supabase.from("stories")
          .delete()
          .eq("user_id", user.id)
          .in("storage_path", persistedStoryPaths.slice(start, start + 500));
        if (deleteError) cleanupErrors.push(deleteError.message);
      }
      setError(`${readableError(reason)}${cleanupErrors.length ? ` Cleanup also failed: ${cleanupErrors.join("; ")}` : ""}`);
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="px-5 pb-10 pt-6">
      <div className="mb-6 flex items-center gap-3">
        <Link href="/feed" aria-label="Back to feed" className="flex h-10 w-10 items-center justify-center rounded-full border border-line"><ArrowLeft size={18} /></Link>
        <div><p className="text-[10px] uppercase tracking-[0.3em] text-rose">Make a memory</p><h1 className="text-2xl font-light">Share a moment</h1></div>
      </div>
      <form onSubmit={submit} className="mx-auto max-w-xl space-y-5">
        <div className="rounded-3xl border border-line bg-panel p-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm">Photos & videos <span className="text-muted">({files.length} selected)</span></p>
            <label className="flex cursor-pointer items-center gap-2 rounded-full border border-rose/30 px-3 py-2 text-xs text-rose">
              <ImagePlus size={15} /> Choose photos
              <input type="file" accept="image/*,video/*" multiple onChange={chooseFiles} className="sr-only" />
            </label>
          </div>
          {previews.length ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {previews.map((url, index) => (
                <div key={url} className="relative aspect-square overflow-hidden rounded-xl bg-ink">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Selected photo ${index + 1}`} className="h-full w-full object-cover" />
                  <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => setFiles((value) => value.filter((_, position) => position !== index))} className="absolute right-1 top-1 rounded-full bg-black/70 p-1.5"><X size={13} /></button>
                </div>
              ))}
              {files.length > previews.length && <p className="col-span-full py-2 text-center text-xs text-muted">And {files.length - previews.length} more selected · all will upload</p>}
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-rose/40 text-rose">
                <ImagePlus size={20} /><span className="mt-1 text-[10px]">Add more</span>
                <input type="file" accept="image/*,video/*" multiple onChange={chooseFiles} className="sr-only" />
              </label>
            </div>
          ) : (
            <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-line text-center">
              <ImagePlus size={27} className="mb-3 text-rose" />
              <span className="text-sm">Choose the moments you want to keep</span>
              <span className="mt-1 text-[11px] text-muted">Select any number · photos are compressed · up to 50 MB each</span>
              <input type="file" accept="image/*,video/*" multiple onChange={chooseFiles} className="sr-only" />
            </label>
          )}
        </div>
        {kind === "post" && partner && (
          <label className="flex items-center justify-between rounded-2xl border border-line bg-panel p-4 text-sm">
            <span>Spotted {partner.display_name} 👀<span className="mt-1 block text-[10px] text-muted">Show this candid post in the Spotted tab.</span></span>
            <input type="checkbox" checked={spotted} onChange={(event) => setSpotted(event.target.checked)} className="h-5 w-5 accent-[#d9a09a]" />
          </label>
        )}
        <div className="rounded-3xl border border-line bg-panel p-4">
          <label className="block text-xs text-muted">A caption, if you like
            <textarea value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2200} rows={3} placeholder="A tiny note for later…" className="mt-2 w-full resize-none rounded-xl border border-line bg-ink p-3 text-sm text-white outline-none focus:border-rose/70" />
          </label>
          <div className="mt-4">
            <label className="block text-xs text-muted">Place / city
              <div className="mt-2 flex gap-2">
                <input value={place} onChange={(event) => { setPlace(event.target.value); setCoordinates(null); }} maxLength={200} placeholder="e.g. Kyoto, Japan" className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none focus:border-rose/70" />
                <button type="button" onClick={() => void lookupPlace()} disabled={lookingUp || !place.trim()} className="flex items-center gap-1 rounded-xl border border-line px-3 text-xs text-rose disabled:opacity-40">{coordinates ? <Check size={15} /> : <MapPin size={15} />}{lookingUp ? "Finding…" : coordinates ? "Pinned" : "Pin place"}</button>
              </div>
            </label>
            {place && !coordinates && <p className="mt-2 text-[10px] text-muted">The place name will be saved; pin it to add exact map coordinates.</p>}
          </div>
        </div>
        <fieldset className="rounded-3xl border border-line bg-panel p-4">
          <legend className="px-2 text-xs text-muted">Where should this live?</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["post", "story"] as const).map((value) => (
              <button key={value} type="button" onClick={() => setKind(value)} className={`rounded-2xl border p-3 text-left transition ${kind === value ? "border-rose/60 bg-rose/10" : "border-line"}`}>
                <span className="block text-sm">{value === "post" ? "Our feed" : "24-hour story"}</span>
                <span className="mt-1 block text-[10px] text-muted">{value === "post" ? "A lasting shared post" : "Disappears from stories in 24h"}</span>
              </button>
            ))}
          </div>
        </fieldset>
        {error && <p role="alert" className="rounded-xl border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}
        {status && <p role="status" className="text-sm text-rose">{status}</p>}
        <button disabled={busy || files.length === 0} className="h-12 w-full rounded-xl bg-rose text-sm font-medium text-ink transition hover:bg-[#e6b3ae] disabled:opacity-40">{busy ? "Saving…" : "Share this memory"}</button>
      </form>
    </div>
  );
}
