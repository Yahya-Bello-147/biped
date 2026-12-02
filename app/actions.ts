"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { lancerAgent } from "@/lib/agent";
import { client } from "@/lib/donnees";
import { fichesEtDecisions, resumeSignaux } from "@/lib/signaux";
import { redigerRelance, verifierChiffres } from "@/lib/relances";
import { creerTacheHubspot } from "@/lib/hubspot";
import { envoyerRecap } from "@/lib/mail";

export async function lancerAgentAction() {
  const { journal } = await lancerAgent("manuel");
  revalidatePath("/");
  redirect(`/?msg=${encodeURIComponent(`ok:Agent relancé. ${journal.slice(1, 3).join(". ")}.`)}`);
}

export async function validerRelance(formData: FormData) {
  const id = Number(formData.get("id"));
  // Valider depuis la ligne (sans ouvrir le message) garde le texte rédigé par l'agent.
  const objetSaisi = formData.get("objet");
  const texteSaisi = formData.get("texte");
  const sb = client();
  let message: string;
  try {
    const { data: r, error } = await sb.from("relances").select("code, score, verification, statut, objet, texte").eq("id", id).single();
    if (error || !r) throw new Error("relance introuvable");
    const objet = objetSaisi === null ? String(r.objet ?? "") : String(objetSaisi);
    const texte = texteSaisi === null ? String(r.texte ?? "") : String(texteSaisi);
    if (r.statut !== "a_valider") throw new Error(`la relance ${r.code} a déjà été traitée`);
    if (r.verification && r.verification.ok === false) throw new Error("relance bloquée : chiffre non vérifié");

    const tache = await creerTacheHubspot({ code: r.code, objet, texte, score: r.score });
    await sb
      .from("relances")
      .update({ statut: "validee", objet, texte, traite_le: new Date().toISOString(), hubspot_tache_id: tache })
      .eq("id", id)
      .eq("statut", "a_valider");
    message = tache
      ? `ok:Relance ${r.code} validée. Tâche créée dans HubSpot (n° ${tache}).`
      : `ok:Relance ${r.code} validée. HubSpot n'est pas branché : aucune tâche créée.`;
  } catch (e) {
    message = `erreur:Validation impossible : ${(e as Error).message}`;
  }
  revalidatePath("/");
  redirect(`/?msg=${encodeURIComponent(message)}`);
}

export async function rejeterRelance(formData: FormData) {
  const id = Number(formData.get("id"));
  const raison = String(formData.get("raison_rejet") ?? "").trim();
  if (!raison) redirect(`/?msg=${encodeURIComponent("erreur:Choisis la raison du rejet avant de cliquer sur Rejeter.")}`);
  await client()
    .from("relances")
    .update({ statut: "rejetee", traite_le: new Date().toISOString(), raison_rejet: raison })
    .eq("id", id)
    .eq("statut", "a_valider");
  revalidatePath("/");
  redirect(`/?msg=${encodeURIComponent(`ok:Relance rejetée (raison : ${raison}).`)}`);
}

// Alerte anniversaire : prépare la relance d'un client (même rédaction et même vérification que l'agent).
export async function preparerRelanceAnniversaire(formData: FormData) {
  const code = String(formData.get("code") ?? "");
  const sb = client();
  const { data: deja } = await sb.from("relances").select("id").eq("code", code).eq("statut", "a_valider").limit(1);
  if (!deja?.length) {
    const x = (await fichesEtDecisions(new Date().toISOString().slice(0, 10))).find((y) => y.fiche.code === code);
    if (!x) redirect(`/?msg=${encodeURIComponent(`erreur:Client ${code} introuvable.`)}`);
    const { fiche, decision } = x;
    const r = redigerRelance(fiche, decision);
    const { error } = await sb.from("relances").insert({
      code, score: fiche.score, raisons: [...fiche.raisons, "Anniversaire du dernier challenge"],
      statut_client: fiche.statut_client, modele: r.modele, objet: r.objet, texte: r.texte,
      verification: verifierChiffres(r, fiche), signaux: resumeSignaux(decision),
    });
    if (error) redirect(`/?msg=${encodeURIComponent(`erreur:${error.message}`)}`);
  }
  revalidatePath("/");
  redirect(`/?q=${encodeURIComponent(code)}&ouvrir=${encodeURIComponent(code)}&msg=${encodeURIComponent(`ok:Relance de ${code} prête : relis-la puis valide.`)}`);
}

export async function envoyerRecapAction() {
  const r = await envoyerRecap().catch((e) => ({ ok: false, message: String(e) }));
  redirect(`/?msg=${encodeURIComponent(`${r.ok ? "ok" : "erreur"}:${r.message}`)}`);
}

// Résultat d'une relance validée : 1 clic (a racheté, pas de réponse) ou 2 clics (intéressé + date, refus + raison).
const RESULTATS = { rachat: "a racheté", interesse: "intéressé", refus: "refus", sans_reponse: "pas de réponse" } as const;
export async function noterResultat(formData: FormData) {
  const id = Number(formData.get("id"));
  const resultat = String(formData.get("resultat") ?? "") as keyof typeof RESULTATS;
  const rappel = String(formData.get("rappel") ?? "").trim();
  const raison = String(formData.get("raison") ?? "").trim();
  const retour = (m: string) => redirect(`/?liste=resultats&msg=${encodeURIComponent(m)}`);
  if (!(resultat in RESULTATS)) retour("erreur:Résultat inconnu.");
  if (resultat === "interesse" && !/^\d{4}-\d{2}-\d{2}$/.test(rappel)) retour("erreur:Choisis la date à laquelle rappeler le client.");
  if (resultat === "refus" && !raison) retour("erreur:Choisis la raison du refus.");
  const { data, error } = await client()
    .from("relances")
    .update({
      resultat, resultat_le: new Date().toISOString(),
      resultat_rappel: resultat === "interesse" ? rappel : null,
      resultat_raison: resultat === "refus" ? raison : null,
    })
    .eq("id", id).eq("statut", "validee").select("code");
  if (error) retour(`erreur:${error.message}`);
  const code = data?.[0]?.code ?? "";
  revalidatePath("/");
  retour(`ok:${code} : résultat noté (${RESULTATS[resultat]}). Rebond s'adapte.`);
}
