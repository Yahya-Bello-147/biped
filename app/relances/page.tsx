import { client } from "@/lib/donnees";
import Entete from "../entete";
import { PRIORITES, RAISONS_REJET, garderCode, garderPriorite, toutesRaisons } from "../filtres";
import { envoyerRecapAction, lancerAgentAction, rejeterRelance, validerRelance } from "../actions";
import { aSuivre, fichesEtDecisions } from "@/lib/signaux";
import { Badges, LigneSignal, versResume } from "../signaux-ui";

export const dynamic = "force-dynamic";

type Ligne = {
  id: number; code: string; score: number; raisons: string[]; statut_client: string; modele: string | null;
  objet: string | null; texte: string | null; statut: string; cree_le: string; traite_le: string | null;
  verification: { ok: boolean; inconnus: string[] } | null; hubspot_tache_id: string | null;
  signaux: Parameters<typeof Badges>[0]["s"];
};

const MODELES: Record<string, string> = {
  bilan_saison: "Bilan + prochaine édition",
  reconquete: "Reconquête après un long silence",
  petit_achat: "Élargir à plus d'équipes",
  saison: "Prochaine édition",
};

const dateHeure = (d: string) => new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });

export default async function Relances({ searchParams }: { searchParams: Promise<{ msg?: string; q?: string; priorite?: string; modele?: string; statut?: string; raison?: string; tri?: string }> }) {
  const sp = await searchParams;
  const { msg } = sp;
  const [typeMsg, ...reste] = (msg ?? "").split(":");
  const texteMsg = reste.join(":");
  const sb = client();
  const [{ data: attente }, { data: runs }, tous] = await Promise.all([
    sb.from("relances").select("*").eq("statut", "a_valider").order("score", { ascending: false }),
    sb.from("agent_runs").select("*").order("lance_le", { ascending: false }).limit(1),
    fichesEtDecisions(new Date().toISOString().slice(0, 10)),
  ]);
  // Clients que l'agent laisse tranquilles cette semaine, et pourquoi
  const attendus = tous
    .filter((x) => aSuivre(x) && x.decision.etat !== "relancer")
    .sort((a, b) => (a.decision.jusquau ?? "").localeCompare(b.decision.jusquau ?? ""));
  const dernier = runs?.[0];
  // La file suit la décision du jour : un client en pause n'y apparaît pas (il est plus bas, dans « L'agent attend »),
  // et chaque carte affiche les signaux à jour.
  const decisionDe = new Map(tous.map((x) => [x.fiche.code, x.decision]));
  const toutes = ((attente as Ligne[] | null) ?? [])
    .filter((r) => (decisionDe.get(r.code)?.etat ?? "relancer") === "relancer")
    .map((r) => {
      const d = decisionDe.get(r.code);
      return d ? { ...r, signaux: versResume(d) } : r;
    });
  const q = sp.q?.trim() || undefined;
  const tri = sp.tri === "ancien" || sp.tri === "code" ? sp.tri : "risque";
  const visibles = toutes
    .filter((r) =>
      garderCode(q, r.code) && garderPriorite(sp.priorite, r.score) &&
      (!sp.modele || r.modele === sp.modele) && (!sp.statut || r.statut_client === sp.statut) &&
      (!sp.raison || r.raisons.includes(sp.raison)),
    )
    .sort((a, b) =>
      tri === "ancien" ? a.cree_le.localeCompare(b.cree_le) || b.score - a.score
      : tri === "code" ? a.code.localeCompare(b.code)
      : b.score - a.score,
    );
  const raisons = toutesRaisons(toutes.map((r) => r.raisons));
  const filtre = Boolean(q || sp.priorite || sp.modele || sp.statut || sp.raison || tri !== "risque");
  const nbHaute = toutes.filter((r) => r.score >= 70).length;

  return (
    <main>
      <Entete actif="relances" />
      <h1>Relances à valider</h1>
      <p className="sous-titre">
        L'agent rédige, le commercial décide. Rien ne part sans validation : valider crée la tâche de relance dans
        HubSpot, rejeter l'écarte.
      </p>

      {msg ? <div className={`bandeau ${typeMsg === "erreur" ? "erreur" : "ok"}`} role="status">{texteMsg}</div> : null}

      <section className="journal">
        <div>
          <strong>Dernier passage de l'agent</strong>
          {dernier ? (
            <>
              <span className="petit"> · {dateHeure(dernier.lance_le)} · {dernier.declencheur === "cron" ? "automatique (lundi)" : "lancé à la main"}</span>
              <ol>{(dernier.journal as string[] | null)?.map((l) => <li key={l}>{l}</li>)}</ol>
            </>
          ) : (
            <p className="petit">L'agent n'a pas encore tourné.</p>
          )}
        </div>
        <div className="actions-agent">
          <form action={lancerAgentAction}>
            <button className="principal" type="submit">Lancer l'agent maintenant</button>
          </form>
          <form action={envoyerRecapAction}>
            <button type="submit">Envoyer le mail récap</button>
          </form>
          <div className="petit">Chaque lundi à 7h, l'agent tourne seul puis envoie ce mail au commercial.</div>
        </div>
      </section>

      {toutes.length > 0 && (
        <>
          <form className="filtres" method="get">
            <input type="search" name="q" placeholder="🔍 Code client (ex. C-019)" defaultValue={q ?? ""} aria-label="Rechercher un client" />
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
              {raisons.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <select name="tri" defaultValue={tri} aria-label="Trier par">
              <option value="risque">Trier : risque le plus élevé</option>
              <option value="ancien">Trier : en attente depuis le plus longtemps</option>
              <option value="code">Trier : code client</option>
            </select>
            <button className="principal" type="submit">Filtrer</button>
            {filtre && <a className="effacer" href="/relances">Effacer</a>}
            <a className="raccourci" href="/relances?priorite=haute">Priorité haute d'abord ({nbHaute})</a>
          </form>
          <p className="compte">{visibles.length} relance{visibles.length > 1 ? "s" : ""} affichée{visibles.length > 1 ? "s" : ""}{filtre ? ` sur ${toutes.length}` : ""}{tri === "risque" ? ", de la plus urgente à la moins urgente" : ""}.</p>
        </>
      )}

      {toutes.length > 0 && visibles.length === 0 && (
        <div className="tableau"><div className="vide">Aucune relance ne correspond à ces filtres. <a href="/relances">Tout afficher</a></div></div>
      )}

      {toutes.length ? (
        visibles.map((r) => {
          const bloquee = r.verification?.ok === false;
          return (
            <article key={r.id} className="carte">
              <header>
                <a className="code" href={`/clients/${r.code}`}>{r.code}</a>
                <span className={`statut ${r.statut_client}`}>{r.statut_client === "a_relancer" ? "À relancer" : r.statut_client === "suivi_normal" ? "Rappel promis" : "À reconquérir"}</span>
                <span className="petit">Risque {r.score}/100 · {MODELES[r.modele ?? ""] ?? r.modele}</span>
                {bloquee ? (
                  <span className="statut a_reconquerir">Bloquée : chiffre non vérifié ({r.verification?.inconnus.join(", ")})</span>
                ) : (
                  <span className="statut suivi_normal">Chiffres vérifiés</span>
                )}
                <Badges s={r.signaux} />
              </header>
              <div className="raisons">{r.raisons.map((x) => <span key={x}>{x}</span>)}</div>
              <LigneSignal s={r.signaux} />
              <form>
                <input type="hidden" name="id" value={r.id} />
                <label className="petit" htmlFor={`o${r.id}`}>Objet</label>
                <input id={`o${r.id}`} name="objet" defaultValue={r.objet ?? ""} />
                <label className="petit" htmlFor={`t${r.id}`}>Message (modifiable avant validation)</label>
                <textarea id={`t${r.id}`} name="texte" rows={10} defaultValue={r.texte ?? ""} />
                <div className="boutons">
                  <button className="principal" formAction={validerRelance} disabled={bloquee}>Valider et créer la tâche</button>
                  <span className="rejet">
                    <select name="raison_rejet" defaultValue="" aria-label="Raison du rejet">
                      <option value="">Raison si rejet…</option>
                      {RAISONS_REJET.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                    <button formAction={rejeterRelance}>Rejeter</button>
                  </span>
                </div>
              </form>
            </article>
          );
        })
      ) : (
        <div className="tableau"><div className="vide">Aucune relance en attente. Lance l'agent pour en préparer.</div></div>
      )}

      {attendus.length > 0 && (
        <>
          <h2>L'agent attend, sans rien envoyer ({attendus.length})</h2>
          <p className="petit">Ces clients sont dans la fenêtre de relance, mais l'agent a lu leurs derniers échanges : Pierre leur a parlé il y a moins de 45 jours, ou ils ont promis de revenir à une date. L'agent reprend la main tout seul à la date indiquée.</p>
          {attendus.map(({ fiche: f, decision: d }) => (
            <div key={f.code} className={`attente-carte ${d.etat}`}>
              <div>
                <a className="code" href={`/clients/${f.code}`}>{f.code}</a>{" "}
                <Badges s={versResume(d)} />
                <LigneSignal s={versResume(d)} />
              </div>
              <a className="bouton" href={`/clients/${f.code}`}>Voir la fiche</a>
            </div>
          ))}
        </>
      )}

      <p className="note">Les relances déjà validées ou rejetées sont dans l'onglet <a href="/historique">Historique</a>.</p>
    </main>
  );
}
