import "server-only";
import { client, type Fiche } from "./donnees";
import { fichesEtDecisions, type Decision } from "./signaux";

// Alerte anniversaire : 6 à 8 semaines avant la date anniversaire du dernier challenge,
// le client prépare son budget. On le signale au commercial.
export const FENETRE_MAX = 56; // 8 semaines : à contacter maintenant
export const IDEAL_MIN = 42; // 6 semaines : en dessous, c'est urgent
export const BIENTOT_MAX = 84; // 12 semaines : à surveiller
const RECUL_MAX = 730; // au-delà de 2 ans sans achat, c'est de la reconquête, pas un anniversaire

export type Anniversaire = {
  fiche: Fiche;
  anniversaire: string; // AAAA-MM-JJ
  jours: number; // jours avant l'anniversaire
  prochaineAction: string | null;
  effectif: number | null;
  secteur: string | null;
  groupe: "maintenant" | "bientot" | "couvert" | "attente";
  decision: Decision;
  actionTropTard: boolean;
  relance: { id: number; statut: string } | null;
};

const jour = (d: Date) => d.toISOString().slice(0, 10);
const ecart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function prochainAnniversaire(dernierAchat: string, aujourdhui: string) {
  const [a, m, j] = dernierAchat.split("-").map(Number);
  let annee = Number(aujourdhui.slice(0, 4));
  let d = new Date(Date.UTC(annee, m - 1, j));
  while (jour(d) < aujourdhui || annee <= a) { annee++; d = new Date(Date.UTC(annee, m - 1, j)); }
  return jour(d);
}

export async function anniversaires(aujourdhui = jour(new Date())): Promise<Anniversaire[]> {
  const sb = client();
  const [fiches, { data: clients }, { data: relances }] = await Promise.all([
    fichesEtDecisions(aujourdhui),
    sb.from("clients").select("code, prochaine_action, effectif, secteur_groupe"),
    sb.from("relances").select("id, code, statut, cree_le").order("cree_le", { ascending: false }),
  ]);
  const infos = new Map((clients ?? []).map((c) => [c.code as string, c]));
  const derniereRelance = new Map<string, { id: number; statut: string }>();
  for (const r of relances ?? []) if (!derniereRelance.has(r.code)) derniereRelance.set(r.code, { id: r.id, statut: r.statut });

  const liste: Anniversaire[] = [];
  for (const { fiche: f, decision } of fiches) {
    if (!f.dernier_achat || f.jours_depuis_achat > RECUL_MAX) continue;
    const anniversaire = prochainAnniversaire(f.dernier_achat, aujourdhui);
    const jours = ecart(aujourdhui, anniversaire);
    if (jours > BIENTOT_MAX) continue;
    const c = infos.get(f.code);
    const prochaineAction = (c?.prochaine_action as string | null) ?? null;
    const actionAvant = Boolean(prochaineAction && prochaineAction >= aujourdhui && prochaineAction <= anniversaire);
    const actionTropTard = Boolean(prochaineAction && prochaineAction > anniversaire);
    liste.push({
      fiche: f, anniversaire, jours, prochaineAction,
      effectif: (c?.effectif as number | null) ?? null,
      secteur: (c?.secteur_groupe as string | null) ?? null,
      groupe: jours > FENETRE_MAX ? "bientot" : actionAvant ? "couvert" : decision.etat !== "relancer" ? "attente" : "maintenant",
      decision,
      actionTropTard,
      relance: derniereRelance.get(f.code) ?? null,
    });
  }
  return liste.sort((a, b) => a.jours - b.jours || b.fiche.score - a.fiche.score);
}
