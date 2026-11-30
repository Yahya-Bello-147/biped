import "server-only";

// Étape 5 de l'agent : à la validation du commercial, créer la tâche de relance dans HubSpot.
// Sans HUBSPOT_TOKEN, rien n'est envoyé (la relance est seulement marquée validée).
// Seul le code pseudonymisé part vers HubSpot ; c'est le commercial qui retrouve le client.
export async function creerTacheHubspot(p: { code: string; objet: string; texte: string; score: number }) {
  const token = process.env.HUBSPOT_TOKEN;
  if (!token) return null;
  const echeance = new Date(Date.now() + 2 * 86400000).toISOString();
  const res = await fetch("https://api.hubapi.com/crm/v3/objects/tasks", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      properties: {
        hs_timestamp: echeance,
        hs_task_subject: `Relancer ${p.code} (risque ${p.score}/100) : ${p.objet}`,
        hs_task_body: p.texte,
        hs_task_status: "NOT_STARTED",
        hs_task_priority: p.score >= 70 ? "HIGH" : "MEDIUM",
        hs_task_type: "EMAIL",
        // Assigne la tâche au commercial si HUBSPOT_OWNER_ID est renseigné (sinon elle est « non assignée »)
        ...(process.env.HUBSPOT_OWNER_ID ? { hubspot_owner_id: process.env.HUBSPOT_OWNER_ID } : {}),
      },
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error("HubSpot", res.status, detail);
    throw new Error(`HubSpot a refusé la tâche (erreur ${res.status}${res.status === 403 ? " : droits du jeton insuffisants" : ""})`);
  }
  const json = (await res.json()) as { id: string };
  return json.id;
}
