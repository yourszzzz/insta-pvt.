import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    if (request.nextUrl.pathname === "/login") return response;
    return NextResponse.redirect(new URL("/login?setup=1", request.url));
  }

  const supabase = createServerClient<Database, "public">(supabaseUrl, supabaseKey, {
    cookies: {
      encode: "tokens-only",
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isLogin = request.nextUrl.pathname === "/login";
  const isOffline = request.nextUrl.pathname === "/offline.html";
  const { data: membership } = user
    ? await supabase.from("couple_members").select("id").eq("id", user.id).maybeSingle()
    : { data: null };
  const isMember = Boolean(membership);

  if ((!user || !isMember) && !isLogin && !isOffline) {
    const url = new URL("/login", request.url);
    url.searchParams.set(user ? "access" : "next", user ? "denied" : request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  if (user && isMember && isLogin) return NextResponse.redirect(new URL("/feed", request.url));

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.json|offline.html|sw.js|icons/).*)"],
};
