import { client } from "@/lib/donnees";
import { DELAI_RESULTAT, aSuivre, fichesEtDecisions } from "@/lib/signaux";
import { anniversaires, IDEAL_MIN } from "@/lib/anniversaires";
import Entete from "./entete";
import { PRIORITES, RAISONS_REFUS, RAISONS_REJET, garderCode, garderPriorite, toutesRaisons } from "./filtres";
import { envoyerRecapAction, lancerAgentAction, noterResultat, preparerRelanceAnniversaire, rejeterRelance, validerRelance } from "./actions";
import { Badges, LigneSignal, versResume } from "./signaux-ui";

export const dynamic = "force-dynamic";

// « Cette semaine » : tout le travail du lundi sur une page. 3 compteurs cliquables, une ligne par client.

type Ligne = {
  id: number; code: string; score: number; raisons: string[]; statut_client: string; modele: string | null;
  objet: string | null; texte: string | null; cree_le: string;
  verification: { ok: boolean; inconnus: string[] } | null;
  signaux: Parameters<typeof Badges>[0]["s"];
};

const MODELES: Record<string, string> = {
  bilan_saison: "Bilan + prochaine édition",
  reconquete: "Reconquête",
  petit_achat: "Élargir à plus d'équipes",
  saison: "Prochaine édition",
};
const LISTES = ["valider", "resultats", "attend", "anniv"] as const;

type Liste = (typeof LISTES)[number];

const dateHeure = (d: string) => new Date(d).toLocaleString("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const date = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
const semaines = (j: number) => (j < 7 ? `${j} j` : `${Math.round(j / 7)} sem.`);
// Raison courte pour la ligne : « aucune action prévue » est vrai pour toute la file, on ne le répète pas.
const raisonsCourtes = (raisons: string[]) =>
  raisons.filter((x) => !x.startsWith("Aucune action prévue")).slice(0, 2).map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join(", ");
const niveau = (s: number) => (s >= 70 ? "r1" : s >= 40 ? "r2" : "r3");

export default async function CetteSemaine({
  searchParams,
}: {
  searchParams: Promise<{ liste?: string; msg?: string; q?: string; priorite?: string; modele?: string; statut?: string; raison?: string; ouvrir?: string }>;
}) {
  const sp = await searchParams;
  const liste: Liste = LISTES.includes(sp.liste as Liste) ? (sp.liste as Liste) : "valider";
  const [typeMsg, ...reste] = (sp.msg ?? "").split(":");
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const sb = client();
  const [{ data: attente }, { data: validees }, { data: runs }, tous, annivs] = await Promise.all([
    sb.from("relances").select("*").eq("statut", "a_valider").order("score", { ascending: false }),
    sb.from("relances").select("id, code, modele, traite_le, resultat").eq("statut", "validee").order("traite_le", { ascending: true }),
    sb.from("agent_runs").select("*").order("lance_le", { ascending: false }).limit(1),
    fichesEtDecisions(aujourdhui),
    anniversaires(aujourdhui).catch(() => []),
  ]);

  // La file suit la décision du jour : un client en pause n'y est pas, il est dans « L'agent attend ».
  const decisionDe = new Map(tous.map((x) => [x.fiche.code, x.decision]));
  const relances = ((attente as Ligne[] | null) ?? [])
    .filter((r) => (decisionDe.get(r.code)?.etat ?? "relancer") === "relancer")
    .map((r) => { const d = decisionDe.get(r.code); return d ? { ...r, signaux: versResume(d) } : r; });
  const attendus = tous
    .filter((x) => aSuivre(x) && x.decision.etat !== "relancer")
    .sort((a, b) => (a.decision.jusquau ?? "").localeCompare(b.decision.jusquau ?? ""));
  const annivMaintenant = annivs.filter((a) => a.groupe === "maintenant");
  const nbHaute = relances.filter((r) => r.score >= 70).length;
  // Résultats : relances validées il y a 7 jours ou plus dont on ne connaît pas encore la réponse
  const limite = new Date(Date.now() - DELAI_RESULTAT * 86400000).toISOString();
  const envoyees = validees ?? [];
  const aNoter = envoyees.filter((r) => !r.resultat && r.traite_le && r.traite_le <= limite);
  const montantDe = new Map(tous.map((x) => [x.fiche.code, Number(x.fiche.dernier_montant) || 0]));
  const revenus = [...new Set(envoyees.filter((r) => r.resultat === "rachat").map((r) => r.code as string))];
  const compte = (k: string) => envoyees.filter((r) => r.resultat === k).length;
  const dernier = runs?.[0];

  const q = sp.q?.trim() || undefined;
  const visibles = relances.filter((r) =>
    garderCode(q, r.code) && garderPriorite(sp.priorite, r.score) &&
    (!sp.modele || r.modele === sp.modele) && (!sp.statut || r.statut_client === sp.statut) &&
    (!sp.raison || r.raisons.includes(sp.raison)),
  ).sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  const filtre = Boolean(q || sp.priorite || sp.modele || sp.statut || sp.raison);
  const plusDeFiltres = Boolean(sp.modele || sp.statut || sp.raison);

  const tuiles: { id: Liste; v: number; l: string; s: string }[] = [
    { id: "valider", v: relances.length, l: "À valider", s: nbHaute ? `relances prêtes, ${nbHaute} en priorité haute` : "relances prêtes" },
    { id: "resultats", v: aNoter.length, l: "Résultat à noter", s: `relances validées il y a ${DELAI_RESULTAT} jours ou plus` },
    { id: "attend", v: attendus.length, l: "L'agent attend", s: "contact récent ou rappel promis" },
    { id: "anniv", v: annivMaintenant.length, l: "Anniversaires proches", s: "dans 8 semaines ou moins" },
  ];

  return (
    <main>
      <Entete actif="semaine" />
      <h1>Cette semaine</h1>

      {sp.msg ? <div className={`bandeau ${typeMsg === "erreur" ? "erreur" : "ok"}`} role="status">{reste.join(":")}</div> : null}

      <section className="agent-bande">
        <div>
          {dernier ? (
            <>L'agent est passé <b>{dateHeure(dernier.lance_le)}</b>{dernier.declencheur === "cron" ? " (automatique)" : ""} : {dernier.nb_reperes ?? "?"} clients regardés, {relances.length} relances prêtes, {attendus.length} laissés tranquilles.</>
          ) : (
            <>L'agent n'a pas encore tourné.</>
          )}
          {dernier?.journal?.length ? (
            <details className="journal-court"><summary>Détail du passage</summary><ol>{(dernier.journal as string[]).map((l) => <li key={l}>{l}</li>)}</ol></details>
          ) : null}
        </div>
        <div className="agent-boutons">
          <form action={lancerAgentAction}><button type="submit" className="lien">Relancer l'agent ↻</button></form>
          <form action={envoyerRecapAction}><button type="submit" className="lien">Envoyer le mail</button></form>
        </div>
      </section>

      {envoyees.length > 0 && (
        <section className="impact">
          <span className="v">{revenus.length}</span>
          <span>
            <b>client{revenus.length > 1 ? "s" : ""} revenu{revenus.length > 1 ? "s" : ""} grâce à Rebond</b>
            {revenus.length ? ` · environ ${new Intl.NumberFormat("fr-FR").format(revenus.reduce((t, c) => t + (montantDe.get(c) ?? 0), 0))} € (montant de leur dernier challenge)` : ""}
            {" "}· {envoyees.length} relance{envoyees.length > 1 ? "s" : ""} validée{envoyees.length > 1 ? "s" : ""}, {compte("rachat")} rachat{compte("rachat") > 1 ? "s" : ""}, {compte("interesse")} intéressé{compte("interesse") > 1 ? "s" : ""}, {compte("refus")} refus, {compte("sans_reponse")} sans réponse
          </span>
        </section>
      )}

      <nav className="tuiles" aria-label="Listes de la semaine">
        {tuiles.map((t) => (
          <a key={t.id} href={`/?liste=${t.id}`} className={`tuile ${liste === t.id ? "on" : ""}`} aria-current={liste === t.id ? "page" : undefined}>
            <span className="v">{t.v}</span><span className="l">{t.l}</span><span className="s">{t.s}</span>
          </a>
        ))}
      </nav>

      {liste === "valider" && (
        <>
          <form className="outils" method="get">
            <input type="search" name="q" placeholder="🔍 Code client (ex. C-019)" defaultValue={q ?? ""} aria-label="Rechercher un client" />
            <a className={`chip ${sp.priorite === "haute" ? "on" : ""}`} href={sp.priorite === "haute" ? "/" : "/?priorite=haute"}>Priorité haute ({nbHaute})</a>
            <details className="plus" open={plusDeFiltres}>
              <summary className="chip">Plus de filtres ▾</summary>
              <div className="plus-corps">
                <select name="priorite" defaultValue={sp.priorite ?? ""} aria-label="Priorité">
                  <option value="">Toutes les priorités</option>
                  {PRIORITES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
                <select name="statut" defaultValue={sp.statut ?? ""} aria-label="Statut">
                  <option value="">À relancer et à reconquérir</option>
                  <option value="a_relancer">À relancer (9-12 mois)</option>
                  <option value="a_reconquerir">À reconquérir (+12 mois)</option>
                </select>
                <select name="modele" defaultValue={sp.modele ?? ""} aria-label="Type de relance">
                  <option value="">Tous les types de relance</option>
                  {Object.entries(MODELES).map(([id, l]) => <option key={id} value={id}>{l}</option>)}
                </select>
                <select name="raison" defaultValue={sp.raison ?? ""} aria-label="Raison">
                  <option value="">Toutes les raisons</option>
                  {toutesRaisons(relances.map((r) => r.raisons)).map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
            </details>
            <button className="principal" type="submit">OK</button>
            {filtre && <a className="effacer" href="/">Effacer</a>}
          </form>
          {filtre && <p className="compte">{visibles.length} sur {relances.length}</p>}

          {visibles.length === 0 ? (
            <div className="tableau"><div className="vide">{relances.length ? <>Aucune relance ne correspond. <a href="/">Tout afficher</a></> : "Aucune relance à valider. L'agent repasse lundi à 7h."}</div></div>
          ) : visibles.map((r) => {
            const bloquee = r.verification?.ok === false;
            return (
              <details key={r.id} className="ligne" open={sp.ouvrir === r.code || (q !== undefined && visibles.length === 1)}>
                <summary>
                  <a className="code" href={`/clients/${r.code}`}>{r.code}</a>
                  <span className={`risque ${niveau(r.score)}`} title="Risque de départ sur 100">{r.score}</span>
                  <span className="pourquoi">
                    <b>{MODELES[r.modele ?? ""] ?? "Relance"}</b>{raisonsCourtes(r.raisons) ? ` · ${raisonsCourtes(r.raisons)}` : ""}{" "}
                    <Badges s={r.signaux} />
                  </span>
                  <span className="acts">
                    {bloquee
                      ? <span className="badge rouge">Chiffre à vérifier</span>
                      : <button className="principal" type="submit" form={`v${r.id}`}>✓ Valider</button>}
                    <span className="voir">Voir ▾</span>
                  </span>
                </summary>
                <form id={`v${r.id}`} action={validerRelance}><input type="hidden" name="id" value={r.id} /></form>
                <div className="panneau">
                  <LigneSignal s={r.signaux} />
                  <form className="message">
                    <input type="hidden" name="id" value={r.id} />
                    <label className="petit" htmlFor={`o${r.id}`}>Objet</label>
                    <input id={`o${r.id}`} name="objet" defaultValue={r.objet ?? ""} />
                    <label className="petit" htmlFor={`t${r.id}`}>Message (modifiable avant validation)</label>
                    <textarea id={`t${r.id}`} name="texte" rows={9} defaultValue={r.texte ?? ""} />
                    {bloquee && <div className="badge rouge">Bloquée : chiffre non vérifié ({r.verification?.inconnus.join(", ")})</div>}
                    <div className="boutons">
                      <button className="principal" formAction={validerRelance} disabled={bloquee}>✓ Valider et créer la tâche HubSpot</button>
                      <span className="rejet">
                        <select name="raison_rejet" defaultValue="" aria-label="Raison du rejet">
                          <option value="">Raison du rejet…</option>
                          {RAISONS_REJET.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                        <button formAction={rejeterRelance}>✕ Rejeter</button>
                      </span>
                      <a className="petit" href={`/clients/${r.code}`}>Fiche client →</a>
                    </div>
                  </form>
                </div>
              </details>
            );
          })}
        </>
      )}

      {liste === "resultats" && (
        <>
          <p className="aide">Le client a répondu ? Un clic suffit, Rebond s'adapte tout seul. Sans réponse, Rebond prépare une 2e relance plus courte dans 3 semaines, puis s'arrête.</p>
          {aNoter.length === 0 ? <div className="tableau"><div className="vide">Aucun résultat à noter. Les relances validées apparaissent ici {DELAI_RESULTAT} jours après.</div></div>
            : aNoter.map((r) => (
              <div key={r.id} className="ligne resultat">
                <a className="code" href={`/clients/${r.code}`}>{r.code}</a>
                <span className="pourquoi"><b>Relance validée le {new Date(r.traite_le).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</b> · {MODELES[r.modele ?? ""] ?? "Relance"}</span>
                <span className="choix">
                  <form action={noterResultat}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="resultat" value="rachat" />
                    <button className="res ok" type="submit">✓ A racheté</button></form>
                  <details className="res-plus">
                    <summary className="res int">↻ Intéressé</summary>
                    <form action={noterResultat} className="res-boite">
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="resultat" value="interesse" />
                      <label>Rappeler le client le <input type="date" name="rappel" required min={aujourdhui} /></label>
                      <button className="principal" type="submit">Enregistrer</button>
                      <span className="petit">Rebond le remet dans « À valider » une semaine avant.</span>
                    </form>
                  </details>
                  <details className="res-plus">
                    <summary className="res no">✕ Refus</summary>
                    <form action={noterResultat} className="res-boite">
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="resultat" value="refus" />
                      <select name="raison" required defaultValue="" aria-label="Raison du refus">
                        <option value="" disabled>Raison du refus…</option>
                        {RAISONS_REFUS.map((x) => <option key={x} value={x}>{x}</option>)}
                      </select>
                      <button className="principal" type="submit">Enregistrer</button>
                      <span className="petit">Pas de relance avant 6 mois.</span>
                    </form>
                  </details>
                  <form action={noterResultat}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="resultat" value="sans_reponse" />
                    <button className="res nr" type="submit">Pas de réponse</button></form>
                </span>
              </div>
            ))}
        </>
      )}

      {liste === "attend" && (
        <>
          <p className="aide">Rien à faire ici : l'agent reprend la main seul à la date indiquée. Un clic sur le code ouvre la fiche.</p>
          {attendus.length === 0 ? <div className="tableau"><div className="vide">Aucun client en attente.</div></div>
            : attendus.map(({ fiche: f, decision: d }) => (
              <div key={f.code} className="ligne simple">
                <a className="code" href={`/clients/${f.code}`}>{f.code}</a>
                <span className="pourquoi">
                  {d.etat === "pause" && d.dernierEchange && d.explication.startsWith("Dernier échange")
                    ? `${d.dernierEchange.source === "relance" ? "Relance envoyée" : "Dernier échange"} le ${date(d.dernierEchange.date)} (il y a ${d.joursDepuisEchange} jours)`
                    : d.etat === "rappel" ? "Le client a demandé qu'on le rappelle à cette date" : d.explication}{" "}
                  <Badges s={{ ...versResume(d), etat: "relancer" }} />
                </span>
                <span className="quand"><span className={`badge ${d.etat === "rappel" ? "vert" : "gris"}`}>{d.etat === "rappel" ? "Rappel promis" : "En pause"}</span> {d.etat === "rappel" ? "relance le" : "reprend le"} <b>{d.jusquau ? date(d.jusquau) : "?"}</b></span>
              </div>
            ))}
        </>
      )}

      {liste === "anniv" && (
        <>
          <p className="aide">Un an après le dernier challenge, le client prépare son budget : c'est le moment de lui reproposer. L'agent prévient 6 à 8 semaines avant.</p>
          {annivMaintenant.length === 0 ? <div className="tableau"><div className="vide">Aucun anniversaire dans les 8 prochaines semaines sans action prévue.</div></div>
            : annivMaintenant.map((a) => (
              <div key={a.fiche.code} className="ligne simple">
                <a className="code" href={`/clients/${a.fiche.code}`}>{a.fiche.code}</a>
                <span className="pourquoi">
                  <span className={`badge ${a.jours < IDEAL_MIN ? "rouge" : "orange"}`}>dans {semaines(a.jours)} ({date(a.anniversaire)})</span>{" "}
                  Dernier challenge : {a.fiche.derniere_saison ?? a.fiche.derniere_offre} · {new Intl.NumberFormat("fr-FR").format(Number(a.fiche.dernier_montant))} €
                </span>
                <span className="quand">
                  {a.relance?.statut === "a_valider" ? (
                    <a className="bouton" href={`/?q=${a.fiche.code}&ouvrir=${a.fiche.code}`}>Voir la relance prête</a>
                  ) : (
                    <form action={preparerRelanceAnniversaire}>
                      <input type="hidden" name="code" value={a.fiche.code} />
                      <button className="principal" type="submit">Préparer la relance</button>
                    </form>
                  )}
                </span>
              </div>
            ))}
        </>
      )}

      <p className="note">L'agent n'envoie rien tout seul : chaque relance est validée ici. Codes pseudonymisés, les noms restent dans HubSpot.</p>
    </main>
  );
}
