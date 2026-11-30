import { client } from "@/lib/donnees";

export default async function Entete({ actif }: { actif: "clients" | "relances" }) {
  const { count } = await client().from("relances").select("id", { count: "exact", head: true }).eq("statut", "a_valider");
  return (
    <nav className="entete">
      <a href="/" className="marque" aria-label="Agent Biped">
        <img src="/logo-biped.svg" alt="biped" width={137} height={33} />
        <span>Agent fidélisation</span>
      </a>
      <a href="/" className={actif === "clients" ? "actif" : ""}>Clients à risque</a>
      <a href="/relances" className={actif === "relances" ? "actif" : ""}>
        Relances à valider{count ? <span className="pastille">{count}</span> : null}
      </a>
    </nav>
  );
}
