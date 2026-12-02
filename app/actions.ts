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
  const { runId } = await lancerAgent("manuel");
  redirect(`/relances?run=${runId}`);
}

export async function validerRelance(formData: FormData) {
  const id = Number(formData.get("id"));
  const objet = String(formData.get("objet") ?? "");
  const texte = String(formData.get("texte") ?? "");
  const sb = client();
  let message: string;
  try {
    const { data: r, error } = await sb.from("relances").select("code, score, verification, statut").eq("id", id).single();
    if (error || !r) throw new Error("relance introuvable");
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
  revalidatePath("/relances");
  redirect(`/relances?msg=${encodeURIComponent(message)}`);
}

export async function rejeterRelance(formData: FormData) {
  const id = Number(formData.get("id"));
  const raison = String(formData.get("raison_rejet") ?? "").trim();
  if (!raison) redirect(`/relances?msg=${encodeURIComponent("erreur:Choisis la raison du rejet avant de cliquer sur Rejeter.")}`);
  await client()
    .from("relances")
    .update({ statut: "rejetee", traite_le: new Date().toISOString(), raison_rejet: raison })
    .eq("id", id)
    .eq("statut", "a_valider");
  revalidatePath("/relances");
  redirect(`/relances?msg=${encodeURIComponent(`ok:Relance rejetée (raison : ${raison}).`)}`);
}

// Alerte anniversaire : prépare la relance d'un client (même rédaction et même vérification que l'agent).
export async function preparerRelanceAnniversaire(formData: FormData) {
  const code = String(formData.get("code") ?? "");
  const sb = client();
  const { data: deja } = await sb.from("relances").select("id").eq("code", code).eq("statut", "a_valider").limit(1);
  if (!deja?.length) {
    const x = (await fichesEtDecisions(new Date().toISOString().slice(0, 10))).find((y) => y.fiche.code === code);
    if (!x) redirect(`/relances?msg=${encodeURIComponent(`erreur:Client ${code} introuvable.`)}`);
    const { fiche, decision } = x;
    const r = redigerRelance(fiche, decision);
    const { error } = await sb.from("relances").insert({
      code, score: fiche.score, raisons: [...fiche.raisons, "Anniversaire du dernier challenge"],
      statut_client: fiche.statut_client, modele: r.modele, objet: r.objet, texte: r.texte,
      verification: verifierChiffres(r, fiche), signaux: resumeSignaux(decision),
    });
    if (error) redirect(`/relances?msg=${encodeURIComponent(`erreur:${error.message}`)}`);
  }
  revalidatePath("/anniversaires");
  redirect(`/relances?q=${encodeURIComponent(code)}&msg=${encodeURIComponent(`ok:Relance de ${code} prête : relis-la puis valide.`)}`);
}

export async function envoyerRecapAction() {
  const r = await envoyerRecap().catch((e) => ({ ok: false, message: String(e) }));
  redirect(`/relances?msg=${encodeURIComponent(`${r.ok ? "ok" : "erreur"}:${r.message}`)}`);
}
