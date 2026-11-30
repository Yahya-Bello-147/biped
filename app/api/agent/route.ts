import { NextRequest, NextResponse } from "next/server";
import { lancerAgent } from "@/lib/agent";

// Appelé par Vercel Cron chaque lundi (voir vercel.json). Protégé par CRON_SECRET.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ erreur: "non autorisé" }, { status: 401 });
  }
  const res = await lancerAgent("cron");
  return NextResponse.json(res);
}
