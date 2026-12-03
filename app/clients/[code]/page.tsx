import { notFound } from "next/navigation";
import { client } from "@/lib/donnees";
import { dateFr, fichesEtDecisions } from "@/lib/signaux";
import Entete from "../../entete";
import { Badges, versResume } from "../../signaux-ui";

export const dynamic = "force-dynamic";

const euros = (n: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(n) + " €";
const TYPE_HS: Record<string, string> = { appel: "Appel noté dans HubSpot", reunion: "Réunion notée dans HubSpot", note: "Note HubSpot", tache: "Tâche HubSpot terminée" };
const TYPE_COURT: Record<string, string> = { appel: "Appel", reunion: "Réunion", note: "Note", tache: "Tâche" };
// Les noms retirés ([contact], [client]…) s'affichent en petite pastille grise, plus lisible que des crochets
const MASQUES: Record<string, string> = { contact: "interlocuteur", client: "client", entreprise: "entreprise", "tél": "tél.", "e-mail": "e-mail", lien: "lien" };
function lisible(t: string) {
  return t.split(/\[(contact|client|entreprise|tél|e-mail|lien)\]/).map((m, i) =>
    i % 2 ? <span key={i} className="masque" title="Retiré pour l'anonymat">{MASQUES[m]}</span> : m);
}
const estCampagne = (type: string, titre: string) => type === "note" && titre.startsWith("Campagne");
const typeCourt = (type: string, titre: string) => (estCampagne(type, titre) ? "Campagne" : TYPE_COURT[type] ?? type);
const sansMotCampagne = (type: string, titre: string) => (estCampagne(type, titre) ? titre.replace(/^Campagnes? /, "") : titre);
const COULEUR: Record<string, string> = {
  "Frein : budget": "orange", "Participation faible": "orange", "Pas intéressé": "orange", "Nouvel interlocuteur": "orange",
  "Intéressé": "vert", "Devis accepté": "vert", "Rappel promis": "vert",
};
// « À retenir » : les étiquettes qui comptent pour la relance, dans cet ordre
const A_RETENIR = ["Pas intéressé", "Intéressé", "Rappel promis", "Frein : budget", "Participation faible", "Nouvel interlocuteur", "Devis accepté"];
const SOURCE: Record<string, string> = { bilan: "Bilan du challenge", rdv: "Rendez-vous" };

// Points de chaque raison du score (mêmes règles que la fonction SQL + les signaux)
function points(r: string) {
  if (r.startsWith("Aucune action prévue")) return "+35";
  if (r.startsWith("Pas de contact") || r.startsWith("Aucun contact")) return "+30";
  if (r.startsWith("Petit achat")) return "+25";
  if (r.startsWith("Pas de bilan")) return "+10";
  if (r.startsWith("A dit vouloir continuer")) return "−20";
  if (r.startsWith("A dit ne pas reconduire")) return "+15";
  return "info";
}

export default async function FicheClient({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const sb = client();
  const [tous, { data: inter }, { data: relances }] = await Promise.all([
    fichesEtDecisions(aujourdhui),
    sb.from("interactions").select("type, date, termine_le, titre, resume, etiquettes").eq("code", code).lte("date", aujourdhui).order("date", { ascending: false }).limit(40),
    sb.from("relances").select("id, statut, cree_le, traite_le, raison_rejet").eq("code", code).order("cree_le", { ascending: false }).limit(5),
  ]);
  const x = tous.find((y) => y.fiche.code === code);
  if (!x) notFound();
  const { fiche: f, decision: d, signaux } = x;

  // Frise : comptes rendus + échanges HubSpot (sans les tâches non terminées), les plus récents d'abord
  type Ev = { date: string; depuis?: string; titre: string; hs: boolean; type?: string; resume?: string | null; etiquettes?: string[]; sig?: (typeof signaux)[number] };
  const evs: Ev[] = [
    ...signaux.map((s) => ({ date: s.date, titre: `${SOURCE[s.source]} (avec Hugues ou Pierre)`, hs: false, sig: s })),
    ...(inter ?? []).filter((i) => i.type !== "tache" || i.termine_le).map((i) => ({
      date: i.date as string, hs: true, type: i.type as string,
      // Titre et 1re phrase anonymisés (préparés sur le PC de Biped) ; à défaut, le type d'échange
      titre: (i.titre as string | null) || TYPE_HS[i.type] || i.type, resume: i.resume as string | null,
      etiquettes: (i.etiquettes as string[] | null) ?? [],
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const vus = new Set<string>();
  const uniques = evs.filter((e) => { const k = `${e.date}${e.titre}${e.resume ?? ""}`; if (vus.has(k)) return false; vus.add(k); return true; });
  // Actions de campagne (e-mail ouvert, invitation LinkedIn…) : une seule ligne par campagne qui se suit
  const CAMP = /^Campagnes? (« .+ ») : (.+)$/;
  const frise: Ev[] = [];
  for (const e of uniques) {
    const m = e.type === "note" ? e.titre.match(CAMP) : null;
    const prec = frise[frise.length - 1];
    const pm = prec?.type === "note" ? prec.titre.match(CAMP) : null;
    if (m && pm && m[1] === pm[1]) {
      const actions = [...new Set([...m[2].split(", "), ...pm[2].split(", ")])];
      prec.titre = `Campagne ${m[1]} : ${actions.join(", ")}`;
      prec.etiquettes = [...new Set([...(prec.etiquettes ?? []), ...(e.etiquettes ?? [])])];
      prec.depuis = e.date;
    } else frise.push({ ...e });
    if (frise.length > 12) { frise.pop(); break; }
  }
  const toutes = new Set([...evs.flatMap((e) => e.etiquettes ?? []), ...signaux.flatMap((g) => (g.freins ?? []).map((x) => (x === "budget" ? "Frein : budget" : x === "participation faible" ? "Participation faible" : x)))]);
  const retenir = [
    ...A_RETENIR.filter((x) => toutes.has(x)).map((x) => (x === "Frein : budget" ? "frein budget" : x.toLowerCase())),
    ...(!f.bilan_fait ? ["pas de bilan fait après le dernier challenge"] : []),
  ];

  return (
    <main>
      <Entete actif="clients" />
      <h1><span className="code" style={{ fontSize: 32 }}>{f.code}</span> Fiche client</h1>
      <p className="sous-titre">
        Dernier challenge le {dateFr(f.dernier_achat)} · {euros(Number(f.dernier_montant))} · {f.derniere_saison ?? f.derniere_offre} ·
        {" "}{f.nb_achats} achat{f.nb_achats > 1 ? "s" : ""} depuis {dateFr(f.premier_achat)}
      </p>

      <div className="fiche-grille">
        <section className="boite">
          <h2>Ce que disent les échanges</h2>
          {retenir.length ? <div className="retenir"><b>À retenir :</b> {retenir.join(", ")}.</div> : null}
          {frise.length ? (
            <div className="frise">
              {frise.map((e, i) => (
                <div key={i} className={`ev ${e.hs ? "hs" : ""}`}>
                  <div className="d">{e.depuis ? `${dateFr(e.depuis)} → ` : ""}{dateFr(e.date)} · {e.type && e.titre !== TYPE_HS[e.type] ? <span className="type-ech">{typeCourt(e.type, e.titre)}</span> : null}{lisible(e.type ? sansMotCampagne(e.type, e.titre) : e.titre)}</div>
                  {e.resume ? <div className="resume-ech">{lisible(e.resume)}</div> : null}
                  {e.etiquettes?.length ? <div>{e.etiquettes.map((x) => <span key={x} className={`badge ${COULEUR[x] ?? "gris"}`} style={{ marginRight: 6 }}>{x}</span>)}</div> : null}
                  {e.sig && (
                    <Badges s={{
                      etat: "relancer", explication: "", dernier_echange: null, intention: e.sig.intention, freins: e.sig.freins,
                      rappel: null, nouvel_interlocuteur: e.sig.nouvel_interlocuteur, satisfaction: e.sig.satisfaction,
                    }} />
                  )}
                  {e.sig?.rappel_le && <span className="badge vert" style={{ marginLeft: 6 }}>Rappel promis : {dateFr(e.sig.rappel_le)}</span>}
                </div>
              ))}
            </div>
          ) : (
            <p className="petit">Aucun bilan, rendez-vous ou échange noté pour ce client.</p>
          )}
          <p className="note">Le texte complet des échanges et des comptes rendus reste sur le poste de Biped. En ligne : le titre et la 1re phrase de chaque échange, anonymisés (noms, e-mails, téléphones retirés), et les étiquettes.</p>
        </section>

        <div>
          <section className="decision">
            <h2>Décision de l'agent</h2>
            <span className="badge">
              {d.etat === "pause" ? `En pause jusqu'au ${dateFr(d.jusquau!)}` : d.etat === "rappel" ? `Relance le ${dateFr(d.jusquau!)}` : f.statut_client === "suivi_normal" && !d.rappelDu ? "Suivi normal" : "À relancer maintenant"}
            </span>
            <p style={{ margin: "10px 0 0" }}>{d.explication}</p>
          </section>
          <section className="boite">
            <h2>Score de risque : {f.score}/100</h2>
            <table className="lignes-score"><tbody>
              {f.raisons.map((r) => <tr key={r}><td>{r}</td><td>{points(r)}</td></tr>)}
            </tbody></table>
            {relances?.length ? (
              <p className="petit" style={{ marginTop: 12 }}>
                Dernière relance : {relances[0].statut === "a_valider" ? <a href={`/?q=${f.code}&ouvrir=${f.code}`}>en attente de validation</a> : relances[0].statut === "validee" ? "validée" : `rejetée (${relances[0].raison_rejet ?? "sans raison"})`}
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </main>
  );
}
