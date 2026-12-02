import "server-only";
import { client } from "./donnees";
import { redigerRelance, verifierChiffres } from "./relances";
import { aSuivre, fichesEtDecisions, resumeSignaux } from "./signaux";

// La boucle complète de l'agent : lire, repérer, scorer, lire les signaux, rédiger, mettre en file de validation.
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

  // 1-3. Lire, repérer, scorer, puis lire les signaux des comptes rendus et de HubSpot
  const tous = await fichesEtDecisions(dateRef);
  journal.push(`${tous.length} clients lus, avec leurs bilans, RDV et échanges HubSpot`);
  const reperes = tous.filter(aSuivre);
  journal.push(`${reperes.length} clients repérés (9 mois ou plus sans achat et aucune action prévue, ou rappel promis arrivé)`);

  // 4. Décider : relancer, attendre (contact récent) ou décaler (rappel promis)
  const enPause = reperes.filter((x) => x.decision.etat === "pause");
  const decales = reperes.filter((x) => x.decision.etat === "rappel");
  const aRelancer = reperes.filter((x) => x.decision.etat === "relancer");
  if (enPause.length) journal.push(`${enPause.length} en pause : échange avec le client il y a moins de 45 jours`);
  if (decales.length) journal.push(`${decales.length} décalés à la date de rappel promise par le client`);

  // Pas de doublon : un client qui a déjà une relance en attente n'en reçoit pas une deuxième
  const { data: enAttente } = await sb.from("relances").select("code").eq("statut", "a_valider");
  const dejaEnFile = new Set((enAttente ?? []).map((r) => r.code));
  const aRediger = aRelancer.filter((x) => !dejaEnFile.has(x.fiche.code));
  if (aRelancer.length > aRediger.length) journal.push(`${aRelancer.length - aRediger.length} déjà dans la file, ignorés`);

  // 5. Rédiger (adapté à ce que le client a dit) + vérifier les chiffres
  let bloquees = 0;
  const lignes = aRediger.map(({ fiche: f, decision }) => {
    const r = redigerRelance(f, decision);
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
      signaux: resumeSignaux(decision),
    };
  });
  journal.push(`${lignes.length} relances rédigées, ${bloquees} bloquées par la vérification des chiffres`);

  // 6. Agir : mettre en file de validation
  if (lignes.length) {
    const { error: e2 } = await sb.from("relances").insert(lignes);
    if (e2) throw new Error(e2.message);
  }
  journal.push("Relances placées dans la file de validation du commercial");

  await sb
    .from("agent_runs")
    .update({ nb_clients: tous.length, nb_reperes: reperes.length, journal })
    .eq("id", run.id);

  return { runId: run.id as number, journal };
}
