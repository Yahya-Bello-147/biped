import Entete from "../entete";
import { anniversaires, IDEAL_MIN, type Anniversaire } from "@/lib/anniversaires";
import { preparerRelanceAnniversaire } from "../actions";

export const dynamic = "force-dynamic";

const euros = (n: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(n) + " €";
const date = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("fr-FR");
const semaines = (j: number) => (j < 7 ? `${j} j` : `${Math.round(j / 7)} sem.`);

function Carte({ a }: { a: Anniversaire }) {
  const f = a.fiche;
  const urgent = a.groupe === "maintenant" && a.jours < IDEAL_MIN;
  const etiquette =
    a.groupe === "bientot" ? <span className="statut suivi_normal">À surveiller</span>
    : a.groupe === "couvert" ? <span className="statut suivi_normal">Action déjà prévue</span>
    : a.groupe === "attente" ? <span className="statut gris">{a.decision.etat === "rappel" ? `Rappel promis : ${date(a.decision.jusquau!)}` : "En pause : contact récent"}</span>
    : urgent ? <span className="statut a_reconquerir">Urgent : moins de 6 semaines</span>
    : <span className="statut a_relancer">Fenêtre idéale</span>;
  const details = [
    `Dernier challenge le ${date(f.dernier_achat)}`,
    `${euros(Number(f.dernier_montant))}`,
    f.derniere_saison ?? f.derniere_offre,
    a.secteur,
    a.effectif ? `effectif ${a.effectif}` : null,
    a.prochaineAction ? `action prévue le ${date(a.prochaineAction)}${a.actionTropTard ? " (après l'anniversaire)" : ""}` : "aucune action prévue",
  ].filter(Boolean).join(" · ");
  const raisons = [
    ...(a.prochaineAction ? [] : ["Aucune action prévue"]),
    ...(a.actionTropTard ? ["Action prévue trop tard"] : []),
    ...(Number(f.dernier_montant) <= 300 ? ["Petit achat"] : []),
    `Anniversaire dans ${semaines(a.jours)}`,
  ];
  const enAttente = a.relance?.statut === "a_valider";

  return (
    <article className={`alerte-carte ${a.groupe === "maintenant" ? "chaud" : ""}`}>
      <div className="compte-a-rebours"><b>{semaines(a.jours)}</b>avant le {date(a.anniversaire)}</div>
      <div>
        <span className="code">{f.code}</span> {etiquette}
        <div className="petit" style={{ marginTop: 6 }}>{details}</div>
        <div className="raisons" style={{ marginTop: 6 }}>{raisons.map((r) => <span key={r}>{r}</span>)}</div>
        {a.groupe === "attente" && <div className="signal-ligne">{a.decision.explication}</div>}
      </div>
      <div className="action-alerte">
        {a.groupe === "attente" ? (
          <a className="bouton" href={`/clients/${f.code}`}>Voir la fiche</a>
        ) : a.groupe === "bientot" ? (
          <span className="petit">Alerte le {date(new Date(Date.parse(a.anniversaire) - 56 * 86400000).toISOString().slice(0, 10))}</span>
        ) : enAttente ? (
          <a className="bouton principal" href={`/relances?q=${f.code}`}>Voir la relance prête</a>
        ) : a.groupe === "maintenant" ? (
          <form action={preparerRelanceAnniversaire}>
            <input type="hidden" name="code" value={f.code} />
            <button className="principal" type="submit">Préparer la relance</button>
            {a.relance && <div className="petit">Dernière relance : {a.relance.statut === "validee" ? "validée" : "rejetée"}</div>}
          </form>
        ) : (
          <span className="petit">Suivi déjà prévu</span>
        )}
      </div>
    </article>
  );
}

export default async function Anniversaires() {
  const liste = await anniversaires();
  const maintenant = liste.filter((a) => a.groupe === "maintenant");
  const bientot = liste.filter((a) => a.groupe === "bientot");
  const couverts = liste.filter((a) => a.groupe === "couvert");
  const enAttente = liste.filter((a) => a.groupe === "attente");

  return (
    <main>
      <Entete actif="anniversaires" />
      <h1>Anniversaires à venir</h1>
      <p className="sous-titre">
        L'agent prévient 6 à 8 semaines avant la date anniversaire du dernier challenge : c'est le moment où le client
        prépare son budget et peut reconduire.
      </p>

      <section className="kpis kpis-anniv">
        <div className="kpi"><div className="v">{maintenant.length}</div><div className="l">à contacter maintenant (anniversaire dans 8 semaines ou moins)</div></div>
        <div className="kpi"><div className="v">{bientot.length}</div><div className="l">bientôt (anniversaire dans 8 à 12 semaines)</div></div>
        <div className="kpi"><div className="v">{couverts.length}</div><div className="l">déjà couverts (action prévue avant l'anniversaire)</div></div>
        <div className="kpi"><div className="v">{euros(maintenant.reduce((s, a) => s + Number(a.fiche.dernier_montant), 0))}</div><div className="l">de chiffre d'affaires de l'an dernier à reconduire</div></div>
      </section>

      <h2 style={{ marginTop: 8 }}>À contacter maintenant</h2>
      {maintenant.length ? maintenant.map((a) => <Carte key={a.fiche.code} a={a} />)
        : <div className="tableau"><div className="vide">Aucun anniversaire dans les 8 prochaines semaines sans action prévue.</div></div>}

      {bientot.length > 0 && (<><h2>Bientôt</h2>{bientot.map((a) => <Carte key={a.fiche.code} a={a} />)}</>)}
      {enAttente.length > 0 && (<><h2>L'agent attend, sans rien envoyer</h2>
        <p className="petit">Le client a parlé à Biped il y a moins de 45 jours, ou il a promis de revenir à une date : relancer maintenant serait de trop.</p>
        {enAttente.map((a) => <Carte key={a.fiche.code} a={a} />)}</>)}
      {couverts.length > 0 && (<><h2>Déjà couverts</h2>{couverts.map((a) => <Carte key={a.fiche.code} a={a} />)}</>)}

      <p className="note">
        Anniversaire = un an après le dernier challenge (clients ayant acheté dans les 2 dernières années). Données
        pseudonymisées : les noms restent sur le poste de Biped.
      </p>
    </main>
  );
}
