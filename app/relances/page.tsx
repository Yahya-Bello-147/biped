import { client } from "@/lib/donnees";
import Entete from "../entete";
import { PRIORITES, garderCode, garderPriorite, toutesRaisons } from "../filtres";
import { lancerAgentAction, rejeterRelance, validerRelance } from "../actions";

export const dynamic = "force-dynamic";

type Ligne = {
  id: number; code: string; score: number; raisons: string[]; statut_client: string; modele: string | null;
  objet: string | null; texte: string | null; statut: string; cree_le: string; traite_le: string | null;
  verification: { ok: boolean; inconnus: string[] } | null; hubspot_tache_id: string | null;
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
  const [{ data: attente }, { data: traitees }, { data: runs }] = await Promise.all([
    sb.from("relances").select("*").eq("statut", "a_valider").order("score", { ascending: false }),
    sb.from("relances").select("*").neq("statut", "a_valider").order("traite_le", { ascending: false }).limit(20),
    sb.from("agent_runs").select("*").order("lance_le", { ascending: false }).limit(1),
  ]);
  const dernier = runs?.[0];
  const toutes = (attente as Ligne[] | null) ?? [];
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
        <form action={lancerAgentAction}>
          <button className="principal" type="submit">Lancer l'agent maintenant</button>
          <div className="petit">Il tourne aussi seul chaque lundi à 7h.</div>
        </form>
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
                <span className="code">{r.code}</span>
                <span className={`statut ${r.statut_client}`}>{r.statut_client === "a_relancer" ? "À relancer" : "À reconquérir"}</span>
                <span className="petit">Risque {r.score}/100 · {MODELES[r.modele ?? ""] ?? r.modele}</span>
                {bloquee ? (
                  <span className="statut a_reconquerir">Bloquée : chiffre non vérifié ({r.verification?.inconnus.join(", ")})</span>
                ) : (
                  <span className="statut suivi_normal">Chiffres vérifiés</span>
                )}
              </header>
              <div className="raisons">{r.raisons.map((x) => <span key={x}>{x}</span>)}</div>
              <form>
                <input type="hidden" name="id" value={r.id} />
                <label className="petit" htmlFor={`o${r.id}`}>Objet</label>
                <input id={`o${r.id}`} name="objet" defaultValue={r.objet ?? ""} />
                <label className="petit" htmlFor={`t${r.id}`}>Message (modifiable avant validation)</label>
                <textarea id={`t${r.id}`} name="texte" rows={10} defaultValue={r.texte ?? ""} />
                <div className="boutons">
                  <button className="principal" formAction={validerRelance} disabled={bloquee}>Valider et créer la tâche</button>
                  <button formAction={rejeterRelance}>Rejeter</button>
                </div>
              </form>
            </article>
          );
        })
      ) : (
        <div className="tableau"><div className="vide">Aucune relance en attente. Lance l'agent pour en préparer.</div></div>
      )}

      {(traitees as Ligne[] | null)?.length ? (
        <>
          <h2>Déjà traitées</h2>
          <div className="tableau">
            <table>
              <thead><tr><th>Client</th><th>Décision</th><th>Le</th><th>Tâche HubSpot</th><th>Objet</th></tr></thead>
              <tbody>
                {(traitees as Ligne[]).map((r) => (
                  <tr key={r.id}>
                    <td className="code">{r.code}</td>
                    <td><span className={`statut ${r.statut === "validee" ? "suivi_normal" : "a_reconquerir"}`}>{r.statut === "validee" ? "Validée" : "Rejetée"}</span></td>
                    <td className="num">{r.traite_le ? dateHeure(r.traite_le) : ""}</td>
                    <td className="petit">{r.hubspot_tache_id ? `créée (${r.hubspot_tache_id})` : r.statut === "validee" ? "HubSpot non branché" : ""}</td>
                    <td>{r.objet}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </main>
  );
}
