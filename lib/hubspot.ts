import "server-only";

// Étape 5 de l'agent : à la validation du commercial, créer la tâche de relance dans HubSpot.
// Sans HUBSPOT_TOKEN, rien n'est envoyé (la relance est seulement marquée validée).
// Seul le code pseudonymisé part vers HubSpot ; c'est le commercial qui retrouve le client.

// Propriétaire à qui assigner la tâche : HUBSPOT_OWNER_ID s'il est renseigné, sinon le premier utilisateur
// du compte HubSpot (nécessite le droit crm.objects.owners.read). Sans ce droit, la tâche reste non assignée.
async function proprietaire(token: string): Promise<string | null> {
  if (process.env.HUBSPOT_OWNER_ID) return process.env.HUBSPOT_OWNER_ID;
  try {
    const res = await fetch("https://api.hubapi.com/crm/v3/owners?limit=1", { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: { id: string }[] };
    return json.results?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

const enHtml = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");

export async function creerTacheHubspot(p: { code: string; objet: string; texte: string; score: number }) {
  const token = process.env.HUBSPOT_TOKEN;
  if (!token) return null;
  const echeance = new Date(Date.now() + 2 * 86400000).toISOString();
  const owner = await proprietaire(token);
  const res = await fetch("https://api.hubapi.com/crm/v3/objects/tasks", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      properties: {
        hs_timestamp: echeance,
        hs_task_subject: `Relancer ${p.code} (risque ${p.score}/100) : ${p.objet}`,
        // Le message de relance validé, lisible dans la tâche (avec ses retours à la ligne)
        hs_task_body: `<p><strong>Message de relance validé par le commercial :</strong></p><p>${enHtml(p.objet)}</p><p>${enHtml(p.texte)}</p>`,
        hs_task_status: "NOT_STARTED",
        hs_task_priority: p.score >= 70 ? "HIGH" : "MEDIUM",
        hs_task_type: "EMAIL",
        ...(owner ? { hubspot_owner_id: owner } : {}),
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
