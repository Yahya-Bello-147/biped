import { NextRequest, NextResponse } from "next/server";

// Protège tout l'outil : sans identifiant, personne ne voit les fiches clients.
// /api/agent et /api/reponses sont exclus : ils ont leur propre protection (CRON_SECRET) pour les passages automatiques.
export function middleware(req: NextRequest) {
  const user = process.env.ACCES_UTILISATEUR;
  const pass = process.env.ACCES_MOT_DE_PASSE;
  if (!user || !pass) {
    return new NextResponse("Accès non configuré (ACCES_UTILISATEUR / ACCES_MOT_DE_PASSE).", { status: 503 });
  }
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Basic ")) {
    const [u, p] = atob(auth.slice(6)).split(":");
    if (u === user && p === pass) return NextResponse.next();
  }
  return new NextResponse("Authentification requise", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Agent Biped"' },
  });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api/agent|api/reponses).*)"] };
