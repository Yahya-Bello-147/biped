import "server-only";
import { client, vecuParCode } from "./donnees";
import { redigerRelance, verifierChiffres } from "./relances";
import { aSuivre, fichesEtDecisions, resumeSignaux } from "./signaux";

export const DEJA_TRAITE_JOURS = 45;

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

  // Une réponse à une demande de proposition (préparée par Rebond en lisant sa boîte) n'est jamais touchée ici.
  const { data: toutesEnAttente } = await sb.from("relances").select("id, code, modele").eq("statut", "a_valider");
  const codesProposition = new Set((toutesEnAttente ?? []).filter((r) => r.modele === "proposition").map((r) => r.code as string));
  const enAttente = (toutesEnAttente ?? []).filter((r) => r.modele !== "proposition");

  // 4. Décider : relancer, attendre (contact récent) ou décaler (rappel promis)
  const enPause = reperes.filter((x) => x.decision.etat === "pause");
  const decales = reperes.filter((x) => x.decision.etat === "rappel");
  // Un client dont la relance vient d'être validée ou rejetée par le commercial n'est pas reproposé avant 45 jours
  const depuis = new Date(Date.now() - DEJA_TRAITE_JOURS * 86_400_000).toISOString();
  const { data: traitees } = await sb.from("relances").select("code").in("statut", ["validee", "rejetee"]).gte("traite_le", depuis);
  const dejaTraites = new Set((traitees ?? []).map((r) => r.code as string));
  const aRelancer = reperes.filter((x) => x.decision.etat === "relancer" && !codesProposition.has(x.fiche.code) && !dejaTraites.has(x.fiche.code));
  const ecartes = reperes.filter((x) => x.decision.etat === "relancer" && dejaTraites.has(x.fiche.code)).length;
  if (ecartes) journal.push(`${ecartes} déjà validés ou rejetés il y a moins de ${DEJA_TRAITE_JOURS} jours : pas reproposés`);
  if (enPause.length) journal.push(`${enPause.length} en pause : échange avec le client il y a moins de 45 jours`);
  if (decales.length) journal.push(`${decales.length} décalés à la date de rappel promise par le client`);

  // Les relances encore en attente sont remises à jour : un client passé en pause sort de la file,
  // les autres sont réécrites avec les derniers signaux (elles n'ont pas encore été validées).
  const idParCode = new Map((enAttente ?? []).map((r) => [r.code as string, r.id as number]));
  const codesRelancer = new Set(aRelancer.map((x) => x.fiche.code));
  const aRetirer = (enAttente ?? []).filter((r) => !codesRelancer.has(r.code)).map((r) => r.id as number);
  if (aRetirer.length) {
    const { error } = await sb.from("relances").delete().in("id", aRetirer);
    if (error) throw new Error(error.message);
    journal.push(`${aRetirer.length} relances retirées de la file : client en pause, rappel décalé ou plus à suivre`);
  }

  // 5. Rédiger (adapté à ce que le client a dit) + vérifier les chiffres
  let bloquees = 0;
  const vecu = await vecuParCode().catch(() => new Map());
  const preparer = ({ fiche: f, decision }: (typeof aRelancer)[number]) => {
    const v = vecu.get(f.code) ?? null;
    const r = redigerRelance(f, decision, v);
    const verification = verifierChiffres(r, f, v);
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
  };
  const lignes = aRelancer.filter((x) => !idParCode.has(x.fiche.code)).map(preparer);
  const majs = aRelancer.filter((x) => idParCode.has(x.fiche.code)).map((x) => ({ id: idParCode.get(x.fiche.code)!, ...preparer(x) }));
  for (const m of majs) {
    const { id, ...champs } = m;
    const { error } = await sb.from("relances").update(champs).eq("id", id);
    if (error) throw new Error(error.message);
  }
  if (majs.length) journal.push(`${majs.length} relances déjà dans la file, mises à jour avec les derniers signaux`);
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
