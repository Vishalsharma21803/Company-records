import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";
import { databaseEnvironment } from "@/lib/database-env";

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const { previewBlocked } = databaseEnvironment(process.env);
  if (previewBlocked) {
    return new NextResponse("Company Records preview needs an isolated test database.", { status: 503 });
  }
  if (["/login", "/api/login", "/signup", "/api/signup"].includes(pathname)) return NextResponse.next();
  // The Chrome extension and the AI plugin carry their own tokens; the routes check them (see lib/with-user).
  if (pathname.startsWith("/api/autofill/") || pathname === "/api/mcp") return NextResponse.next();
  const user = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (user) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
