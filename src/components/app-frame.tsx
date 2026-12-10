"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, CalendarDays, Heart, House, Map, MessageCircle, Plus, UserRound } from "lucide-react";
import InstallHelper from "@/components/install-helper";
import ServiceWorker from "@/components/service-worker";
import { createClient } from "@/lib/supabase/client";
import { useCallback, useEffect, useState } from "react";

const links = [
  { href: "/feed", label: "Home", icon: House },
  { href: "/map", label: "Map", icon: Map },
  { href: "/plans", label: "Plans", icon: CalendarDays },
  { href: "/create", label: "Create", icon: Plus },
  { href: "/profile", label: "You", icon: UserRound },
];

export default function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [coupleNames, setCoupleNames] = useState("Bhavuu & Hribhu");
  const [unreadActivity, setUnreadActivity] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [toast, setToast] = useState<{ id: string; message: string; route: string } | null>(null);

  const loadNames = useCallback(async () => {
    const supabase = createClient();
    const { data: members, error: memberError } = await supabase
      .from("couple_members").select("id,slot").order("slot");
    if (memberError || !members?.length) return;
    const { data: profiles } = await supabase.from("profiles").select("id,display_name").in("id", members.map((member) => member.id));
    if (!profiles) return;
    const names = members.map((member) => profiles.find((profile) => profile.id === member.id)?.display_name).filter(Boolean);
    if (names.length === 2) setCoupleNames(`${names[0]} & ${names[1]}`);
  }, []);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let initialized = false;
    let toastTimer: number | undefined;
    async function loadHeaderData() {
      await loadNames();
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error || !user || !active) return;
      const [notifications, messages] = await Promise.all([
        supabase.from("notifications").select("id", { count: "exact", head: true }).eq("recipient_id", user.id).is("read_at", null),
        supabase.from("messages").select("id", { count: "exact", head: true }).eq("recipient_id", user.id).is("read_at", null),
      ]);
      if (!active) return;
      if (notifications.error) console.error("Could not load unread activity count", notifications.error);
      else setUnreadActivity(notifications.count ?? 0);
      if (messages.error) console.error("Could not load unread message count", messages.error);
      else setUnreadMessages(messages.count ?? 0);
      initialized = true;
    }
    void loadHeaderData();
    const channel = supabase.channel("couple-header")
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => void loadNames())
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications" }, (payload) => {
        const notification = payload.new as { id: string; recipient_id: string; type: string; message: string; route: string; occurrence_count: number; read_at: string | null };
        void loadHeaderData();
        if (!initialized || !notification.recipient_id || notification.read_at || payload.eventType === "DELETE") return;
        if (toastTimer) window.clearTimeout(toastTimer);
        const message = notification.type === "like" && notification.occurrence_count > 1
          ? `sent +${notification.occurrence_count} hearts to your memory`
          : notification.message;
        setToast({ id: notification.id, message, route: notification.route });
        toastTimer = window.setTimeout(() => setToast(null), 3000);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => void loadHeaderData())
      .subscribe();
    return () => {
      active = false;
      if (toastTimer) window.clearTimeout(toastTimer);
      void supabase.removeChannel(channel);
    };
  }, [loadNames]);

  return (
    <div className="app-shell">
      <ServiceWorker />
      <div className="app-scroll pb-[calc(74px+env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-black/80 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-[52px] items-center justify-between">
          <Link href="/feed" className="flex min-w-0 items-center gap-2 font-serif text-[19px] italic tracking-tight text-white">
            <Heart size={17} className="shrink-0 fill-rose text-rose" />
            <span className="truncate">{coupleNames}</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/notifications" aria-label="Activity notifications" className={`relative p-1 transition-transform active:scale-90 ${pathname === "/notifications" ? "text-rose" : "text-white"}`}>
              <Bell size={22} />
              {unreadActivity > 0 && <span className="absolute -right-1 -top-1 min-w-[16px] rounded-full border border-black bg-red-500 px-1 text-center text-[9px] font-semibold leading-[14px] text-white">{unreadActivity > 99 ? "99+" : unreadActivity}</span>}
            </Link>
            <Link href="/chat" aria-label="Open private chat" className="relative p-1 text-white transition-transform active:scale-90">
              <MessageCircle size={22} />
              {unreadMessages > 0 && <span className="absolute -right-1 -top-1 min-w-[16px] rounded-full border border-black bg-red-500 px-1 text-center text-[9px] font-semibold leading-[14px] text-white">{unreadMessages > 99 ? "99+" : unreadMessages}</span>}
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full">
        <div key={pathname} className="app-enter">{children}</div>
      </main>
      <nav aria-label="Main navigation" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-black/85 px-1 pt-2 backdrop-blur-2xl min-[500px]:bottom-[18px] min-[500px]:left-1/2 min-[500px]:w-[430px] min-[500px]:-translate-x-1/2 min-[500px]:rounded-b-[30px]">
        <div className="mx-auto flex max-w-lg items-center justify-around">
          {links.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            const create = href === "/create";
            return (
              <Link
                key={href}
                href={href}
                aria-label={label}
                aria-current={active ? "page" : undefined}
                className={`flex min-w-[54px] flex-col items-center gap-1 px-2 py-1 text-[9px] transition-all duration-200 ${
                  active ? "text-rose" : "text-muted hover:text-white"
                }`}
              >
                <span className={`${create ? "flex h-9 w-9 items-center justify-center rounded-xl bg-rose text-ink" : ""} ${active ? "scale-110" : ""}`}>
                  <Icon size={create ? 21 : 20} strokeWidth={active ? 2.2 : 1.7} />
                </span>
                {label}
              </Link>
            );
          })}
        </div>
      </nav>
      <div className="fixed left-1/2 top-[calc(env(safe-area-inset-top)+60px)] z-[100] w-[min(400px,calc(100%-24px))] -translate-x-1/2" aria-live="polite">
        {toast && (
          <Link key={toast.id} href={toast.route} onClick={() => setToast(null)} className="block rounded-2xl border border-white/10 bg-[#18181b]/95 px-4 py-3 text-sm shadow-2xl backdrop-blur-xl">
            <span className="mr-2 text-rose">♥</span>{toast.message}
          </Link>
        )}
      </div>
      <InstallHelper />
      </div>
    </div>
  );
}
