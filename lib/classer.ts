// Rebond lit la réponse d'un client et la range, par mots-clés (gratuit, sans IA).
// Le texte du mail n'est jamais stocké : seuls le résultat et les mots trouvés le sont.

export type Classement = {
  resultat: "demande" | "interesse" | "refus" | "incompris" | "absence";
  mots: string[];
  rappel: string | null; // AAAA-MM-JJ
  rappelDevine: boolean; // vrai si le client n'a pas donné de date (Rebond propose +14 jours)
  raison: string | null;
};

export const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, " ").replace(/\s+/g, " ");

// Garde seulement ce que le client a écrit (coupe le message cité et la signature).
export function texteDuClient(brut: string): string {
  const garde: string[] = [];
  for (const ligne of brut.split(/\r?\n/)) {
    const l = norm(ligne).trim();
    if (/^(le .{3,80} a ecrit|on .{3,80} wrote|-{2,} ?(message d origine|original message)|de ?: |from ?: |envoye ?: |sent ?: )/.test(l)) break;
    if (l === "--" || l === "-- ") break;
    if (l.startsWith(">")) continue;
    garde.push(ligne);
  }
  return garde.join("\n");
}

const ABSENCE = ["absent du", "absente du", "absent jusqu", "absente jusqu", "je suis absent", "je suis absente", "out of office",
  "reponse automatique", "automatic reply", "auto reply", "en conge", "en conges", "de retour le", "acces limite a mes mails"];

const REFUS_FORT = ["pas interesse", "pas interessee", "pas interesses", "non merci", "ne souhaitons pas", "ne souhaite pas",
  "pas donner suite", "ne donnerons pas suite", "pas de suite", "on passe notre tour", "nous passons notre tour", "ne pas renouveler",
  "ne renouvellerons pas", "pas renouveler", "ne sommes pas interesses", "pas pour nous", "desinscrire", "desinscrivez", "ne plus etre contacte"];
const REFUS_FAIBLE = ["pas le moment", "pas cette annee", "pas de budget", "plus de budget", "budget", "pas pour le moment",
  "pas prioritaire", "autre prestataire", "autre solution", "en interne", "pas possible"];
const INTERET = ["interesse", "interessee", "interessant", "volontiers", "avec plaisir", "pourquoi pas", "ok pour", "d accord",
  "partant", "partante", "rappeler", "rappelez", "recontacter", "recontactez", "revenir vers", "rendez-vous", "rendez vous", "rdv",
  "un appel", "un echange", "echanger", "en discuter", "discutons", "disponible", "dispo", "bonne idee", "oui", "on y va", "on repart",
  "refaire", "renouveler", "nouveau challenge", "nouvelle edition"];

const RAISONS: [string, string[]][] = [
  ["Budget", ["budget", "moyens", "cout", "trop cher", "tarif", "restriction"]],
  ["Changement d'interlocuteur", ["quitte", "nouveau responsable", "nouvelle responsable", "remplace", "plus en charge", "plus en poste", "mon successeur", "ma collegue", "mon collegue"]],
  ["Public difficile à engager", ["participation", "participants", "peu engage", "motiver", "mobiliser", "engagement"]],
  ["A choisi une autre solution", ["autre prestataire", "autre solution", "en interne", "concurrent", "deja une solution"]],
  ["Calendrier, mauvais moment", ["pour le moment", "pas maintenant", "pas le moment", "pas cette annee", "calendrier", "periode", "charge", "reorganisation", "plus tard", "pas prioritaire"]],
];

// Le client demande ce qu'on lui propose : il attend une réponse de Biped, pas un rappel dans 2 semaines.
const DEMANDE = ["proposez", "proposer", "propose", "proposition", "propositions", "devis", "tarif", "tarifs", "prix", "combien",
  "coute", "coutent", "cout", "que vous me", "qu est ce que vous", "qu est-ce que vous", "plus d infos", "plus d information",
  "plus d informations", "en savoir plus", "details", "conditions", "plaquette", "brochure", "offre", "offres", "formules", "formule",
  "envoyez-moi", "envoyez moi", "pouvez-vous m envoyer", "pouvez vous m envoyer", "quelles options", "quels formats"];

const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusJours = (base: string, n: number) => { const d = new Date(base + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const avec = (t: string, mot: string) => new RegExp(`(^|[^a-z])${mot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z])`).test(t);

// Date de rappel donnée par le client ("en mars", "le 15/01", "semaine prochaine", "dans 3 semaines", "à la rentrée"…)
export function trouverDate(t: string, aujourdhui: string): { date: string; mot: string } | null {
  const [a] = aujourdhui.split("-").map(Number);
  const futur = (y: number, m: number, j: number) => {
    let d = new Date(Date.UTC(y, m, j));
    if (iso(d) <= aujourdhui) d = new Date(Date.UTC(y + 1, m, j));
    return iso(d);
  };
  let m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) {
    const j = +m[1], mo = +m[2] - 1;
    if (j >= 1 && j <= 31 && mo >= 0 && mo <= 11) {
      const y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : a;
      return { date: m[3] ? iso(new Date(Date.UTC(y, mo, j))) : futur(y, mo, j), mot: m[0] };
    }
  }
  const moisRe = MOIS.join("|");
  m = t.match(new RegExp(`\\b(debut|mi|fin|courant)?[ -]?(?:(\\d{1,2}|1er) )?(${moisRe})\\b`));
  if (m) {
    const mo = MOIS.indexOf(m[3]);
    const j = m[2] ? parseInt(m[2]) || 1 : m[1] === "mi" ? 15 : m[1] === "fin" ? 25 : 1;
    return { date: futur(a, mo, Math.min(j, 28)), mot: m[0].trim() };
  }
  if (/\brentree\b/.test(t)) return { date: futur(a, 8, 1), mot: "rentree" };
  if (/semaine prochaine/.test(t)) return { date: plusJours(aujourdhui, 7), mot: "semaine prochaine" };
  if (/mois prochain/.test(t)) return { date: plusJours(aujourdhui, 30), mot: "mois prochain" };
  if (/\bdemain\b/.test(t)) return { date: plusJours(aujourdhui, 1), mot: "demain" };
  m = t.match(/dans (\d{1,2}|un|une|deux|trois|quatre|six) (jours?|semaines?|mois)/);
  if (m) {
    const n = ({ un: 1, une: 1, deux: 2, trois: 3, quatre: 4, six: 6 } as Record<string, number>)[m[1]] ?? +m[1];
    const k = m[2].startsWith("jour") ? 1 : m[2].startsWith("semaine") ? 7 : 30;
    return { date: plusJours(aujourdhui, n * k), mot: m[0] };
  }
  if (/\b(trimestre prochain|prochain trimestre)\b/.test(t)) return { date: plusJours(aujourdhui, 90), mot: "trimestre prochain" };
  if (/(annee prochaine|l an prochain)/.test(t)) return { date: futur(a + 1, 0, 15), mot: "annee prochaine" };
  return null;
}

// "plus de budget" suffit, inutile d'afficher aussi "budget"
const sansDoublons = (mots: string[]) => [...new Set(mots)].filter((m, _, t) => !t.some((x) => x !== m && x.includes(m)));

export function classer(brut: string, objet: string, aujourdhui: string, autoSubmitted = false): Classement {
  const c = classerBrut(brut, objet, aujourdhui, autoSubmitted);
  return { ...c, mots: sansDoublons(c.mots) };
}

function classerBrut(brut: string, objet: string, aujourdhui: string, autoSubmitted: boolean): Classement {
  const vide = { mots: [] as string[], rappel: null, rappelDevine: false, raison: null };
  const sujet = norm(objet);
  if (autoSubmitted || /(absence|out of office|automatic reply|reponse automatique|auto[- ]?reply)/.test(sujet)) {
    return { ...vide, resultat: "absence", mots: ["réponse automatique"] };
  }
  const t = norm(texteDuClient(brut));
  const absence = ABSENCE.filter((k) => t.includes(k));
  const refusFort = REFUS_FORT.filter((k) => avec(t, k));
  const refusFaible = REFUS_FAIBLE.filter((k) => avec(t, k));
  // "pas interessé" ne doit pas compter comme "intéressé"
  const sansNegation = t.replace(/(pas|plus|ne sommes pas|ne suis pas) (vraiment |du tout )?interess\w*/g, " ");
  const interet = INTERET.filter((k) => avec(sansNegation, k));
  const date = trouverDate(t, aujourdhui);
  const veutRappel = /(rappel|recontact|revenir vers|reparler|en reparler|relancer|reprendre contact)/.test(t);

  if (absence.length && !interet.length && !refusFort.length) return { ...vide, resultat: "absence", mots: absence };

  const raisonDe = () => {
    for (const [r, mots] of RAISONS) { const k = mots.find((x) => avec(t, x)); if (k) return { r, k }; }
    return { r: "Autre", k: null };
  };

  // Refus net, sauf s'il demande d'en reparler à une date précise
  if (refusFort.length && !(date && veutRappel)) {
    const { r, k } = raisonDe();
    return { ...vide, resultat: "refus", mots: [...new Set([...refusFort, ...(k ? [k] : [])])], raison: r };
  }
  // Demande une proposition : à traiter cette semaine (Rebond prépare la réponse)
  const demande = DEMANDE.filter((k) => avec(sansNegation, k));
  if (demande.length && !(refusFaible.length && !interet.length)) {
    return { resultat: "demande", mots: [...interet, ...demande, ...(date ? [date.mot] : [])], rappel: date?.date ?? null, rappelDevine: false, raison: null };
  }
  // Intéressé, ou "pas maintenant mais rappelez-moi en mars" : on rappellera à la date dite
  if (interet.length || (date && (veutRappel || refusFaible.length))) {
    const rappel = date?.date ?? plusJours(aujourdhui, 14);
    return { resultat: "interesse", mots: [...interet, ...(veutRappel && !interet.length ? ["rappel demandé"] : []), ...(date ? [date.mot] : [])],
      rappel, rappelDevine: !date, raison: null };
  }
  if (refusFaible.length) {
    const { r, k } = raisonDe();
    return { ...vide, resultat: "refus", mots: [...new Set([...refusFaible, ...(k ? [k] : [])])], raison: r };
  }
  return { ...vide, resultat: "incompris" };
}
