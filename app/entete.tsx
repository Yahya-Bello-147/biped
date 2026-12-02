import { client } from "@/lib/donnees";

// Menu à 3 entrées : le travail de la semaine, la base clients, ce qui a déjà été traité.
export default async function Entete({ actif }: { actif: "semaine" | "clients" | "historique" }) {
  const { count: traitees } = await client().from("relances").select("id", { count: "exact", head: true }).neq("statut", "a_valider");
  return (
    <nav className="entete">
      <a href="/" className="marque" aria-label="Rebond, agent de fidélisation Biped">
        <img src="/logo-biped.svg" alt="biped" width={137} height={33} />
        <span>Rebond</span>
      </a>
      <a href="/" className={actif === "semaine" ? "actif" : ""}>Cette semaine</a>
      <a href="/clients" className={actif === "clients" ? "actif" : ""}>Tous les clients</a>
      <a href="/historique" className={actif === "historique" ? "actif" : ""}>
        Historique{traitees ? <span className="pastille grise">{traitees}</span> : null}
      </a>
    </nav>
  );
}
