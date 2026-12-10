"use client";

/* eslint-disable @next/next/no-img-element -- Supabase media uses short-lived signed URLs. */
import dynamic from "next/dynamic";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { Heart, MapPin, Plus, X } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { signPrivateMedia } from "@/lib/sign-private-media";
import { geocodePlace } from "@/lib/geocode";
import { readableError } from "@/lib/utils";
import type { CouplePlan, Post, PostMedia, WishlistPin } from "@/types/database";
import type { MapPin as MapPoint } from "@/components/leaflet-map";

const LeafletMap = dynamic(() => import("@/components/leaflet-map"), {
  ssr: false,
  loading: () => <div className="h-full animate-pulse bg-panel" />,
});

type Memory = Post & { photoUrls: { url: string; contentType: string }[] };

export default function TripMap() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [wishlist, setWishlist] = useState<WishlistPin[]>([]);
  const [plannedTrips, setPlannedTrips] = useState<CouplePlan[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<"memory" | "wishlist" | "plan" | null>(null);
  const [addingWish, setAddingWish] = useState(false);
  const [place, setPlace] = useState("");
  const [wishTitle, setWishTitle] = useState("");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [postResult, wishResult, planResult] = await Promise.all([
      supabase.from("posts").select("*").not("latitude", "is", null).not("longitude", "is", null).order("created_at", { ascending: false }),
      supabase.from("wishlist_pins").select("*").order("created_at", { ascending: false }),
      supabase.from("couple_plans").select("*").in("category", ["trip", "bucket_list"]).eq("is_completed", false).not("latitude", "is", null).not("longitude", "is", null),
    ]);
    if (postResult.error || wishResult.error || planResult.error) {
      setError((postResult.error ?? wishResult.error ?? planResult.error)?.message ?? "Could not load map memories.");
      setLoading(false);
      return;
    }
    const rows = postResult.data ?? [];
    const mediaResult = rows.length
      ? await supabase.from("post_media").select("*").in("post_id", rows.map((row) => row.id)).order("position")
      : { data: [], error: null };
    if (mediaResult.error) {
      setError(mediaResult.error.message);
      setLoading(false);
      return;
    }
    const mediaRows = (mediaResult.data ?? []) as PostMedia[];
    const { urls: signed } = await signPrivateMedia(supabase, mediaRows);
    setMemories(rows.map((post) => ({
      ...post,
      photoUrls: mediaRows.flatMap((media) => {
        const url = signed.get(media.id);
        return media.post_id === post.id && url ? [{ url, contentType: media.content_type }] : [];
      }),
    })));
    setWishlist(wishResult.data ?? []);
    setPlannedTrips(planResult.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load, reloadKey]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("live-trip-map")
      .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, () => setReloadKey((value) => value + 1))
      .on("postgres_changes", { event: "*", schema: "public", table: "post_media" }, () => setReloadKey((value) => value + 1))
      .on("postgres_changes", { event: "*", schema: "public", table: "wishlist_pins" }, () => setReloadKey((value) => value + 1))
      .on("postgres_changes", { event: "*", schema: "public", table: "couple_plans" }, () => setReloadKey((value) => value + 1))
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, []);
  const pins: MapPoint[] = useMemo(() => [
    ...memories.flatMap((memory) => memory.latitude !== null && memory.longitude !== null
      ? [{ id: memory.id, title: memory.location_name ?? "A memory", latitude: memory.latitude, longitude: memory.longitude }]
      : []),
    ...wishlist.map((pin) => ({ id: `wish:${pin.id}`, title: pin.title, latitude: pin.latitude, longitude: pin.longitude, future: true })),
    ...plannedTrips.flatMap((plan) => plan.latitude !== null && plan.longitude !== null
      ? [{ id: `plan:${plan.id}`, title: plan.title, latitude: plan.latitude, longitude: plan.longitude, future: true, category: plan.category }]
      : []),
  ], [memories, plannedTrips, wishlist]);
  const selectedMemory = selectedKind === "memory" ? memories.find((memory) => memory.id === selectedId) : null;
  const selectedPlaceMemories = selectedMemory
    ? memories.filter((memory) => memory.location_name === selectedMemory.location_name)
    : [];
  const selectedWishlist = selectedKind === "wishlist" ? wishlist.find((pin) => `wish:${pin.id}` === selectedId) : null;
  const selectedPlan = selectedKind === "plan" ? plannedTrips.find((plan) => `plan:${plan.id}` === selectedId) : null;

  async function findPlace() {
    setError("");
    try {
      const found = await geocodePlace(place);
      if (!found) {
        setCoordinates(null);
        setError("We couldn't find that place. Try a nearby city or landmark.");
        return;
      }
      setPlace(found.name);
      setCoordinates({ latitude: found.latitude, longitude: found.longitude });
    } catch (reason) {
      setError(readableError(reason));
    }
  }

  async function saveWishlist(event: FormEvent) {
    event.preventDefault();
    if (!coordinates || !wishTitle.trim() || !place.trim()) return;
    setSaving(true);
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setError(authError?.message ?? "Your session expired. Please sign in again.");
      setSaving(false);
      return;
    }
    const { error: insertError } = await supabase.from("wishlist_pins").insert({
      user_id: user.id,
      title: wishTitle.trim(),
      location_name: place.trim(),
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
    });
    if (insertError) setError(insertError.message);
    else {
      setAddingWish(false);
      setWishTitle("");
      setPlace("");
      setCoordinates(null);
      await load();
    }
    setSaving(false);
  }

  return (
    <div className="px-4 pb-6 pt-6 sm:px-6">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div><p className="text-[10px] uppercase tracking-[0.3em] text-rose">Everywhere we’ve been</p><h1 className="mt-1 text-3xl font-light">Our trips</h1></div>
        <button onClick={() => setAddingWish(true)} className="flex items-center gap-2 rounded-full border border-rose/30 px-4 py-2.5 text-xs text-rose"><Plus size={15} /> Wishlist pin</button>
      </div>
      <div className="relative h-[calc(100svh-195px)] min-h-[430px] overflow-hidden rounded-3xl border border-line">
        {!loading && pins.length === 0 && <div className="pointer-events-none absolute left-1/2 top-5 z-[400] -translate-x-1/2 rounded-full bg-ink/90 px-4 py-2 text-center text-xs text-muted">Tag a memory or add a trip to see it here</div>}
        {loading ? <div className="h-full animate-pulse bg-panel" /> : <LeafletMap pins={pins} onSelect={(id) => {
          setSelectedId(id);
          setSelectedKind(id.startsWith("wish:") ? "wishlist" : id.startsWith("plan:") ? "plan" : "memory");
        }} />}
        {(selectedPlaceMemories.length > 0 || selectedWishlist || selectedPlan) && (
          <div className="absolute inset-x-0 bottom-0 z-[500] max-h-[58%] overflow-y-auto rounded-t-3xl border-t border-line bg-panel/95 p-4 pb-[max(env(safe-area-inset-bottom),24px)] shadow-2xl backdrop-blur-xl">
            <div className="mb-3 flex items-start justify-between">
              <div>
                <p className="flex items-center gap-1 text-[10px] uppercase tracking-widest text-rose"><MapPin size={11} />{selectedWishlist || selectedPlan ? "Someday, together" : "A place we remember"}</p>
                <h2 className="mt-1 text-xl font-light">{selectedWishlist?.title ?? selectedPlan?.title ?? selectedMemory?.location_name}</h2>
                {selectedWishlist && <p className="mt-1 text-xs text-muted">{selectedWishlist.location_name}</p>}
                {selectedPlan && <p className="mt-1 text-xs text-muted">{selectedPlan.location_name}{selectedPlan.scheduled_for ? ` · ${format(new Date(selectedPlan.scheduled_for), "MMM d, yyyy")}` : ""}</p>}
              </div>
              <button aria-label="Close memory details" onClick={() => setSelectedId(null)} className="rounded-full border border-line p-2 text-muted"><X size={15} /></button>
            </div>
            {selectedPlaceMemories.length > 0 && (
              <div className="space-y-4">
                {selectedPlaceMemories.map((memory) => (
                  <article key={memory.id} className="rounded-2xl border border-line p-3">
                    <p className="mb-2 text-[10px] text-muted">{format(new Date(memory.created_at), "MMMM d, yyyy")}</p>
                    <div className="flex gap-2 overflow-x-auto">
                      {memory.photoUrls.map((media, index) => media.contentType.startsWith("video/")
                        ? <video key={media.url} src={media.url} controls playsInline className="h-28 w-28 shrink-0 rounded-xl object-cover" />
                        : <img key={media.url} src={media.url} alt={`Memory ${index + 1}`} className="h-28 w-28 shrink-0 rounded-xl object-cover" />)}
                    </div>
                    {memory.caption && <p className="mt-2 text-xs leading-relaxed">{memory.caption}</p>}
                  </article>
                ))}
              </div>
            )}
            {selectedPlan && <Link href="/plans" className="mt-3 inline-flex rounded-full border border-rose/30 px-4 py-2 text-xs text-rose">Open in our plans</Link>}
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
      <div className="mt-3 flex gap-4 text-[10px] text-muted"><span className="flex items-center gap-1"><Heart size={12} className="fill-rose text-rose" /> Shared memories</span><span className="flex items-center gap-1 text-rose">♡ Future wishlist</span></div>

      {addingWish && (
        <div className="fixed inset-0 z-[700] flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <form onSubmit={saveWishlist} className="w-full max-w-md rounded-3xl border border-line bg-panel p-5 pb-[max(env(safe-area-inset-bottom),20px)]">
            <div className="mb-5 flex items-center justify-between"><div><p className="text-[10px] uppercase tracking-[0.25em] text-rose">For a future us</p><h2 className="text-xl font-light">Pin a someday</h2></div><button type="button" onClick={() => setAddingWish(false)} aria-label="Close" className="p-2 text-muted"><X size={19} /></button></div>
            <label className="block text-xs text-muted">Dream trip<input required value={wishTitle} onChange={(event) => setWishTitle(event.target.value)} maxLength={100} placeholder="See the northern lights" className="mt-2 h-11 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none focus:border-rose/70" /></label>
            <label className="mt-4 block text-xs text-muted">Place
              <div className="mt-2 flex gap-2"><input required value={place} onChange={(event) => { setPlace(event.target.value); setCoordinates(null); }} maxLength={200} placeholder="Tromsø, Norway" className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none focus:border-rose/70" /><button type="button" onClick={() => void findPlace()} className="rounded-xl border border-line px-3 text-xs text-rose">{coordinates ? "Pinned" : "Find"}</button></div>
            </label>
            {error && <p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
            <button disabled={saving || !coordinates} className="mt-5 h-11 w-full rounded-xl bg-rose text-sm font-medium text-ink disabled:opacity-40">{saving ? "Saving…" : "Save to wishlist"}</button>
          </form>
        </div>
      )}
    </div>
  );
}
