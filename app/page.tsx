import { fichesClients, type Fiche } from "@/lib/donnees";
import Entete from "./entete";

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

function aTraiter(f: Fiche) {
  return f.statut_client !== "suivi_normal" && !f.action_prevue;
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ vue?: string; date?: string }>;
}) {
  const sp = await searchParams;
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const dateRef = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : aujourdhui;
  const vue = VUES.some((v) => v.id === sp.vue) ? sp.vue! : "a_traiter";

  const fiches = await fichesClients(dateRef);
  const reperes = fiches.filter(aTraiter);
  const liste = fiches
    .filter((f) =>
      vue === "a_traiter" ? aTraiter(f) : vue === "tous" ? true : f.statut_client === vue,
    )
    .sort((a, b) => b.score - a.score || b.jours_depuis_achat - a.jours_depuis_achat);

  const lien = (v: string) => `/?vue=${v}${dateRef !== aujourdhui ? `&date=${dateRef}` : ""}`;

  return (
    <main>
      <Entete actif="clients" />
      <h1>Agent de fidélisation Biped</h1>
      <p className="sous-titre">
        Situation au {date(dateRef)}. L'agent repère les clients dont le dernier achat date de 9 mois ou plus et
        qui n'ont aucune action prévue, puis les classe par risque de départ.
      </p>

      <section className="kpis">
        <div className="kpi"><div className="v">{fiches.length}</div><div className="l">clients suivis</div></div>
        <div className="kpi"><div className="v">{reperes.length}</div><div className="l">à traiter cette semaine (sans action prévue)</div></div>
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

      <div className="tableau">
        {liste.length === 0 ? (
          <div className="vide">Aucun client dans cette vue.</div>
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
                  <td><span className="code">{f.code}</span><div className="petit">{f.nb_achats} achat{f.nb_achats > 1 ? "s" : ""}</div></td>
                  <td><span className={`statut ${f.statut_client}`}>{LIBELLE_STATUT[f.statut_client]}</span>
                    {f.action_prevue && <div className="petit">action prévue</div>}</td>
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
        moins) 25, pas de bilan après le challenge 10. Risque élevé à partir de 70. Données pseudonymisées : la
        correspondance entre codes et noms reste sur le poste de Biped.
      </p>
    </main>
  );
}
