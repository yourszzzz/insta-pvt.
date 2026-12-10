"use client";

/* eslint-disable @next/next/no-img-element -- Planner photos use private Supabase signed URLs. */
import imageCompression from "browser-image-compression";
import {
  addMonths,
  endOfMonth,
  endOfWeek,
  eachDayOfInterval,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Compass,
  Gift,
  Heart,
  ImagePlus,
  ListTodo,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { geocodePlace } from "@/lib/geocode";
import { signPrivateMedia } from "@/lib/sign-private-media";
import { readableError } from "@/lib/utils";
import type { CouplePlan, Profile } from "@/types/database";

const categories = [
  { value: "task", label: "To do", icon: ListTodo },
  { value: "date", label: "Date", icon: Heart },
  { value: "trip", label: "Trip", icon: Compass },
  { value: "bucket_list", label: "Bucket list", icon: Sparkles },
  { value: "surprise", label: "Surprise", icon: Gift },
] as const;

type PlanView = CouplePlan & { imageUrl: string | null; creatorName: string };
type Category = CouplePlan["category"];

function categoryInfo(value: Category) {
  return categories.find((category) => category.value === value) ?? categories[0];
}

export default function PlansHub() {
  const [plans, setPlans] = useState<PlanView[]>([]);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<PlanView | null>(null);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [category, setCategory] = useState<Category>("task");
  const [scheduledFor, setScheduledFor] = useState("");
  const [location, setLocation] = useState("");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [placeBusy, setPlaceBusy] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [removeCurrentPhoto, setRemoveCurrentPhoto] = useState(false);
  const photoPreview = useMemo(() => photo ? URL.createObjectURL(photo) : null, [photo]);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [{ data: { user }, error: authError }, planResult] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from("couple_plans").select("*").order("scheduled_for", { ascending: true }).order("created_at", { ascending: false }),
    ]);
    if (authError || !user) {
      setError(authError?.message ?? "Your session expired. Please sign in again.");
      setLoading(false);
      return;
    }
    if (planResult.error) {
      setError(planResult.error.message);
      setLoading(false);
      return;
    }

    const rows = planResult.data ?? [];
    const memberIds = [...new Set(rows.map((plan) => plan.user_id))];
    const [profileResult, signedMedia] = await Promise.all([
      memberIds.length
        ? supabase.from("profiles").select("id,display_name").in("id", memberIds)
        : Promise.resolve({ data: [], error: null }),
      signPrivateMedia(supabase, rows.flatMap((plan) => plan.image_path
        ? [{ id: plan.id, bucket_id: "plan-media", storage_path: plan.image_path }]
        : [])),
    ]);
    if (profileResult.error) {
      setError(profileResult.error.message);
      setLoading(false);
      return;
    }

    const profiles = (profileResult.data ?? []) as Pick<Profile, "id" | "display_name">[];
    setPlans(rows.map((plan) => ({
      ...plan,
      imageUrl: signedMedia.urls.get(plan.id) ?? null,
      creatorName: profiles.find((profile) => profile.id === plan.user_id)?.display_name ?? "Us",
    })));
    setError(signedMedia.errors.length ? `A plan photo could not be loaded: ${signedMedia.errors[0]}` : "");
    setLoading(false);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load, reloadKey]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("shared-couple-plans")
      .on("postgres_changes", { event: "*", schema: "public", table: "couple_plans" }, () => {
        setReloadKey((value) => value + 1);
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, []);

  const calendarDays = useMemo(() => eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }),
  }), [month]);
  const visiblePlans = view === "calendar"
    ? plans.filter((plan) => plan.scheduled_for && isSameDay(parseISO(plan.scheduled_for), selectedDate))
    : plans;
  const scheduledCount = plans.filter((plan) => !plan.is_completed && plan.scheduled_for).length;

  function resetComposer() {
    setTitle("");
    setDetails("");
    setCategory("task");
    setScheduledFor("");
    setLocation("");
    setCoordinates(null);
    setPhoto(null);
    setRemoveCurrentPhoto(false);
    setEditingPlan(null);
    setError("");
  }

  function editPlan(plan: PlanView) {
    setEditingPlan(plan);
    setTitle(plan.title);
    setDetails(plan.details);
    setCategory(plan.category);
    setScheduledFor(plan.scheduled_for ? format(parseISO(plan.scheduled_for), "yyyy-MM-dd'T'HH:mm") : "");
    setLocation(plan.location_name ?? "");
    setCoordinates(plan.latitude !== null && plan.longitude !== null
      ? { latitude: plan.latitude, longitude: plan.longitude }
      : null);
    setPhoto(null);
    setRemoveCurrentPhoto(false);
    setError("");
    setComposerOpen(true);
  }

  function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!selected) return;
    if (!selected.type.startsWith("image/")) {
      setError("Choose an image for this plan.");
      return;
    }
    if (selected.size > 25 * 1024 * 1024) {
      setError("Choose an image smaller than 25 MB.");
      return;
    }
    setError("");
    setRemoveCurrentPhoto(false);
    setPhoto(selected);
  }

  async function findPlace() {
    if (!location.trim()) return;
    setPlaceBusy(true);
    setError("");
    try {
      const place = await geocodePlace(location);
      if (!place) {
        setCoordinates(null);
        setError("Couldn’t locate that place. Try a nearby city or landmark.");
      } else {
        setLocation(place.name);
        setCoordinates({ latitude: place.latitude, longitude: place.longitude });
      }
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setPlaceBusy(false);
    }
  }

  async function createPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError("");
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setError(authError?.message ?? "Your session expired. Please sign in again.");
      setSaving(false);
      return;
    }

    let uploadedPath: string | null = null;
    let imagePath = removeCurrentPhoto ? null : editingPlan?.image_path ?? null;
    let cleanupNotice = "";
    try {
      if (photo) {
        const compressed = await imageCompression(photo, {
          maxSizeMB: 1.2,
          maxWidthOrHeight: 1800,
          useWebWorker: true,
          fileType: "image/jpeg",
        });
        const newImagePath = `${user.id}/${crypto.randomUUID()}.jpg`;
        const { error: uploadError } = await supabase.storage.from("plan-media").upload(newImagePath, compressed, {
          contentType: compressed.type,
          upsert: false,
        });
        if (uploadError) throw uploadError;
        uploadedPath = newImagePath;
        imagePath = newImagePath;
      }

      const planData = {
        title: title.trim(),
        details: details.trim(),
        category,
        scheduled_for: scheduledFor ? new Date(scheduledFor).toISOString() : null,
        location_name: location.trim() || null,
        latitude: coordinates?.latitude ?? null,
        longitude: coordinates?.longitude ?? null,
        image_path: imagePath,
      };
      if (editingPlan) {
        const { error: updateError } = await supabase.from("couple_plans").update(planData).eq("id", editingPlan.id);
        if (updateError) throw updateError;
        if (editingPlan.image_path && editingPlan.image_path !== imagePath) {
          const { error: removeError } = await supabase.storage.from("plan-media").remove([editingPlan.image_path]);
          if (removeError) cleanupNotice = `Plan updated, but its previous photo could not be removed: ${removeError.message}`;
        }
      } else {
        const { error: insertError } = await supabase.from("couple_plans").insert({ ...planData, user_id: user.id });
        if (insertError) throw insertError;
      }

      resetComposer();
      setComposerOpen(false);
      await load();
      if (cleanupNotice) setError(cleanupNotice);
    } catch (reason) {
      let cleanupMessage = "";
      if (uploadedPath) {
        const { error: cleanupError } = await supabase.storage.from("plan-media").remove([uploadedPath]);
        if (cleanupError) cleanupMessage = ` Photo cleanup failed: ${cleanupError.message}`;
      }
      setError(`${readableError(reason)}${cleanupMessage}`);
    } finally {
      setSaving(false);
    }
  }

  async function toggleComplete(plan: PlanView) {
    const next = !plan.is_completed;
    setPlans((current) => current.map((item) => item.id === plan.id ? { ...item, is_completed: next } : item));
    const { error: updateError } = await createClient().from("couple_plans")
      .update({ is_completed: next })
      .eq("id", plan.id);
    if (updateError) {
      setError(updateError.message);
      await load();
    }
  }

  async function deletePlan(plan: PlanView) {
    if (!window.confirm(`Remove “${plan.title}” from your shared plans?`)) return;
    const supabase = createClient();
    const { error: deleteError } = await supabase.from("couple_plans").delete().eq("id", plan.id);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    if (plan.image_path) {
      const { error: storageError } = await supabase.storage.from("plan-media").remove([plan.image_path]);
      if (storageError) setError(`Plan removed, but its photo could not be deleted: ${storageError.message}`);
    }
    await load();
  }

  return (
    <div className="px-4 pb-8 pt-6 sm:px-6">
      <header className="mb-5">
        <p className="text-[10px] uppercase tracking-[0.3em] text-rose">A little future, together</p>
        <div className="mt-1 flex items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-light tracking-tight">Our plans</h1>
            <p className="mt-1 text-xs text-muted">Private, shared, and always in sync.</p>
          </div>
          <button
            type="button"
            onClick={() => { resetComposer(); setComposerOpen(true); }}
            className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-rose px-4 text-sm font-medium text-ink transition-transform active:scale-95"
          >
            <Plus size={17} /> Add plan
          </button>
        </div>
      </header>

      <section className="mb-5 flex items-center gap-3 rounded-3xl border border-rose/15 bg-gradient-to-br from-rose/10 to-panel px-4 py-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-rose/15 text-rose"><Heart size={20} className="fill-rose/20" /></div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Made for both of you</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">Dates, little tasks, dream trips, and surprises are shared with your partner.</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-medium text-rose">{scheduledCount}</p>
          <p className="whitespace-nowrap text-[9px] text-muted">scheduled</p>
        </div>
      </section>

      {error && <p role="alert" className="mb-4 rounded-2xl border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}

      <div className="mb-4 flex rounded-2xl border border-line bg-panel p-1">
        {(["list", "calendar"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setView(option)}
            className={`flex h-10 flex-1 items-center justify-center gap-2 rounded-xl text-xs capitalize transition-colors ${view === option ? "bg-rose text-ink" : "text-muted"}`}
          >
            {option === "list" ? <ListTodo size={15} /> : <CalendarDays size={15} />}{option}
          </button>
        ))}
      </div>

      {view === "calendar" && (
        <section className="mb-5 rounded-3xl border border-line bg-panel p-4">
          <div className="mb-4 flex items-center justify-between">
            <button type="button" onClick={() => setMonth((value) => addMonths(value, -1))} aria-label="Previous month" className="rounded-full p-2 text-muted hover:text-white"><ChevronLeft size={18} /></button>
            <h2 className="text-sm font-medium">{format(month, "MMMM yyyy")}</h2>
            <button type="button" onClick={() => setMonth((value) => addMonths(value, 1))} aria-label="Next month" className="rounded-full p-2 text-muted hover:text-white"><ChevronRight size={18} /></button>
          </div>
          <div className="mb-2 grid grid-cols-7 text-center text-[10px] text-muted">
            {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => <span key={`${day}-${index}`} className="py-2">{day}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-y-1">
            {calendarDays.map((day) => {
              const hasPlan = plans.some((plan) => plan.scheduled_for && isSameDay(parseISO(plan.scheduled_for), day));
              const selected = isSameDay(day, selectedDate);
              return (
                <button
                  type="button"
                  key={day.toISOString()}
                  onClick={() => { setSelectedDate(day); setMonth(startOfMonth(day)); }}
                  className={`relative mx-auto flex h-10 w-10 flex-col items-center justify-center rounded-full text-xs transition-colors ${
                    selected ? "bg-rose font-semibold text-ink" : isToday(day) ? "border border-rose/60 text-rose" : isSameMonth(day, month) ? "text-white" : "text-muted/40"
                  }`}
                >
                  {format(day, "d")}
                  {hasPlan && <span className={`absolute bottom-1 h-1 w-1 rounded-full ${selected ? "bg-ink" : "bg-rose"}`} />}
                </button>
              );
            })}
          </div>
          <p className="mt-3 border-t border-line pt-3 text-xs text-muted">{format(selectedDate, "EEEE, MMMM d")} · {visiblePlans.length} {visiblePlans.length === 1 ? "plan" : "plans"}</p>
        </section>
      )}

      <section className="space-y-3">
        {loading ? (
          <div className="space-y-3"><div className="h-28 animate-pulse rounded-3xl bg-panel" /><div className="h-28 animate-pulse rounded-3xl bg-panel" /></div>
        ) : visiblePlans.length ? visiblePlans.map((plan) => {
          const info = categoryInfo(plan.category);
          const Icon = info.icon;
          return (
            <article key={plan.id} className={`overflow-hidden rounded-3xl border bg-panel transition-opacity ${plan.is_completed ? "border-line/60 opacity-65" : "border-line"}`}>
              {plan.imageUrl && <img src={plan.imageUrl} alt="" className="max-h-56 w-full object-cover" loading="lazy" />}
              <div className="flex items-start gap-3 p-4">
                <button
                  type="button"
                  onClick={() => void toggleComplete(plan)}
                  aria-label={plan.is_completed ? "Mark as not done" : "Mark as done"}
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${plan.is_completed ? "border-rose bg-rose text-ink" : "border-line text-transparent hover:border-rose"}`}
                >
                  <Check size={14} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1 text-[10px] text-rose"><Icon size={12} />{info.label}</span>
                    <span className="text-[10px] text-muted">Added by {plan.creatorName}</span>
                  </div>
                  <h2 className={`text-sm font-medium ${plan.is_completed ? "line-through text-muted" : ""}`}>{plan.title}</h2>
                  {plan.details && <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted">{plan.details}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted">
                    {plan.scheduled_for && <span className="flex items-center gap-1"><Clock3 size={11} />{format(parseISO(plan.scheduled_for), "EEE, MMM d · h:mm a")}</span>}
                    {plan.location_name && <span className="flex items-center gap-1"><MapPin size={11} />{plan.location_name}</span>}
                  </div>
                </div>
                <button type="button" onClick={() => editPlan(plan)} aria-label={`Edit ${plan.title}`} className="rounded-full p-2 text-muted transition-colors hover:bg-rose/10 hover:text-rose"><Pencil size={15} /></button>
                <button type="button" onClick={() => void deletePlan(plan)} aria-label={`Delete ${plan.title}`} className="rounded-full p-2 text-muted transition-colors hover:bg-red-950/60 hover:text-red-200"><Trash2 size={15} /></button>
              </div>
            </article>
          );
        }) : (
          <div className="rounded-3xl border border-dashed border-line px-5 py-12 text-center">
            <CalendarDays className="mx-auto mb-3 text-rose" size={25} />
            <h2 className="text-base font-light">{view === "calendar" ? "A clear day" : "A blank page for your future"}</h2>
            <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-muted">
              {view === "calendar" ? "Nothing planned for this day yet." : "Add a date, trip, small task, bucket-list dream, or a surprise for each other."}
            </p>
            <button type="button" onClick={() => { resetComposer(); setComposerOpen(true); }} className="mt-5 inline-flex items-center gap-2 rounded-full border border-rose/30 px-4 py-2.5 text-xs text-rose"><Plus size={14} /> Make a plan</button>
          </div>
        )}
      </section>

      {composerOpen && (
        <div className="fixed inset-0 z-[800] flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setComposerOpen(false)}>
          <form onSubmit={createPlan} onClick={(event) => event.stopPropagation()} className="max-h-[92svh] w-full max-w-lg overflow-y-auto rounded-t-[2rem] border border-line bg-panel p-5 pb-[max(env(safe-area-inset-bottom),24px)] shadow-2xl sm:rounded-[2rem]">
            <div className="mb-5 flex items-start justify-between">
              <div><p className="text-[10px] uppercase tracking-[0.25em] text-rose">A note to future us</p><h2 className="mt-1 text-xl font-light">{editingPlan ? "Edit our plan" : "Add to our plans"}</h2></div>
              <button type="button" onClick={() => setComposerOpen(false)} aria-label="Close" className="rounded-full p-2 text-muted"><X size={18} /></button>
            </div>

            <p className="mb-2 text-xs text-muted">What kind of plan?</p>
            <div className="mb-4 grid grid-cols-3 gap-2">
              {categories.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    type="button"
                    key={item.value}
                    onClick={() => setCategory(item.value)}
                    className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-[11px] transition-colors ${category === item.value ? "border-rose bg-rose/10 text-rose" : "border-line text-muted"}`}
                  >
                    <Icon size={13} />{item.label}
                  </button>
                );
              })}
            </div>

            <label className="block text-xs text-muted">Title
              <input required value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder={category === "surprise" ? "A little surprise for you…" : "What should we do together?"} className="mt-2 h-11 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none focus:border-rose/70" />
            </label>
            <label className="mt-4 block text-xs text-muted">Details
              <textarea value={details} onChange={(event) => setDetails(event.target.value)} maxLength={2000} rows={3} placeholder="Add the little details…" className="mt-2 w-full resize-y rounded-xl border border-line bg-ink px-3 py-2.5 text-sm text-white outline-none focus:border-rose/70" />
            </label>
            <label className="mt-4 block text-xs text-muted">Date and time
              <input type="datetime-local" value={scheduledFor} onChange={(event) => setScheduledFor(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none focus:border-rose/70" />
            </label>
            <label className="mt-4 block text-xs text-muted">Place (optional)
              <div className="mt-2 flex gap-2">
                <input value={location} onChange={(event) => { setLocation(event.target.value); setCoordinates(null); }} maxLength={200} placeholder="A city, restaurant, or somewhere to go" className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-ink px-3 text-sm text-white outline-none focus:border-rose/70" />
                <button type="button" disabled={placeBusy || !location.trim()} onClick={() => void findPlace()} className="flex min-w-[72px] items-center justify-center gap-1 rounded-xl border border-line px-3 text-xs text-rose disabled:opacity-50">
                  <MapPin size={13} />{placeBusy ? "…" : coordinates ? "Pinned" : "Map"}
                </button>
              </div>
            </label>
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-dashed border-line p-3 text-xs text-muted">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                {photoPreview
                  ? <img src={photoPreview} alt="Plan photo preview" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                  : editingPlan?.imageUrl && !removeCurrentPhoto
                    ? <img src={editingPlan.imageUrl} alt="Current plan photo" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                  : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-ink text-rose"><ImagePlus size={20} /></span>}
                <span className="truncate">{photo ? photo.name : editingPlan?.image_path && !removeCurrentPhoto ? "Replace private photo" : "Add a private photo (optional)"}</span>
                <input type="file" accept="image/*" onChange={choosePhoto} className="sr-only" />
              </label>
              {(photo || editingPlan?.image_path) && (
                <button
                  type="button"
                  onClick={() => {
                    if (photo) setPhoto(null);
                    else setRemoveCurrentPhoto((value) => !value);
                  }}
                  aria-label={photo || !removeCurrentPhoto ? "Remove plan photo" : "Restore plan photo"}
                  className="rounded-full p-2 text-muted"
                >
                  {removeCurrentPhoto ? <Check size={15} /> : <X size={15} />}
                </button>
              )}
            </div>
            {category === "surprise" && <p className="mt-3 rounded-xl bg-rose/10 px-3 py-2 text-[11px] leading-relaxed text-rose">This surprise is shared with your partner as soon as you save it.</p>}
            {error && <p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
            <button disabled={saving || !title.trim()} className="mt-5 h-12 w-full rounded-2xl bg-rose text-sm font-medium text-ink transition-transform active:scale-[0.99] disabled:opacity-50">
              {saving ? "Saving for both of you…" : editingPlan ? "Save changes" : "Save our plan"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
