import { client } from "@/lib/donnees";
import Entete from "../entete";
import { RAISONS_REJET, garderCode } from "../filtres";

export const dynamic = "force-dynamic";

type Ligne = {
  id: number; code: string; score: number; statut_client: string; modele: string | null; objet: string | null;
  statut: string; traite_le: string | null; hubspot_tache_id: string | null; raison_rejet: string | null;
  resultat: string | null; resultat_rappel: string | null; resultat_raison: string | null;
};

const MODELES: Record<string, string> = {
  proposition: "Demande une proposition",
  bilan_saison: "Bilan + prochaine édition",
  reconquete: "Reconquête après un long silence",
  petit_achat: "Élargir à plus d'équipes",
  saison: "Prochaine édition",
};

const dateHeure = (d: string) => new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });

export default async function Historique({ searchParams }: { searchParams: Promise<{ q?: string; decision?: string; raison?: string }> }) {
  const sp = await searchParams;
  const { data } = await client().from("relances").select("*").neq("statut", "a_valider").order("traite_le", { ascending: false }).limit(500);
  const toutes = (data as Ligne[] | null) ?? [];
  const q = sp.q?.trim() || undefined;
  const decision = sp.decision === "validee" || sp.decision === "rejetee" ? sp.decision : undefined;
  const liste = toutes.filter((r) => garderCode(q, r.code) && (!decision || r.statut === decision) && (!sp.raison || r.raison_rejet === sp.raison));
  const rejets = toutes.filter((r) => r.statut === "rejetee");
  const parRaison = [...RAISONS_REJET, null].map((x) => ({ raison: x ?? "Non précisée", n: rejets.filter((r) => (r.raison_rejet ?? null) === x).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const nbValidees = toutes.filter((r) => r.statut === "validee").length;
  const filtre = Boolean(q || decision || sp.raison);

  return (
    <main>
      <Entete actif="historique" />
      <h1>Historique des relances</h1>
      <p className="sous-titre">Toutes les relances déjà traitées par le commercial : validées (tâche créée dans HubSpot) ou rejetées.</p>

      <section className="kpis">
        <div className="kpi"><div className="v">{toutes.length}</div><div className="l">relances traitées</div></div>
        <div className="kpi"><div className="v">{nbValidees}</div><div className="l">validées, tâche HubSpot créée</div></div>
        <div className="kpi"><div className="v">{toutes.length - nbValidees}</div><div className="l">rejetées</div></div>
      </section>

      {parRaison.length > 0 && (
        <div className="bloc-raisons">
          <strong>Pourquoi les relances sont rejetées</strong>
          <div className="raisons" style={{ marginTop: 8 }}>
            {parRaison.map((x) => <span key={x.raison}>{x.raison} : {x.n}</span>)}
          </div>
        </div>
      )}

      <form className="filtres" method="get">
        <input type="search" name="q" placeholder="🔍 Code client (ex. C-019)" defaultValue={q ?? ""} aria-label="Rechercher un client" />
        <select name="decision" defaultValue={decision ?? ""} aria-label="Décision">
          <option value="">Validées et rejetées</option>
          <option value="validee">Validées seulement</option>
          <option value="rejetee">Rejetées seulement</option>
        </select>
        <select name="raison" defaultValue={sp.raison ?? ""} aria-label="Raison du rejet">
          <option value="">Toutes les raisons de rejet</option>
          {RAISONS_REJET.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <button className="principal" type="submit">Filtrer</button>
        {filtre && <a className="effacer" href="/historique">Effacer</a>}
      </form>
      <p className="compte">{liste.length} relance{liste.length > 1 ? "s" : ""}{filtre ? ` sur ${toutes.length}` : ""}, la plus récente en premier.</p>

      <div className="tableau">
        {liste.length === 0 ? (
          <div className="vide">{toutes.length ? "Aucune relance ne correspond à ces filtres." : "Aucune relance traitée pour l'instant."}</div>
        ) : (
          <table>
            <thead><tr><th>Client</th><th>Décision</th><th>Le</th><th>Risque</th><th>Type de relance</th><th>Raison du rejet</th><th>Réponse du client</th><th>Tâche HubSpot</th><th>Objet</th></tr></thead>
            <tbody>
              {liste.map((r) => (
                <tr key={r.id}>
                  <td className="code">{r.code}</td>
                  <td><span className={`statut ${r.statut === "validee" ? "suivi_normal" : "a_reconquerir"}`}>{r.statut === "validee" ? "Validée" : "Rejetée"}</span></td>
                  <td className="num">{r.traite_le ? dateHeure(r.traite_le) : ""}</td>
                  <td className="num">{r.score}/100</td>
                  <td className="petit">{MODELES[r.modele ?? ""] ?? r.modele}</td>
                  <td className="petit">{r.statut === "rejetee" ? (r.raison_rejet ?? "Non précisée") : ""}</td>
                  <td className="petit">{r.statut !== "validee" ? "" : !r.resultat ? "pas encore notée"
                    : r.resultat === "rachat" ? <span className="badge vert">A racheté</span>
                    : r.resultat === "interesse" ? <span className="badge">Intéressé{r.resultat_rappel ? `, rappel le ${new Date(r.resultat_rappel + "T00:00:00").toLocaleDateString("fr-FR")}` : ""}</span>
                    : r.resultat === "refus" ? <span className="badge rouge">Refus{r.resultat_raison ? ` (${r.resultat_raison})` : ""}</span>
                    : <span className="badge gris">Pas de réponse</span>}</td>
                  <td className="petit">{r.hubspot_tache_id ? `créée (${r.hubspot_tache_id})` : r.statut === "validee" ? "HubSpot non branché" : ""}</td>
                  <td>{r.objet}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
