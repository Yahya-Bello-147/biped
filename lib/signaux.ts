import "server-only";
import { client, fichesClients, type Fiche } from "./donnees";

// Signaux tirés des comptes rendus (bilans de challenge, RDV) et de HubSpot.
// L'agent ne relance plus seulement sur une date : il regarde d'abord ce que le client a dit et quand on lui a parlé.
// En ligne il n'y a que des étiquettes (préparées sur le poste de Biped par preparation/extraire_signaux.py).

export type Signal = {
  code: string;
  date: string;
  source: "bilan" | "rdv";
  intention: "oui" | "non" | null;
  freins: string[];
  rappel_le: string | null;
  nouvel_interlocuteur: boolean;
  satisfaction: string | null;
};

export type Etat = "relancer" | "pause" | "rappel";

// Résultat d'une relance validée, noté par le commercial en 1 ou 2 clics.
export type Suivi = {
  code: string;
  valide_le: string; // date de validation de la relance (AAAA-MM-JJ)
  resultat: "rachat" | "interesse" | "refus" | "sans_reponse" | null;
  resultat_le: string | null;
  resultat_rappel: string | null;
  resultat_raison: string | null;
};

export type Decision = {
  etat: Etat;
  jusquau: string | null; // date à laquelle l'agent reprend la main (pause) ou relance (rappel)
  dernierEchange: { date: string; source: "bilan" | "rdv" | "hubspot" | "relance" } | null;
  joursDepuisEchange: number | null;
  intention: "oui" | "non" | null;
  freins: string[];
  rappel: string | null;
  rappelDu: boolean; // la date promise est arrivée : relancer maintenant
  nouvelInterlocuteur: boolean;
  satisfaction: string | null;
  deuxiemeRelance: boolean; // pas de réponse à la 1re relance : relance courte
  explication: string; // une phrase simple pour le commercial
};

export const PAUSE_JOURS = 45; // un échange il y a 45 jours ou moins : on ne relance pas ; sans nouvelle, l'agent reprend le 46e jour
const AVANCE_RAPPEL = 7; // le rappel promis remonte une semaine avant la date
const RETARD_RAPPEL = 45; // et reste « à relancer » jusqu'à 45 jours après
export const APRES_RACHAT_OU_REFUS = 180; // a racheté ou a refusé : pas de relance pendant 6 mois
export const SANS_REPONSE_JOURS = 21; // pas de réponse : 2e relance 3 semaines après, puis on s'arrête
export const DELAI_RESULTAT = 7; // une relance validée apparaît dans « Résultat à noter » 7 jours après

const jour = (d: Date) => d.toISOString().slice(0, 10);
const ajouter = (d: string, j: number) => jour(new Date(Date.parse(d) + j * 86400000));
const ecart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export const dateFr = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("fr-FR");
const SOURCE: Record<string, string> = { bilan: "bilan du challenge", rdv: "rendez-vous", hubspot: "échange noté dans HubSpot", relance: "relance envoyée" };

// La date « dernier contact » de HubSpot compte aussi les mails groupés : on ne l'utilise pas pour la pause.
// Un vrai échange = appel, réunion, note ou tâche faite dans HubSpot, ou un compte rendu (bilan, RDV).
// Le résultat noté après une relance passe avant tout le reste (sauf une date de rappel promise).
export function decider(f: Fiche, sigs: Signal[], aujourdhui: string, echangeHubspot: string | null = null, suivis: Suivi[] = []): Decision {
  const relances = suivis.filter((r) => r.valide_le <= aujourdhui).sort((a, b) => b.valide_le.localeCompare(a.valide_le));
  const derniere = relances[0];
  const sansReponseDeSuite = relances.findIndex((r) => r.resultat !== "sans_reponse");
  const nbSansReponse = sansReponseDeSuite === -1 ? relances.length : sansReponseDeSuite;
  const passes = sigs.filter((s) => s.date <= aujourdhui).sort((a, b) => b.date.localeCompare(a.date));
  const dernierBilan = passes.find((s) => s.source === "bilan");
  const intention = passes.find((s) => s.intention)?.intention ?? null;
  const freins = dernierBilan?.freins ?? [];
  const satisfaction = passes.find((s) => s.satisfaction)?.satisfaction ?? null;
  const nouvelInterlocuteur = Boolean(dernierBilan?.nouvel_interlocuteur);
  // Rappel promis : la plus proche date encore utile (pas plus vieille que 45 jours)
  const rappel = [...passes.map((s) => s.rappel_le), derniere?.resultat === "interesse" ? derniere.resultat_rappel : null]
    .filter((d): d is string => Boolean(d) && ecart(d!, aujourdhui) <= RETARD_RAPPEL)
    .sort()[0] ?? null;

  const candidats: { date: string; source: "bilan" | "rdv" | "hubspot" | "relance" }[] = [];
  // Une relance validée sans résultat noté compte comme un échange : on laisse au client le temps de répondre.
  if (derniere && !derniere.resultat) candidats.push({ date: derniere.valide_le, source: "relance" });
  if (passes[0]) candidats.push({ date: passes[0].date, source: passes[0].source });
  if (echangeHubspot && echangeHubspot <= aujourdhui) candidats.push({ date: echangeHubspot, source: "hubspot" });
  const dernierEchange = candidats.sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  const joursDepuisEchange = dernierEchange ? ecart(dernierEchange.date, aujourdhui) : null;

  const deuxiemeRelance = derniere?.resultat === "sans_reponse" && nbSansReponse === 1;
  const base = { dernierEchange, joursDepuisEchange, intention, freins, rappel, nouvelInterlocuteur, satisfaction, deuxiemeRelance };
  const rappelDu = Boolean(rappel && ecart(aujourdhui, rappel) <= AVANCE_RAPPEL);

  if (rappel && !rappelDu) {
    return {
      ...base, etat: "rappel", jusquau: rappel, rappelDu,
      explication: `Le client a promis de revenir : relance décalée au ${dateFr(rappel)} au lieu de la date d'anniversaire.`,
    };
  }
  if (rappelDu) {
    return { ...base, etat: "relancer", jusquau: null, rappelDu, explication: `C'est la date de rappel promise (${dateFr(rappel!)}) : relancer maintenant.` };
  }
  // Résultat noté après la dernière relance
  if (derniere?.resultat && derniere.resultat_le) {
    const le = derniere.resultat_le;
    const pause = (jours: number, explication: string) => {
      const fin = ajouter(le, jours);
      return fin > aujourdhui ? { ...base, etat: "pause" as const, jusquau: fin, rappelDu, explication } : null;
    };
    const r =
      derniere.resultat === "rachat" ? pause(APRES_RACHAT_OU_REFUS, `A racheté après la relance (noté le ${dateFr(le)}). Rien à faire.`)
      : derniere.resultat === "refus" ? pause(APRES_RACHAT_OU_REFUS, `A refusé après la relance${derniere.resultat_raison ? ` (${derniere.resultat_raison.toLowerCase()})` : ""}. Pas de relance avant le ${dateFr(ajouter(le, APRES_RACHAT_OU_REFUS))}.`)
      : derniere.resultat === "sans_reponse" && nbSansReponse >= 2 ? pause(APRES_RACHAT_OU_REFUS, `Pas de réponse à 2 relances : Rebond s'arrête jusqu'au ${dateFr(ajouter(le, APRES_RACHAT_OU_REFUS))}.`)
      : derniere.resultat === "sans_reponse" ? pause(SANS_REPONSE_JOURS, `Pas de réponse à la relance : 2e relance, plus courte, le ${dateFr(ajouter(le, SANS_REPONSE_JOURS))}.`)
      : null;
    if (r) return r;
  }
  if (dernierEchange && joursDepuisEchange! <= PAUSE_JOURS) {
    const reprise = ajouter(dernierEchange.date, PAUSE_JOURS + 1);
    return {
      ...base, etat: "pause", jusquau: reprise, rappelDu,
      explication: `Dernier échange il y a ${joursDepuisEchange} jours (${SOURCE[dernierEchange.source]}) : pas de relance. L'agent reprend la main le ${dateFr(reprise)} si rien ne bouge.`,
    };
  }
  const morceaux = [];
  if (deuxiemeRelance) morceaux.push("Pas de réponse à la 1re relance : relance courte.");
  if (intention === "oui") morceaux.push("Au bilan, le client a dit vouloir continuer : la relance s'appuie dessus.");
  if (intention === "non") morceaux.push("Au bilan, le client a dit qu'il ne reconduirait pas : la relance propose un autre format.");
  if (freins.length) morceaux.push(`Frein noté : ${freins.join(", ")}.`);
  if (nouvelInterlocuteur) morceaux.push("Un nouvel interlocuteur a été cité : l'ajouter à la relance.");
  return { ...base, etat: "relancer", jusquau: null, rappelDu, explication: morceaux.join(" ") || "Aucun signal particulier dans les échanges." };
}

// Ajuste le score avec ce que le client a dit au bilan (le reste du score ne change pas).
export function ajusterScore(f: Fiche, d: Decision): Fiche {
  const raisons = [...f.raisons];
  let score = f.score;
  if (d.intention === "oui") { score -= 20; raisons.push("A dit vouloir continuer (bilan)"); }
  if (d.intention === "non") { score += 15; raisons.push("A dit ne pas reconduire (bilan)"); }
  for (const fr of d.freins) raisons.push(`Frein : ${fr}`);
  if (d.nouvelInterlocuteur) raisons.push("Nouvel interlocuteur cité");
  if (d.rappelDu) raisons.push("Rappel promis arrivé");
  return { ...f, score: Math.max(0, Math.min(100, score)), raisons };
}

export async function lireSignaux(): Promise<Signal[]> {
  if (process.env.DONNEES_TEST) return [];
  const { data, error } = await client().from("signaux").select("code, date, source, intention, freins, rappel_le, nouvel_interlocuteur, satisfaction");
  if (error) throw new Error(error.message);
  return (data ?? []) as Signal[];
}

// Dernier vrai échange récent noté dans HubSpot, par client (seuls les 45 derniers jours comptent pour la pause).
export async function lireEchanges(dateRef: string): Promise<Map<string, string>> {
  const res = new Map<string, string>();
  if (process.env.DONNEES_TEST) return res;
  const { data, error } = await client()
    .from("interactions").select("code, type, date, termine_le").gte("date", ajouter(dateRef, -PAUSE_JOURS)).lte("date", dateRef).limit(1000);
  if (error) throw new Error(error.message);
  for (const i of data ?? []) {
    const reel = i.type !== "tache" || (i.termine_le && String(i.termine_le).slice(0, 10) <= dateRef);
    const d = String(i.date).slice(0, 10);
    if (reel && i.code && d > (res.get(i.code) ?? "")) res.set(i.code, d);
  }
  return res;
}

// Relances validées et leur résultat, par client.
export async function lireSuivis(): Promise<Suivi[]> {
  if (process.env.DONNEES_TEST) return [];
  const { data, error } = await client()
    .from("relances").select("code, traite_le, resultat, resultat_le, resultat_rappel, resultat_raison").eq("statut", "validee");
  if (error) throw new Error(error.message);
  return (data ?? []).filter((r) => r.traite_le).map((r) => ({
    code: r.code as string,
    valide_le: String(r.traite_le).slice(0, 10),
    resultat: r.resultat ?? null,
    resultat_le: r.resultat_le ? String(r.resultat_le).slice(0, 10) : null,
    resultat_rappel: r.resultat_rappel ?? null,
    resultat_raison: r.resultat_raison ?? null,
  }));
}

export type FicheDecision = { fiche: Fiche; decision: Decision; signaux: Signal[] };

// Lire + repérer + scorer, puis appliquer les signaux. Utilisé par l'agent, les pages et le mail.
export async function fichesEtDecisions(dateRef: string): Promise<FicheDecision[]> {
  const [fiches, signaux, echanges, suivis] = await Promise.all([fichesClients(dateRef), lireSignaux(), lireEchanges(dateRef), lireSuivis()]);
  const suivisPar = new Map<string, Suivi[]>();
  for (const r of suivis) suivisPar.set(r.code, [...(suivisPar.get(r.code) ?? []), r]);
  const parCode = new Map<string, Signal[]>();
  for (const s of signaux) parCode.set(s.code, [...(parCode.get(s.code) ?? []), s]);
  return fiches.map((f) => {
    const sigs = (parCode.get(f.code) ?? []).filter((s) => s.date <= dateRef);
    const decision = decider(f, sigs, dateRef, echanges.get(f.code) ?? null, suivisPar.get(f.code) ?? []);
    return { fiche: ajusterScore(f, decision), decision, signaux: sigs.sort((a, b) => b.date.localeCompare(a.date)) };
  });
}

// Qui l'agent doit regarder cette semaine : 9 mois ou plus sans achat et rien de prévu, ou un rappel promis arrivé.
export const aSuivre = (x: FicheDecision) =>
  !x.fiche.action_prevue && (x.fiche.statut_client !== "suivi_normal" || x.decision.rappelDu);

// Ce qu'on garde avec la relance (étiquettes seulement) pour l'afficher et le mail.
export const resumeSignaux = (d: Decision) => ({
  etat: d.etat, explication: d.explication, dernier_echange: d.dernierEchange, intention: d.intention,
  freins: d.freins, rappel: d.rappel, nouvel_interlocuteur: d.nouvelInterlocuteur, satisfaction: d.satisfaction,
  deuxieme_relance: d.deuxiemeRelance,
});
