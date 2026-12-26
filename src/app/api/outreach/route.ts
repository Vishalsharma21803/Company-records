import { NextResponse } from "next/server";
import { getQueue } from "@/lib/outreach";
import { withUser } from "@/lib/with-user";
export const dynamic = "force-dynamic";
async function get() { return NextResponse.json(await getQueue()); }

export const GET = withUser(get);
