import type { Fiche } from "@/lib/donnees";
import { aSuivre, fichesEtDecisions, type FicheDecision } from "@/lib/signaux";
import { Badges, versResume } from "../signaux-ui";
import Entete from "../entete";
import { PRIORITES, garderCode, garderPriorite, toutesRaisons } from "../filtres";

export const dynamic = "force-dynamic";

const LIBELLE_STATUT: Record<Fiche["statut_client"], string> = {
  a_relancer: "À relancer (9-12 mois)",
  a_reconquerir: "À reconquérir (+12 mois)",
  suivi_normal: "Suivi normal",
};

const VUES = [
  { id: "a_traiter", label: "À traiter cette semaine" },
  { id: "a_relancer", label: "À relancer" },
  { id: "a_reconquerir", label: "À reconquérir" },
  { id: "tous", label: "Tous les clients" },
] as const;

const euros = (n: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(n) + " €";
const date = (d: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("fr-FR") : "aucun");
const mois = (j: number) => Math.round(j / 30.4);

// À traiter cette semaine : repéré par l'agent et pas mis en attente par un signal (contact récent, rappel promis)
const aTraiter = (x: FicheDecision) => aSuivre(x) && x.decision.etat === "relancer";

export default async function TousLesClients({
  searchParams,
}: {
  searchParams: Promise<{ vue?: string; date?: string; q?: string; priorite?: string; raison?: string; tri?: string }>;
}) {
  const sp = await searchParams;
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const dateRef = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : aujourdhui;
  const vue = VUES.some((v) => v.id === sp.vue) ? sp.vue! : "a_traiter";

  const tous = await fichesEtDecisions(dateRef);
  const fiches = tous.map((x) => x.fiche);
  const decisions = new Map(tous.map((x) => [x.fiche.code, x.decision]));
  const reperes = tous.filter(aTraiter).map((x) => x.fiche);
  const enAttente = tous.filter((x) => aSuivre(x) && x.decision.etat !== "relancer").length;
  const dansVue = tous.filter((x) =>
    vue === "a_traiter" ? aTraiter(x) : vue === "tous" ? true : x.fiche.statut_client === vue,
  ).map((x) => x.fiche);
  const q = sp.q?.trim() || undefined;
  const tri = sp.tri === "montant" || sp.tri === "anciennete" ? sp.tri : "risque";
  const liste = dansVue
    .filter((f) => garderCode(q, f.code) && garderPriorite(sp.priorite, f.score) && (!sp.raison || f.raisons.includes(sp.raison)))
    .sort((a, b) =>
      tri === "montant" ? Number(b.montant_total) - Number(a.montant_total) || b.score - a.score
      : tri === "anciennete" ? b.jours_depuis_achat - a.jours_depuis_achat
      : b.score - a.score || b.jours_depuis_achat - a.jours_depuis_achat,
    );
  const raisons = toutesRaisons(dansVue.map((f) => f.raisons));
  const filtre = Boolean(q || sp.priorite || sp.raison || tri !== "risque");

  const lien = (v: string) => `/clients?vue=${v}${dateRef !== aujourdhui ? `&date=${dateRef}` : ""}`;

  return (
    <main>
      <Entete actif="clients" />
      <h1>Tous les clients</h1>
      <p className="sous-titre">
        Situation au {date(dateRef)}. L'agent repère les clients dont le dernier achat date de 9 mois ou plus et
        qui n'ont aucune action prévue, puis les classe par risque de départ.
      </p>

      <section className="kpis">
        <div className="kpi"><div className="v">{fiches.length}</div><div className="l">clients suivis</div></div>
        <div className="kpi"><div className="v">{reperes.length}</div><div className="l">à traiter cette semaine{enAttente ? ` (${enAttente} autres en attente : contact récent ou rappel promis)` : ""}</div></div>
        <div className="kpi"><div className="v">{fiches.filter((f) => f.statut_client === "a_relancer").length}</div><div className="l">dans la fenêtre de relance (9-12 mois)</div></div>
        <div className="kpi"><div className="v">{euros(reperes.reduce((s, f) => s + Number(f.montant_total), 0))}</div><div className="l">de chiffre d'affaires passé à sauver</div></div>
      </section>

      <div className="barre">
        <nav className="onglets">
          {VUES.map((v) => (
            <a key={v.id} href={lien(v.id)} className={v.id === vue ? "actif" : ""}>{v.label}</a>
          ))}
        </nav>
        <form className="date" method="get">
          <input type="hidden" name="vue" value={vue} />
          <label htmlFor="date">Voir l'agent au</label>
          <input id="date" type="date" name="date" defaultValue={dateRef} />
          <button type="submit">Relancer</button>
        </form>
      </div>

      <form className="filtres" method="get">
        <input type="hidden" name="vue" value={vue} />
        {dateRef !== aujourdhui && <input type="hidden" name="date" value={dateRef} />}
        <input type="search" name="q" placeholder="🔍 Code client (ex. C-019)" defaultValue={q ?? ""} aria-label="Rechercher un client" />
        <select name="priorite" defaultValue={sp.priorite ?? ""} aria-label="Priorité">
          <option value="">Toutes les priorités</option>
          {PRIORITES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <select name="raison" defaultValue={sp.raison ?? ""} aria-label="Raison">
          <option value="">Toutes les raisons</option>
          {raisons.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select name="tri" defaultValue={tri} aria-label="Trier par">
          <option value="risque">Trier : risque le plus élevé</option>
          <option value="montant">Trier : plus gros chiffre d'affaires</option>
          <option value="anciennete">Trier : dernier achat le plus ancien</option>
        </select>
        <button className="principal" type="submit">Filtrer</button>
        {filtre && <a className="effacer" href={lien(vue)}>Effacer</a>}
      </form>
      <p className="compte">{liste.length} client{liste.length > 1 ? "s" : ""} affiché{liste.length > 1 ? "s" : ""}{filtre ? ` sur ${dansVue.length}` : ""}</p>

      <div className="tableau">
        {liste.length === 0 ? (
          <div className="vide">Aucun client ne correspond à ces filtres.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Client</th><th>Statut</th><th>Dernier achat</th><th>Cumul</th><th>Risque</th><th>Pourquoi</th>
              </tr>
            </thead>
            <tbody>
              {liste.map((f) => (
                <tr key={f.code}>
                  <td><a className="code" href={`/clients/${f.code}`}>{f.code}</a><div className="petit">{f.nb_achats} achat{f.nb_achats > 1 ? "s" : ""}</div></td>
                  <td><span className={`statut ${f.statut_client}`}>{LIBELLE_STATUT[f.statut_client]}</span>
                    {f.action_prevue && <div className="petit">action prévue</div>}
                    {decisions.get(f.code)?.etat !== "relancer" && <div style={{ marginTop: 4 }}><Badges s={versResume(decisions.get(f.code)!)} /></div>}</td>
                  <td className="num">{date(f.dernier_achat)}<div className="petit">il y a {mois(f.jours_depuis_achat)} mois · {f.derniere_saison ?? f.derniere_offre}</div></td>
                  <td className="num">{euros(Number(f.montant_total))}</td>
                  <td>
                    <div className={`score ${f.score >= 70 ? "haut" : f.score >= 40 ? "moyen" : ""}`}>
                      <div className="piste"><div className="rempli" style={{ width: `${f.score}%` }} /></div>
                      <b>{f.score}</b>
                    </div>
                  </td>
                  <td><div className="raisons">{f.raisons.map((r) => <span key={r}>{r}</span>)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="note">
        Score de risque sur 100 : aucune action prévue 35, pas de contact depuis 6 mois 30, petit achat (300 € ou
        moins) 25, pas de bilan après le challenge 10 ; a dit vouloir continuer au bilan −20, a dit ne pas reconduire +15.
        Risque élevé à partir de 70. Un client à qui Biped a parlé il y a moins de 45 jours, ou qui a promis de revenir à
        une date, est mis en attente. Données pseudonymisées : la
        correspondance entre codes et noms reste sur le poste de Biped.
      </p>
    </main>
  );
}
