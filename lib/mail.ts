import "server-only";
import { client } from "./donnees";
import { anniversaires } from "./anniversaires";
import { aSuivre, dateFr, fichesEtDecisions } from "./signaux";

// Mail récapitulatif du lundi pour le commercial : il ne part JAMAIS vers un client.
// Envoi gratuit via Resend (3 000 mails/mois offerts). Contient seulement les codes clients pseudonymisés.

const MODELES: Record<string, string> = {
  bilan_saison: "Bilan + prochaine édition",
  reconquete: "Reconquête",
  petit_achat: "Élargir à plus d'équipes",
  saison: "Prochaine édition",
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const date = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("fr-FR");

export async function preparerRecap() {
  const sb = client();
  const [{ data }, annivs, tous] = await Promise.all([
    sb.from("relances").select("code, score, modele, raisons, signaux").eq("statut", "a_valider").order("score", { ascending: false }),
    anniversaires().catch(() => []),
    fichesEtDecisions(new Date().toISOString().slice(0, 10)).catch(() => []),
  ]);
  // Clients que l'agent ne relance pas cette semaine, et pourquoi (contact récent, rappel promis)
  const attendus = tous.filter((x) => aSuivre(x) && x.decision.etat !== "relancer");
  const relances = data ?? [];
  const urgentes = relances.filter((r) => r.score >= 70);
  const annivMaintenant = annivs.filter((a) => a.groupe === "maintenant");
  const url = (process.env.APP_URL ?? "https://biped-lemon.vercel.app").replace(/\/$/, "");
  const n = relances.length;

  const sujet = n
    ? `Agent Biped : ${n} relance${n > 1 ? "s" : ""} à valider cette semaine${urgentes.length ? ` (dont ${urgentes.length} prioritaire${urgentes.length > 1 ? "s" : ""})` : ""}`
    : "Agent Biped : aucune relance à valider cette semaine";

  const ligne = (code: string, droite: string, detail: string) =>
    `<tr><td style="padding:8px 0;border-bottom:1px solid #ece6fe"><b style="color:#471ec6;font-family:monospace">${esc(code)}</b><br><span style="color:#666;font-size:13px">${esc(detail)}</span></td><td style="padding:8px 0;border-bottom:1px solid #ece6fe;text-align:right;font-weight:700;white-space:nowrap">${esc(droite)}</td></tr>`;

  const top = relances.slice(0, 5).map((r) =>
    ligne(r.code, `Risque ${r.score}/100`, `${MODELES[r.modele ?? ""] ?? ""} · ${(r.raisons as string[]).join(", ")}${r.signaux?.explication && r.signaux.explication !== "Aucun signal particulier dans les échanges." ? ` · ${r.signaux.explication}` : ""}`)).join("");
  const attente = attendus.slice(0, 8).map(({ fiche: f, decision: d }) =>
    ligne(f.code, d.etat === "rappel" ? `Rappel le ${dateFr(d.jusquau!)}` : "En pause", d.explication)).join("");
  const anniv = annivMaintenant.slice(0, 5).map((a) =>
    ligne(a.fiche.code, `dans ${Math.round(a.jours / 7)} sem.`, `Anniversaire le ${date(a.anniversaire)} · ${a.relance?.statut === "a_valider" ? "relance prête" : "relance à préparer"}`)).join("");

  const html = `<!doctype html><html><body style="margin:0;background:#f3f0fb;font-family:Arial,Helvetica,sans-serif;color:#333">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:#fff;border-radius:20px;padding:28px">
<div style="font-size:24px;font-weight:800;color:#471ec6">biped <span style="font-size:12px;background:#e8fd53;color:#1a1a1a;padding:2px 8px;border-radius:999px;vertical-align:middle">Agent fidélisation</span></div>
<h1 style="font-size:22px;margin:20px 0 6px">Bonjour,</h1>
<p style="margin:0 0 18px;line-height:1.5">Voici le point de l'agent. <b>${n} relance${n > 1 ? "s" : ""}</b> ${n > 1 ? "attendent" : "attend"} ta validation${urgentes.length ? `, dont <b>${urgentes.length} à risque élevé</b>` : ""}. Rien n'est envoyé aux clients sans ton accord.${attendus.length ? ` L'agent a aussi lu les derniers bilans et rendez-vous : <b>${attendus.length} client${attendus.length > 1 ? "s" : ""}</b> n'${attendus.length > 1 ? "ont" : "a"} pas besoin de relance pour l'instant.` : ""}</p>
<table style="width:100%;border-collapse:collapse;margin-bottom:6px"><tr>
<td style="background:#471ec6;color:#fff;border-radius:14px;padding:14px;text-align:center;width:33%"><div style="font-size:26px;font-weight:800">${n}</div><div style="font-size:12px">à valider</div></td><td style="width:8px"></td>
<td style="background:#ece6fe;border-radius:14px;padding:14px;text-align:center;width:33%"><div style="font-size:26px;font-weight:800;color:#471ec6">${urgentes.length}</div><div style="font-size:12px">prioritaires</div></td><td style="width:8px"></td>
<td style="background:#ece6fe;border-radius:14px;padding:14px;text-align:center;width:33%"><div style="font-size:26px;font-weight:800;color:#471ec6">${annivMaintenant.length}</div><div style="font-size:12px">anniversaires proches</div></td>
</tr></table>
${top ? `<h2 style="font-size:16px;margin:22px 0 4px">À traiter en premier</h2><table style="width:100%;border-collapse:collapse">${top}</table>` : ""}
${attente ? `<h2 style="font-size:16px;margin:22px 0 4px">Pas de relance cette semaine, et pourquoi</h2><table style="width:100%;border-collapse:collapse">${attente}</table>` : ""}
${anniv ? `<h2 style="font-size:16px;margin:22px 0 4px">Anniversaires dans moins de 8 semaines</h2><table style="width:100%;border-collapse:collapse">${anniv}</table>` : ""}
<div style="text-align:center;margin:26px 0 6px"><a href="${url}/relances?priorite=haute" style="background:#471ec6;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:999px;display:inline-block">Valider les relances</a></div>
<p style="text-align:center;margin:0"><a href="${url}/anniversaires" style="color:#471ec6;font-size:14px">Voir les anniversaires</a></p>
</div>
<p style="font-size:12px;color:#666;text-align:center;margin-top:14px">Mail automatique de l'agent Biped, chaque lundi. Codes clients pseudonymisés : les noms restent dans HubSpot.</p>
</div></body></html>`;

  const texte = `${sujet}\n\n${relances.slice(0, 5).map((r) => `- ${r.code} : risque ${r.score}/100`).join("\n")}${attendus.length ? `\n\nPas de relance cette semaine :\n${attendus.slice(0, 8).map((x) => `- ${x.fiche.code} : ${x.decision.explication}`).join("\n")}` : ""}\n\nValider : ${url}/relances?priorite=haute`;
  return { sujet, html, texte, n };
}

export async function envoyerRecap(): Promise<{ ok: boolean; message: string }> {
  const cle = process.env.RESEND_API_KEY;
  const a = process.env.MAIL_DESTINATAIRE;
  if (!cle || !a) return { ok: false, message: "Mail non configuré (RESEND_API_KEY et MAIL_DESTINATAIRE dans Vercel)." };
  const { sujet, html, texte, n } = await preparerRecap();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_EXPEDITEUR ?? "Agent Biped <onboarding@resend.dev>",
      to: a.split(",").map((x) => x.trim()).filter(Boolean),
      subject: sujet, html, text: texte,
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error("Resend", res.status, detail);
    return { ok: false, message: `Envoi du mail refusé (${res.status}) : ${detail.slice(0, 200)}` };
  }
  return { ok: true, message: `Mail récap envoyé (${n} relance${n > 1 ? "s" : ""} à valider).` };
}
