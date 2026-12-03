import "server-only";
import { createClient } from "@supabase/supabase-js";

export type Fiche = {
  code: string;
  nb_achats: number;
  premier_achat: string;
  dernier_achat: string;
  jours_depuis_achat: number;
  montant_total: number;
  dernier_montant: number;
  derniere_offre: string;
  dernier_challenge: string | null;
  derniere_saison: string | null;
  dernier_contact: string | null;
  jours_sans_contact: number | null;
  action_prevue: boolean;
  bilan_fait: boolean;
  nb_interlocuteurs: number | null;
  statut_client: "suivi_normal" | "a_relancer" | "a_reconquerir";
  score: number;
  raisons: string[];
};

export function client() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant");
  return createClient(url, key, { auth: { persistSession: false } });
}

// Étapes 1 à 3 de l'agent : lire, repérer, scorer (règles dans la fonction SQL fiches_clients)
export async function fichesClients(dateRef: string): Promise<Fiche[]> {
  if (process.env.DONNEES_TEST) {
    const fs = await import("node:fs/promises");
    return JSON.parse(await fs.readFile(process.env.DONNEES_TEST, "utf8"));
  }
  const { data, error } = await client().rpc("fiches_clients", { date_ref: dateRef });
  if (error) throw new Error(error.message);
  return data as Fiche[];
}

// Ce que le client a vécu à son dernier challenge (table vecu, préparée sur le PC de Biped : totaux par entreprise, aucun nom)
export type Vecu = {
  code: string;
  source: "appli" | "bilan";
  challenge: string | null;
  mois: string | null; // AAAA-MM
  participants: number | null;
  equipes: number | null;
  pas: number | null;
  activites: number | null;
  cause: string | null;
  retour: string | null;
};

export async function vecuParCode(): Promise<Map<string, Vecu>> {
  const { data } = await client().from("vecu").select("*");
  return new Map(((data ?? []) as Vecu[]).map((v) => [v.code, v]));
}
