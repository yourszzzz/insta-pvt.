"use client";

/* eslint-disable @next/next/no-img-element -- Supabase media uses signed URLs. */
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { ArrowLeft, Camera, Gift, Heart, Send, X } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import type { Message, Profile } from "@/types/database";

type MessageItem = Message & { mediaUrl: string | null; replyBody: string | null };
const coupons = ["1 Free Coffee / Food Run", "1 Long Drive", "1 Movie Choice"];

export default function ChatRoom() {
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [me, setMe] = useState("");
  const [partner, setPartner] = useState<Profile | null>(null);
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [heartBlast, setHeartBlast] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingChannel = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setError(authError?.message ?? "Please sign in to open your private chat.");
      return;
    }
    setMe(user.id);
    const [memberResult, messageResult, profileResult] = await Promise.all([
      supabase.from("couple_members").select("id").neq("id", user.id).maybeSingle(),
      supabase.from("messages").select("*").order("created_at", { ascending: true }).limit(300),
      supabase.from("profiles").select("*"),
    ]);
    const queryError = memberResult.error ?? messageResult.error ?? profileResult.error;
    if (queryError) {
      setError(queryError.message);
      return;
    }
    const otherId = memberResult.data?.id;
    setPartner(profileResult.data?.find((profile) => profile.id === otherId) ?? null);
    const rows = (messageResult.data ?? []) as Message[];
    const urls = await Promise.all(rows.map((message) =>
      message.media_path
        ? supabase.storage.from("chat-media").createSignedUrl(message.media_path, 3600)
        : Promise.resolve({ data: { signedUrl: null }, error: null }),
    ));
    setMessages(rows.map((message, index) => ({
      ...message,
      mediaUrl: urls[index]?.data?.signedUrl ?? null,
      replyBody: rows.find((reply) => reply.id === message.reply_to)?.body ?? null,
    })));
    const unreadIds = rows
      .filter((message) => message.recipient_id === user.id && !message.read_at)
      .map((message) => message.id);
    let readErrorMessage = "";
    if (unreadIds.length) {
      const { error: readError } = await supabase
        .from("messages")
        .update({ read_at: new Date().toISOString() })
        .in("id", unreadIds);
      if (readError) readErrorMessage = readError.message;
    }
    setError(readErrorMessage);
    window.setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("couple-chat")
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => void load())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "heartbeat_events" }, (payload) => {
        if ((payload.new as { recipient_id?: string }).recipient_id === me) {
          setHeartBlast(true);
          window.setTimeout(() => setHeartBlast(false), 3500);
        }
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load, me]);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("couple-chat-typing", { config: { private: true } });
    typingChannel.current = channel;
    channel
      .on("broadcast", { event: "typing" }, (payload) => {
        if (payload.payload?.user_id !== me) {
          setTyping(Boolean(payload.payload?.typing));
          if (payload.payload?.typing) window.setTimeout(() => setTyping(false), 2200);
        }
      })
      .subscribe();
    return () => { typingChannel.current = null; void supabase.removeChannel(channel); };
  }, [me]);

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || !partner || busy) return;
    setBusy(true);
    const { error: sendError } = await createClient().from("messages").insert({
      sender_id: me,
      recipient_id: partner.id,
      body: text.trim(),
      message_type: "text",
      reply_to: replyTo?.id ?? null,
    });
    if (sendError) setError(sendError.message);
    else {
      setText("");
      setReplyTo(null);
      await load();
    }
    setBusy(false);
  }

  async function sendMedia(file?: File) {
    if (!file || !partner || !file.type.startsWith("image/") && !file.type.startsWith("video/")) return;
    setBusy(true);
    setError("");
    const supabase = createClient();
    const path = `${me}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "")}`;
    const { error: uploadError } = await supabase.storage.from("chat-media").upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (uploadError) {
      setError(uploadError.message);
      setBusy(false);
      return;
    }
    const { error: messageError } = await supabase.from("messages").insert({
      sender_id: me,
      recipient_id: partner.id,
      body: "",
      message_type: "media",
      media_path: path,
      media_content_type: file.type,
      reply_to: replyTo?.id ?? null,
    });
    if (messageError) {
      const { error: cleanupError } = await supabase.storage.from("chat-media").remove([path]);
      setError(`${messageError.message}${cleanupError ? ` Media cleanup failed: ${cleanupError.message}` : ""}`);
    } else {
      setReplyTo(null);
      await load();
    }
    setBusy(false);
  }

  async function sendCoupon(title: string) {
    if (!partner) return;
    setBusy(true);
    const { error: sendError } = await createClient().from("messages").insert({
      sender_id: me,
      recipient_id: partner.id,
      message_type: "coupon",
      body: "",
      coupon_title: title,
      coupon_status: "available",
      reply_to: replyTo?.id ?? null,
    });
    if (sendError) setError(sendError.message);
    else await load();
    setBusy(false);
  }

  async function redeem(message: MessageItem) {
    const { error: redeemError } = await createClient().from("messages")
      .update({ coupon_status: "redeemed" })
      .eq("id", message.id);
    if (redeemError) setError(redeemError.message);
    else await load();
  }

  async function sendHeartbeat() {
    if (!partner) return;
    const { error: heartbeatError } = await createClient().from("heartbeat_events").insert({
      sender_id: me,
      recipient_id: partner.id,
    });
    if (heartbeatError) setError(heartbeatError.message);
    else {
      setHeartBlast(true);
      window.setTimeout(() => setHeartBlast(false), 2500);
    }
  }

  function broadcastTyping(value: boolean) {
    if (typingChannel.current) {
      void typingChannel.current.send({
        type: "broadcast",
        event: "typing",
        payload: { user_id: me, typing: value },
      });
    }
  }

  return (
    <div className="flex h-[calc(100svh-148px)] min-h-[520px] flex-col">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Link href="/feed" aria-label="Back to feed" className="rounded-full p-2 text-muted"><ArrowLeft size={18} /></Link>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose/15 text-sm text-rose">
          {(partner?.display_name ?? "B&H").slice(0, 1).toUpperCase()}
        </div>
        <div className="flex-1"><h1 className="text-sm font-medium">{partner?.display_name ?? "Bhavuu & Hribhu"}</h1><p className="text-[10px] text-muted">{typing ? "typing a little note…" : "our private chat"}</p></div>
        <button onClick={() => void sendHeartbeat()} aria-label="Send thinking of you heart" className="rounded-full border border-rose/25 p-2 text-rose"><Heart size={18} className="fill-rose/30" /></button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.map((message) => {
          const own = message.sender_id === me;
          return (
            <div key={message.id} className={`flex ${own ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[82%] rounded-2xl p-3 ${own ? "rounded-br-md bg-rose text-ink" : "rounded-bl-md border border-line bg-panel"}`}>
                {message.replyBody && <p className={`mb-2 border-l-2 pl-2 text-[10px] opacity-70`}>{message.replyBody}</p>}
                {message.message_type === "heartbeat" ? <p className="text-2xl">💗</p> : null}
                {message.message_type === "media" && message.mediaUrl && (
                  message.media_content_type?.startsWith("video/")
                    ? <video src={message.mediaUrl} controls playsInline className="max-h-80 max-w-full rounded-xl" />
                    : <img src={message.mediaUrl} alt="Shared in chat" className="max-h-80 max-w-full rounded-xl object-cover" />
                )}
                {message.message_type === "coupon" && (
                  <div className={`min-w-52 rounded-xl border p-3 ${own ? "border-ink/20 bg-white/20" : "border-rose/30 bg-rose/10"}`}>
                    <Gift size={18} className="mb-2" />
                    <p className="text-sm font-medium">{message.coupon_title}</p>
                    <button disabled={message.coupon_status === "redeemed" || own} onClick={() => void redeem(message)} className="mt-3 rounded-full bg-ink px-3 py-1.5 text-[10px] text-white disabled:opacity-60">
                      {message.coupon_status === "redeemed" ? "Redeemed ✓" : "Redeem now"}
                    </button>
                  </div>
                )}
                {message.body && <p className="whitespace-pre-wrap text-sm">{message.body}</p>}
                <div className={`mt-1 flex items-center justify-end gap-1 text-[9px] ${own ? "text-ink/70" : "text-muted"}`}>
                  {format(new Date(message.created_at), "p")}
                  {own && message.read_at && <span>· Seen</span>}
                </div>
                <button onClick={() => setReplyTo(message)} className="mt-1 text-[9px] opacity-60">Reply</button>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {replyTo && <div className="mx-3 flex items-center gap-2 rounded-t-xl border border-line bg-panel px-3 py-2 text-xs"><span className="flex-1 truncate text-muted">Replying to: {replyTo.body || replyTo.message_type}</span><button aria-label="Cancel reply" onClick={() => setReplyTo(null)}><X size={14} /></button></div>}
      <div className="border-t border-line bg-ink px-3 py-3">
        <div className="mb-2 flex gap-2 overflow-x-auto">
          <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-line px-3 py-1.5 text-[10px] text-muted"><Camera size={13} /> Photo / video<input type="file" accept="image/*,video/*" className="sr-only" onChange={(event) => { void sendMedia(event.target.files?.[0]); event.target.value = ""; }} /></label>
          {coupons.map((coupon) => <button key={coupon} disabled={busy} onClick={() => void sendCoupon(coupon)} className="flex shrink-0 items-center gap-1 rounded-full border border-rose/20 px-3 py-1.5 text-[10px] text-rose"><Gift size={12} />{coupon}</button>)}
        </div>
        <form onSubmit={sendMessage} className="flex items-center gap-2">
          <input value={text} onChange={(event) => { setText(event.target.value); broadcastTyping(true); }} onBlur={() => broadcastTyping(false)} maxLength={4000} placeholder="Write something sweet…" className="h-11 min-w-0 flex-1 rounded-full border border-line bg-panel px-4 text-sm outline-none focus:border-rose/50" />
          <button type="submit" disabled={busy || !text.trim()} aria-label="Send message" className="flex h-10 w-10 items-center justify-center rounded-full bg-rose text-ink disabled:opacity-40"><Send size={17} /></button>
        </form>
        {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      </div>

      {heartBlast && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-[#190e16]/95" onClick={() => setHeartBlast(false)}>
          <div className="absolute inset-0 flex flex-wrap items-center justify-center gap-5 text-5xl">
            {Array.from({ length: 28 }, (_, index) => <span key={index} className="animate-bounce" style={{ animationDelay: `${(index % 8) * 90}ms` }}>💗</span>)}
          </div>
          <p className="relative rounded-full border border-white/20 bg-black/40 px-6 py-3 text-center text-lg text-white">Thinking of you 💕</p>
          <button aria-label="Close hearts" className="absolute right-5 top-8 rounded-full bg-white/15 p-3" onClick={() => setHeartBlast(false)}><X /></button>
        </div>
      )}
    </div>
  );
}
