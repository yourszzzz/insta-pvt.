"use client";

import { FormEvent, useState } from "react";
import { use } from "react";
import { Heart, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { readableError } from "@/lib/utils";

export default function LoginForm({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string; next?: string; access?: string }>;
}) {
  const params = use(searchParams);
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) throw signInError;
      router.replace(params.next?.startsWith("/") && !params.next.startsWith("//") ? params.next : "/feed");
      router.refresh();
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-[100svh] items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-10 text-center">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-[22px] border border-rose/20 bg-rose/10 text-rose shadow-glow">
            <Heart size={30} strokeWidth={1.5} />
          </div>
          <p className="mb-2 text-[10px] uppercase tracking-[0.32em] text-rose">Just the two of us</p>
          <h1 className="text-3xl font-light tracking-tight">Bhavuu <span className="text-rose">&</span> Hribhu</h1>
          <p className="mt-3 text-sm text-muted">A private home for all our favorite things.</p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-3xl border border-line bg-panel p-6">
          <label className="block text-xs text-muted">
            Email
            <input
              autoComplete="username"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-2 h-12 w-full rounded-xl border border-line bg-ink px-4 text-sm text-white outline-none transition focus:border-rose/70"
              placeholder="you@example.com"
            />
          </label>
          <label className="block text-xs text-muted">
            Password
            <input
              autoComplete="current-password"
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-2 h-12 w-full rounded-xl border border-line bg-ink px-4 text-sm text-white outline-none transition focus:border-rose/70"
              placeholder="Your password"
            />
          </label>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          {params.access === "denied" && (
            <p role="alert" className="text-xs leading-relaxed text-amber-200">
              This account is not one of the two members invited to this space.
            </p>
          )}
          {params.setup === "1" && (
            <p role="status" className="text-xs leading-relaxed text-amber-200">
              Add your Supabase URL and anon key to the deployment environment to enable sign-in.
            </p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-rose font-medium text-ink transition hover:bg-[#e6b3ae] disabled:opacity-60"
          >
            <LockKeyhole size={16} />
            {loading ? "Signing in…" : "Sign in privately"}
          </button>
          <p className="pt-1 text-center text-[11px] leading-relaxed text-muted">
            This space is invite-only. There is no public account creation.
          </p>
        </form>
      </div>
    </main>
  );
}
