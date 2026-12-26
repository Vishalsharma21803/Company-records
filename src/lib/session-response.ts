import { NextResponse } from "next/server";
import { createSession, SESSION_COOKIE } from "./auth";

export async function signedIn(subject: string) {
  const { token, maxAge } = await createSession(subject);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !process.env.INSECURE_COOKIE, path: "/", maxAge });
  return res;
}
