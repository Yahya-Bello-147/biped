import type { Fiche } from "./donnees";

// Étape 4 de l'agent : rédiger la relance. Pas d'IA payante : 4 modèles de texte,
// choisis selon la situation du client et remplis UNIQUEMENT avec les faits de sa fiche.

export type Modele = "bilan_saison" | "reconquete" | "petit_achat" | "saison";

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

export function redigerRelance(f: Fiche): Relance {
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

// Fiabilité : chaque nombre du texte doit venir de la fiche du client. Sinon la relance est bloquée.
export function verifierChiffres(r: Relance, f: Fiche) {
  const autorises = new Set<string>(["20"]); // « 20 minutes » fait partie du modèle
  const faits = [f.dernier_achat, String(f.dernier_montant), String(f.montant_total), f.derniere_saison ?? "", f.dernier_challenge ?? ""];
  for (const x of faits) for (const n of x.match(/\d+/g) ?? []) autorises.add(String(Number(n)));
  const trouves = [...`${r.objet} ${r.texte}`.matchAll(/\d+/g)].map((m) => String(Number(m[0])));
  const inconnus = [...new Set(trouves.filter((n) => !autorises.has(n)))];
  return { ok: inconnus.length === 0, chiffres: [...new Set(trouves)], inconnus };
}
