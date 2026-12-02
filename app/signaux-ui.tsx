// Petites étiquettes d'affichage des signaux clients (aucune logique métier).
type Resume = {
  etat: "relancer" | "pause" | "rappel";
  explication: string;
  dernier_echange: { date: string; source: string } | null;
  intention: "oui" | "non" | null;
  freins: string[];
  rappel: string | null;
  nouvel_interlocuteur: boolean;
  satisfaction: string | null;
  deuxieme_relance?: boolean;
};

const date = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("fr-FR");
const SOURCE: Record<string, string> = { bilan: "bilan", rdv: "RDV", hubspot: "HubSpot", relance: "relance envoyée" };

export function Badges({ s }: { s: Resume | null }) {
  if (!s) return null;
  return (
    <span className="badges">
      {s.etat === "pause" && <span className="badge gris">En pause : contact récent</span>}
      {s.etat === "rappel" && s.rappel && <span className="badge vert">Rappel promis : {date(s.rappel)}</span>}
      {s.intention === "oui" && <span className="badge vert">Veut continuer</span>}
      {s.intention === "non" && <span className="badge rouge">Ne veut pas reconduire</span>}
      {s.freins.map((f) => <span key={f} className="badge rouge">Frein : {f}</span>)}
      {s.nouvel_interlocuteur && <span className="badge orange">Nouvel interlocuteur</span>}
      {s.satisfaction && <span className="badge vert">Satisfaction {s.satisfaction}</span>}
      {s.deuxieme_relance && <span className="badge orange">2e relance (pas de réponse)</span>}
    </span>
  );
}

export function LigneSignal({ s }: { s: Resume | null }) {
  if (!s) return null;
  return (
    <div className="signal-ligne">
      <b>Dernier échange :</b>{" "}
      {s.dernier_echange ? `${SOURCE[s.dernier_echange.source] ?? s.dernier_echange.source} du ${date(s.dernier_echange.date)}` : "aucun noté"}
      <br />
      <b>L'agent :</b> {s.explication}
    </div>
  );
}

export const versResume = (d: {
  etat: Resume["etat"]; explication: string; dernierEchange: Resume["dernier_echange"]; intention: Resume["intention"];
  freins: string[]; rappel: string | null; nouvelInterlocuteur: boolean; satisfaction: string | null; deuxiemeRelance?: boolean;
}): Resume => ({
  etat: d.etat, explication: d.explication, dernier_echange: d.dernierEchange, intention: d.intention, freins: d.freins,
  rappel: d.rappel, nouvel_interlocuteur: d.nouvelInterlocuteur, satisfaction: d.satisfaction,
  deuxieme_relance: Boolean(d.deuxiemeRelance),
});
