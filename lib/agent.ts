import "server-only";
import { client, fichesClients } from "./donnees";
import { redigerRelance, verifierChiffres } from "./relances";

// La boucle complète de l'agent : lire, repérer, scorer, rédiger, mettre en file de validation.
export async function lancerAgent(declencheur: "manuel" | "cron") {
  const sb = client();
  const dateRef = new Date().toISOString().slice(0, 10);
  const journal: string[] = [];

  const { data: run, error: e1 } = await sb
    .from("agent_runs")
    .insert({ date_reference: dateRef, declencheur })
    .select("id")
    .single();
  if (e1) throw new Error(e1.message);

  // 1-3. Lire, repérer, scorer
  const fiches = await fichesClients(dateRef);
  journal.push(`${fiches.length} clients lus`);
  const reperes = fiches.filter((f) => f.statut_client !== "suivi_normal" && !f.action_prevue);
  journal.push(`${reperes.length} clients repérés (9 mois ou plus sans achat, aucune action prévue)`);

  // Pas de doublon : un client qui a déjà une relance en attente n'en reçoit pas une deuxième
  const { data: enAttente } = await sb.from("relances").select("code").eq("statut", "a_valider");
  const dejaEnFile = new Set((enAttente ?? []).map((r) => r.code));
  const aRediger = reperes.filter((f) => !dejaEnFile.has(f.code));
  if (dejaEnFile.size) journal.push(`${reperes.length - aRediger.length} déjà dans la file, ignorés`);

  // 4. Rédiger + vérifier les chiffres
  let bloquees = 0;
  const lignes = aRediger.map((f) => {
    const r = redigerRelance(f);
    const verification = verifierChiffres(r, f);
    if (!verification.ok) bloquees++;
    return {
      run_id: run.id,
      code: f.code,
      score: f.score,
      raisons: f.raisons,
      statut_client: f.statut_client,
      modele: r.modele,
      objet: r.objet,
      texte: r.texte,
      verification,
    };
  });
  journal.push(`${lignes.length} relances rédigées, ${bloquees} bloquées par la vérification des chiffres`);

  // 5. Agir : mettre en file de validation
  if (lignes.length) {
    const { error: e2 } = await sb.from("relances").insert(lignes);
    if (e2) throw new Error(e2.message);
  }
  journal.push("Relances placées dans la file de validation du commercial");

  await sb
    .from("agent_runs")
    .update({ nb_clients: fiches.length, nb_reperes: reperes.length, journal })
    .eq("id", run.id);

  return { runId: run.id as number, journal };
}
