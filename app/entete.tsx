import { client } from "@/lib/donnees";
import { anniversaires } from "@/lib/anniversaires";

export default async function Entete({ actif }: { actif: "clients" | "anniversaires" | "relances" | "historique" }) {
  const sb = client();
  const [annivs, { count }, { count: traitees }] = await Promise.all([
    anniversaires().catch(() => []),
    sb.from("relances").select("id", { count: "exact", head: true }).eq("statut", "a_valider"),
    sb.from("relances").select("id", { count: "exact", head: true }).neq("statut", "a_valider"),
  ]);
  const nbAnniv = annivs.filter((a) => a.groupe === "maintenant").length;
  return (
    <nav className="entete">
      <a href="/" className="marque" aria-label="Agent Biped">
        <img src="/logo-biped.svg" alt="biped" width={137} height={33} />
        <span>Agent fidélisation</span>
      </a>
      <a href="/" className={actif === "clients" ? "actif" : ""}>Clients à risque</a>
      <a href="/anniversaires" className={actif === "anniversaires" ? "actif" : ""}>
        Anniversaires{nbAnniv ? <span className="pastille">{nbAnniv}</span> : null}
      </a>
      <a href="/relances" className={actif === "relances" ? "actif" : ""}>
        Relances à valider{count ? <span className="pastille">{count}</span> : null}
      </a>
      <a href="/historique" className={actif === "historique" ? "actif" : ""}>
        Historique{traitees ? <span className="pastille grise">{traitees}</span> : null}
      </a>
    </nav>
  );
}
