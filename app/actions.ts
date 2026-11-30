"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { lancerAgent } from "@/lib/agent";
import { client } from "@/lib/donnees";
import { creerTacheHubspot } from "@/lib/hubspot";

export async function lancerAgentAction() {
  const { runId } = await lancerAgent("manuel");
  redirect(`/relances?run=${runId}`);
}

export async function validerRelance(formData: FormData) {
  const id = Number(formData.get("id"));
  const objet = String(formData.get("objet") ?? "");
  const texte = String(formData.get("texte") ?? "");
  const sb = client();
  const { data: r, error } = await sb.from("relances").select("code, score, verification").eq("id", id).single();
  if (error || !r) throw new Error("Relance introuvable");
  if (r.verification && r.verification.ok === false) throw new Error("Relance bloquée : chiffre non vérifié");

  const tache = await creerTacheHubspot({ code: r.code, objet, texte, score: r.score });
  await sb
    .from("relances")
    .update({ statut: "validee", objet, texte, traite_le: new Date().toISOString(), hubspot_tache_id: tache })
    .eq("id", id)
    .eq("statut", "a_valider");
  revalidatePath("/relances");
}

export async function rejeterRelance(formData: FormData) {
  const id = Number(formData.get("id"));
  await client()
    .from("relances")
    .update({ statut: "rejetee", traite_le: new Date().toISOString() })
    .eq("id", id)
    .eq("statut", "a_valider");
  revalidatePath("/relances");
}
