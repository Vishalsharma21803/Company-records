import { NextResponse } from "next/server";
import { getProfile } from "@/lib/settings";
import { withExtension } from "@/lib/with-user";
export const dynamic = "force-dynamic";
async function get() {
  const { resume_facts: _facts, ...profile } = await getProfile(); // eslint-disable-line @typescript-eslint/no-unused-vars
  return NextResponse.json({ profile });
}

export const GET = withExtension(get);
