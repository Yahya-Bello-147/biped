import type { Fiche, Vecu } from "./donnees";
import type { Decision } from "./signaux";

// Étape 4 de l'agent : rédiger la relance. Pas d'IA payante : 4 modèles de texte,
// choisis selon la situation du client et remplis UNIQUEMENT avec les faits de sa fiche.

export type Modele = "bilan_saison" | "reconquete" | "petit_achat" | "saison" | "proposition";

export type Relance = { modele: Modele; objet: string; texte: string };

// Mois habituel de chaque temps fort (seulement ceux dont la date est fixe)
const MOIS_SAISON: Record<string, string> = {
  "Octobre Rose": "octobre",
  Movember: "novembre",
  "Semaine QVCT (juin)": "juin",
  "SEEPH (novembre)": "novembre",
  "Téléthon": "décembre",
};

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function moisAnnee(d: string) {
  const [a, m] = d.split("-");
  return `${MOIS[Number(m) - 1]} ${a}`;
}

function nomChallenge(f: Fiche) {
  if (f.derniere_saison) return `votre challenge ${f.derniere_saison.replace(/ \(.*\)$/, "")}`;
  return "un challenge sportif et solidaire";
}

export function choisirModele(f: Fiche): Modele {
  if (f.statut_client === "a_relancer" && !f.bilan_fait) return "bilan_saison";
  if (f.jours_sans_contact === null || f.jours_sans_contact > 365) return "reconquete";
  if (Number(f.dernier_montant) <= 300) return "petit_achat";
  return "saison";
}

export function redigerRelance(f: Fiche, d?: Decision, v?: Vecu | null): Relance {
  const r = redigerBase(f, v ?? null);
  return d ? adapterAuxSignaux(r, d) : r;
}

// « 1 588 888 » -> « 1,6 million de pas » ; « 829 195 » -> « 829 000 pas »
function pasLisibles(p: number) {
  if (p >= 1_000_000) {
    const m = (Math.round(p / 100_000) / 10).toString().replace(".", ",");
    return `${m} million${p >= 2_000_000 ? "s" : ""} de pas`;
  }
  return `${Math.round(p / 1000)} 000 pas`;
}

function auProfitDe(cause: string) {
  if (/^(La|Le|Les) /.test(cause)) return `au profit de ${cause.replace(/^La /, "la ").replace(/^Les /, "les ").replace(/^Le /, "le ")}`;
  if (/^Association /.test(cause)) return `au profit de l'association ${cause.slice(12)}`;
  if (/^(Institut|AFM|APF)/.test(cause)) return `au profit de l'${cause}`;
  return `au profit de l'association ${cause}`;
}

// Le petit résumé du challenge vécu, qui ouvre la relance (vide si Rebond ne sait rien de plus que l'achat)
export function resumeVecu(v: Vecu | null): { phrase: string; objet: string | null; remplace: boolean } | null {
  if (!v) return null;
  const quand = v.mois ? moisAnnee(`${v.mois}-01`) : null;
  if (v.source === "appli" && v.participants && v.pas && quand) {
    const nom = v.challenge && v.challenge !== "challenge Biped" ? v.challenge : "challenge Biped";
    const qui = v.participants > 1 ? `${v.participants} de vos collaborateurs` : "un de vos collaborateurs";
    const equipes = v.equipes && v.equipes > 1 ? `, répartis en ${v.equipes} équipes,` : "";
    const activites = v.activites && v.activites > 1 ? ` et ${v.activites} activités sportives` : "";
    const cause = v.cause ? `, ${auProfitDe(v.cause)}` : "";
    const verbe = v.participants > 1 ? "ont relevé" : "a relevé";
    return {
      phrase: `En ${quand}, ${qui}${equipes} ${verbe} le ${nom} avec Biped. Ensemble, ils ont fait ${pasLisibles(v.pas)}${activites}${cause}. Encore bravo à eux !`,
      objet: `Vos ${pasLisibles(v.pas)} pour le ${nom}, on remet ça ?`,
      remplace: true,
    };
  }
  if (v.source === "bilan" && v.retour && quand) {
    return { phrase: `Lors de notre bilan de ${quand}, vous nous aviez dit que ${v.retour} : merci encore pour cette belle énergie !`, objet: null, remplace: false };
  }
  return null;
}

function redigerBase(f: Fiche, v: Vecu | null): Relance {
  const base = redigerSansVecu(f);
  const rv = resumeVecu(v);
  if (!rv) return base;
  // Seule la 1re phrase générique change : elle est remplacée par le résumé (chiffres de l'appli)
  // ou complétée par le retour du bilan. Le reste du modèle ne bouge pas.
  const blocs = base.texte.split("\n\n");
  const premiere = blocs[1].match(/^[^.]*\./)?.[0] ?? "";
  const suite = blocs[1].slice(premiere.length).trim();
  // Le résumé forme son propre paragraphe, la suite du modèle passe au paragraphe suivant
  const ouverture = rv.remplace ? rv.phrase : `${premiere} ${rv.phrase}`;
  const apres = rv.remplace && base.modele === "reconquete"
    ? "Nous ne nous sommes pas reparlé depuis, et j'aimerais savoir ce que vos équipes en ont retenu."
    : suite;
  blocs.splice(1, 1, ...[ouverture, apres].filter(Boolean));
  const garderObjet = base.modele === "petit_achat" || base.modele === "bilan_saison";
  return { ...base, objet: rv.objet && !garderObjet ? rv.objet : base.objet, texte: blocs.join("\n\n") };
}

function redigerSansVecu(f: Fiche): Relance {
  const modele = choisirModele(f);
  const quand = moisAnnee(f.dernier_achat);
  const challenge = nomChallenge(f);
  const moisSaison = f.derniere_saison ? MOIS_SAISON[f.derniere_saison] : undefined;
  const prochaine = moisSaison
    ? `La prochaine édition arrive en ${moisSaison} : c'est le bon moment pour la caler avec vos équipes.`
    : "Nous préparons le calendrier des prochains challenges et pouvons caler une date qui vous convient.";

  const debut = "Bonjour [Prénom],";
  const fin = "Êtes-vous disponible 20 minutes dans les deux prochaines semaines ?\n\nBelle journée,\n[Signature]";

  switch (modele) {
    case "bilan_saison":
      return {
        modele,
        objet: "Le bilan de votre dernier challenge et la suite",
        texte: `${debut}\n\nEn ${quand}, vous avez choisi Biped pour ${challenge}. Nous n'avons pas encore pris le temps d'en faire le bilan ensemble : participation, ce qui a plu, ce qu'on peut améliorer.\n\n${prochaine}\n\nJe vous propose un court échange pour faire ce bilan et voir si vous souhaitez reconduire. ${fin}`,
      };
    case "reconquete":
      return {
        modele,
        objet: "Des nouvelles de Biped",
        texte: `${debut}\n\nVous aviez fait confiance à Biped en ${quand} pour ${challenge}, et nous ne nous sommes pas reparlé depuis. J'aimerais savoir comment l'expérience a été vécue par vos équipes.\n\n${prochaine}\n\nJe serais ravi d'en discuter avec vous. ${fin}`,
      };
    case "petit_achat":
      return {
        modele,
        objet: `Et si plus de collègues participaient au prochain challenge ?`,
        texte: `${debut}\n\nMerci encore d'avoir choisi Biped en ${quand} pour ${challenge}. Ouvrir le prochain challenge à plus d'équipes, c'est plus d'émulation entre collègues et plus de dons pour la cause.\n\n${prochaine}\n\nJe peux vous proposer un format adapté à la taille de vos équipes. ${fin}`,
      };
    default:
      return {
        modele,
        objet: `On repart pour un challenge ?`,
        texte: `${debut}\n\nEn ${quand}, vous avez choisi Biped pour ${challenge}. ${prochaine}\n\nJe vous propose d'en parler pour préparer la prochaine édition ensemble. ${fin}`,
      };
  }
}

// Ce que le client a dit au bilan change le message (phrases fixes, sans chiffre ni nom).
function adapterAuxSignaux(r: Relance, d: Decision): Relance {
  // Pas de réponse à la 1re relance : un message court, sans tout redire.
  if (d.deuxiemeRelance) {
    return {
      ...r,
      objet: `Re : ${r.objet}`,
      texte: "Bonjour [Prénom],\n\nJe me permets de revenir vers vous suite à mon précédent message sur votre prochain challenge Biped. Avez-vous eu le temps d'y réfléchir ?\n\nUn court échange de 20 minutes suffit pour voir si le moment est le bon.\n\nBelle journée,\n[Signature]",
    };
  }
  const ajouts: string[] = [];
  if (d.rappelDu) ajouts.push("Comme convenu lors de notre dernier échange, je reviens vers vous pour préparer la suite.");
  else if (d.intention === "oui") ajouts.push("Lors de notre bilan, vous nous aviez dit vouloir renouveler l'expérience : préparons-la ensemble.");
  if (d.intention === "non" || d.freins.includes("budget") || d.freins.includes("participation faible"))
    ajouts.push("Si le format précédent était trop lourd pour vos équipes ou votre budget, nous avons des formats plus légers : challenge inter-entreprises, durée plus courte, petit nombre d'équipes.");
  if (d.freins.includes("calendrier")) ajouts.push("Nous pouvons caler la date sur une période plus calme pour vos équipes.");
  if (d.nouvelInterlocuteur) ajouts.push("N'hésitez pas à mettre en copie la personne qui suit ce sujet avec vous, comme évoqué au bilan.");
  if (!ajouts.length) return r;
  // Après la salutation et le premier paragraphe (rappel du dernier challenge)
  const blocs = r.texte.split("\n\n");
  blocs.splice(2, 0, ajouts.join(" "));
  return { ...r, texte: blocs.join("\n\n") };
}

// Fiabilité : chaque nombre du texte doit venir de la fiche du client. Sinon la relance est bloquée.
export function verifierChiffres(r: Relance, f: Fiche, v?: Vecu | null) {
  const autorises = new Set<string>(["20"]); // « 20 minutes » fait partie du modèle
  const rv = resumeVecu(v ?? null); // chiffres du challenge vécu (appli ou bilan)
  const faits = [f.dernier_achat, String(f.dernier_montant), String(f.montant_total), f.derniere_saison ?? "", f.dernier_challenge ?? "",
    rv?.phrase ?? "", rv?.objet ?? ""];
  for (const x of faits) for (const n of x.match(/\d+/g) ?? []) autorises.add(String(Number(n)));
  const trouves = [...`${r.objet} ${r.texte}`.matchAll(/\d+/g)].map((m) => String(Number(m[0])));
  const inconnus = [...new Set(trouves.filter((n) => !autorises.has(n)))];
  return { ok: inconnus.length === 0, chiffres: [...new Set(trouves)], inconnus };
}

// Le client a répondu « que proposez-vous ? » : réponse préparée à partir de son historique, envoyée dans la même conversation.
export function redigerProposition(f: Fiche | null, objetConversation: string | null): Relance {
  const objet = objetConversation ? (/^re ?:/i.test(objetConversation) ? objetConversation : `Re : ${objetConversation}`) : "Re : Votre prochain challenge Biped";
  let rappelHistorique: string;
  let offre: string;
  if (f) {
    const moisSaison = f.derniere_saison ? MOIS_SAISON[f.derniere_saison] : undefined;
    const nom = f.derniere_saison?.replace(/ \(.*\)$/, "");
    const quoi = !nom ? "à un challenge sportif et solidaire" : /^challenge /i.test(nom) ? `au ${nom}` : `au challenge ${nom}`;
    rappelHistorique = `En ${moisAnnee(f.dernier_achat)}, vos équipes avaient participé ${quoi}.`;
    offre = Number(f.dernier_montant) <= 300
      ? "Je vous propose de repartir sur la même formule, cette fois ouverte à plus d'équipes : plus d'émulation entre collègues et plus de dons pour la cause."
      : moisSaison
        ? `Je vous propose la même formule pour la prochaine édition, en ${moisSaison}, avec les nouveautés de cette année.`
        : "Je vous propose de repartir sur la même formule, à la date qui vous convient, avec les nouveautés de cette année.";
  } else {
    rappelHistorique = "";
    offre = "Je vous propose un challenge sportif et solidaire pour vos équipes : chacun bouge à son rythme, et l'effort collectif se transforme en dons pour une cause.";
  }
  return {
    modele: "proposition",
    objet,
    texte: `Bonjour,\n\nMerci pour votre retour, avec plaisir !\n\n${rappelHistorique ? `${rappelHistorique} ` : ""}${offre}\n\nLe plus simple : un appel de 20 minutes pour caler la date, le format et le tarif adaptés à vos équipes. Quel créneau vous arrange cette semaine ou la semaine prochaine ?\n\nBelle journée,\n[Signature]`,
  };
}
