// Petites fonctions d'affichage pour la recherche et les filtres (aucune logique métier).
export const PRIORITES = [
  { id: "haute", label: "Priorité haute (70 et +)", ok: (s: number) => s >= 70 },
  { id: "moyenne", label: "Priorité moyenne (40 à 69)", ok: (s: number) => s >= 40 && s < 70 },
  { id: "basse", label: "Priorité basse (moins de 40)", ok: (s: number) => s < 40 },
] as const;

export const garderPriorite = (p: string | undefined, score: number) =>
  !p ? true : (PRIORITES.find((x) => x.id === p)?.ok(score) ?? true);

export const garderCode = (q: string | undefined, code: string) =>
  !q ? true : code.toLowerCase().replace(/\s/g, "").includes(q.toLowerCase().replace(/\s/g, ""));

export const toutesRaisons = (listes: string[][]) => [...new Set(listes.flat())].sort();

export const RAISONS_REJET = [
  "Budget", "Changement d'interlocuteur", "Mauvais moment (calendrier)", "Déjà contacté", "Client perdu ou fermé", "Autre",
] as const;

export const RAISONS_REFUS = [
  "Budget", "Calendrier, mauvais moment", "Changement d'interlocuteur", "Public difficile à engager", "A choisi une autre solution", "Autre",
] as const;
