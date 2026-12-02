import { NextRequest, NextResponse } from "next/server";
import { lireReponses } from "@/lib/boite";

export const runtime = "nodejs";
export const maxDuration = 60;

// Appelé par Vercel Cron chaque matin (voir vercel.json) : Rebond lit sa boîte et range les réponses.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ erreur: "non autorisé" }, { status: 401 });
  }
  const res = await lireReponses().catch((e) => ({ erreur: String(e) }));
  return NextResponse.json(res);
}
