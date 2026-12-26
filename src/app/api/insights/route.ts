import { NextResponse } from "next/server";
import { getInsights } from "@/lib/insights";
import { withUser } from "@/lib/with-user";

export const dynamic = "force-dynamic";

async function get() {
  return NextResponse.json(await getInsights());
}

export const GET = withUser(get);
