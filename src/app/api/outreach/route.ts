import { NextResponse } from "next/server";
import { getQueue } from "@/lib/outreach";
export const dynamic = "force-dynamic";
export async function GET() { return NextResponse.json(await getQueue()); }
