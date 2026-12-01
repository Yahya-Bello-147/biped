import { NextRequest, NextResponse } from "next/server";
import { lancerAgent } from "@/lib/agent";
import { envoyerRecap } from "@/lib/mail";

// Appelé par Vercel Cron chaque lundi (voir vercel.json). Protégé par CRON_SECRET.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ erreur: "non autorisé" }, { status: 401 });
  }
  const res = await lancerAgent("cron");
  // Après le passage de l'agent : mail récap au commercial (jamais aux clients)
  const mail = await envoyerRecap().catch((e) => ({ ok: false, message: String(e) }));
  return NextResponse.json({ ...res, mail });
}
