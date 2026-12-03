import "server-only";
import { client } from "./donnees";
import { anniversaires } from "./anniversaires";
import { DELAI_RESULTAT, aSuivre, fichesEtDecisions } from "./signaux";

// Mail récapitulatif du lundi pour le commercial : il ne part JAMAIS vers un client.
// Envoi gratuit via Resend (3 000 mails/mois offerts). Contient seulement les codes clients pseudonymisés.

const MODELES: Record<string, string> = {
  proposition: "Demande une proposition",
  bilan_saison: "Bilan + prochaine édition",
  reconquete: "Reconquête",
  petit_achat: "Élargir à plus d'équipes",
  saison: "Prochaine édition",
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const date = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("fr-FR");

const resumeLigne = (r: { modele: string | null; raisons: string[]; signaux: { intention?: string | null; freins?: string[]; nouvel_interlocuteur?: boolean; rappel?: string | null } | null }, rappelDu: boolean) => {
  const morceaux = [MODELES[r.modele ?? ""] ?? "Relance", ...r.raisons.filter((x) => !x.startsWith("Aucune action prévue")).slice(0, 2).map((x) => x.charAt(0).toLowerCase() + x.slice(1))];
  const s = r.signaux;
  if (rappelDu && s?.rappel) morceaux.push(`rappel promis pour le ${date(s.rappel)} : c'est maintenant`);
  if (s?.intention === "oui") morceaux.push("a dit vouloir continuer");
  if (s?.intention === "non") morceaux.push("a dit ne pas reconduire");
  for (const f of s?.freins ?? []) morceaux.push(`frein ${f}`);
  if (s?.nouvel_interlocuteur) morceaux.push("nouvel interlocuteur");
  return morceaux.join(" · ");
};

// Mail du lundi = la page « Cette semaine » en 30 secondes : 3 compteurs, les 5 plus urgentes, un bouton.
export async function preparerRecap() {
  const sb = client();
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const limite = new Date(Date.now() - DELAI_RESULTAT * 86400000).toISOString();
  const [{ data }, { count: aNoter }, annivs, tous] = await Promise.all([
    sb.from("relances").select("code, score, modele, raisons, signaux").eq("statut", "a_valider").order("score", { ascending: false }),
    sb.from("relances").select("id", { count: "exact", head: true }).eq("statut", "validee").is("resultat", null).lte("traite_le", limite),
    anniversaires().catch(() => []),
    fichesEtDecisions(aujourdhui).catch(() => []),
  ]);
  const decisionDe = new Map(tous.map((x) => [x.fiche.code, x.decision]));
  const relances = (data ?? [])
    .filter((r) => (decisionDe.get(r.code)?.etat ?? "relancer") === "relancer")
    .sort((a, b) => b.score - a.score || String(a.code).localeCompare(String(b.code)));
  const attendus = tous
    .filter((x) => aSuivre(x) && x.decision.etat !== "relancer")
    .sort((a, b) => (a.decision.jusquau ?? "").localeCompare(b.decision.jusquau ?? ""));
  const urgentes = relances.filter((r) => r.score >= 70);
  const annivMaintenant = annivs.filter((a) => a.groupe === "maintenant");
  const url = (process.env.APP_URL ?? "https://biped-lemon.vercel.app").replace(/\/$/, "");
  const n = relances.length;
  const lundi = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: "Europe/Paris" });
  const Lundi = lundi.charAt(0).toUpperCase() + lundi.slice(1);
  const prenom = process.env.MAIL_PRENOM?.trim();

  const sujet = n
    ? `${Lundi} : ${n} relance${n > 1 ? "s" : ""} à valider${urgentes.length ? ` (${urgentes.length} urgente${urgentes.length > 1 ? "s" : ""})` : ""}`
    : `${Lundi} : aucune relance à valider`;

  const couleur = (s: number) => (s >= 70 ? "background:#fef3f2;color:#b42318" : s >= 40 ? "background:#fff4d6;color:#9a5b00" : "background:#f2f4f7;color:#475467");
  const tuile = (v: number, l: string, on: boolean, lien: string) =>
    `<td style="width:33%;padding:0 4px"><a href="${lien}" style="display:block;text-decoration:none;border-radius:14px;padding:12px 14px;${on ? "background:#471ec6;color:#fff" : "background:#ece6fe;color:#333"}"><div style="font-size:26px;font-weight:800;line-height:1.1">${v}</div><div style="font-size:13px;font-weight:700">${esc(l)}</div></a></td>`;

  const top = relances.slice(0, 5).map((r, i) => {
    const lien = `${url}/?q=${encodeURIComponent(r.code)}&ouvrir=${encodeURIComponent(r.code)}`;
    const bord = i < Math.min(5, relances.length) - 1 ? "border-bottom:1px solid #ece6fe;" : "";
    return `<tr><td style="${bord}padding:9px 0;width:62px"><b style="color:#471ec6;font-family:monospace;font-size:15px">${esc(r.code)}</b></td>
<td style="${bord}padding:9px 6px;width:40px"><span style="${couleur(r.score)};border-radius:999px;padding:2px 8px;font-weight:800;font-size:13px">${r.score}</span></td>
<td style="${bord}padding:9px 0;font-size:14px">${esc(resumeLigne(r, Boolean(decisionDe.get(r.code)?.rappelDu)))}</td>
<td style="${bord}padding:9px 0;text-align:right;white-space:nowrap"><a href="${lien}" style="color:#471ec6;font-weight:700;font-size:13px;text-decoration:none">Ouvrir →</a></td></tr>`;
  }).join("");
  const attente = attendus.slice(0, 2).map(({ fiche: f, decision: d }) =>
    `<div style="font-size:14px;padding:6px 0;border-bottom:1px solid #ece6fe"><b style="color:#471ec6;font-family:monospace">${esc(f.code)}</b> <span style="border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;${d.etat === "rappel" ? "background:#ecfdf3;color:#027a48" : "background:#f2f4f7;color:#475467"}">${d.etat === "rappel" ? "Rappel promis" : "En pause"}</span> ${d.etat === "rappel" ? `relance le ${date(d.jusquau!)}` : `${d.dernierEchange ? `échange le ${date(d.dernierEchange.date)} · ` : ""}reprend le ${date(d.jusquau!)}`}</div>`).join("");

  const html = `<!doctype html><html><body style="margin:0;background:#f3f0fb;font-family:Arial,Helvetica,sans-serif;color:#333">
<div style="max-width:600px;margin:0 auto;padding:24px 12px">
<div style="background:#fff;border-radius:20px;padding:26px 24px">
<div style="font-size:24px;font-weight:800;color:#471ec6">biped <span style="font-size:12px;background:#e8fd53;color:#1a1a1a;padding:2px 8px;border-radius:999px;vertical-align:middle">Rebond</span></div>
<h1 style="font-size:21px;margin:18px 0 4px">Bonjour${prenom ? ` ${esc(prenom)}` : ""},</h1>
<p style="margin:0 0 14px">Voici ta semaine en 30 secondes.</p>
<table style="width:100%;border-collapse:collapse;margin:0 -4px 18px"><tr>
${tuile(n, "à valider", true, `${url}/`)}${tuile(attendus.length, "l'agent attend", false, `${url}/?liste=attend`)}${tuile(annivMaintenant.length, "anniversaires proches", false, `${url}/?liste=anniv`)}
</tr></table>
${top ? `<h2 style="font-size:16px;margin:0 0 2px">Les ${Math.min(5, n)} plus urgentes</h2><table style="width:100%;border-collapse:collapse">${top}</table>` : `<p>Aucune relance à valider cette semaine.</p>`}
${n ? `<div style="text-align:center;margin:20px 0 4px"><a href="${url}/" style="background:#471ec6;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;display:inline-block">Voir les ${n} relance${n > 1 ? "s" : ""} et valider →</a></div>` : ""}
${aNoter ? `<div style="background:#fff4d6;border-radius:12px;padding:10px 14px;margin:18px 0 0;font-size:14px"><b>${aNoter} relance${aNoter > 1 ? "s" : ""} attend${aNoter > 1 ? "ent" : ""} leur résultat.</b> Le client a répondu ? <a href="${url}/?liste=resultats" style="color:#471ec6;font-weight:700">Noter en 1 clic →</a></div>` : ""}
${attendus.length ? `<h2 style="font-size:16px;margin:22px 0 2px">Pas de relance cette semaine (${attendus.length})</h2>${attente}${attendus.length > 2 ? `<div style="font-size:13px;color:#666;padding-top:6px">… et ${attendus.length - 2} autre${attendus.length - 2 > 1 ? "s" : ""}, <a href="${url}/?liste=attend" style="color:#471ec6;font-weight:700">voir la liste →</a></div>` : ""}` : ""}
<p style="font-size:13px;color:#666;margin:20px 0 0">L'agent n'envoie rien tout seul : tu valides chaque relance. Codes pseudonymisés, les noms restent dans HubSpot.</p>
</div></div></body></html>`;

  const texte = `${sujet}\n\n${relances.slice(0, 5).map((r) => `- ${r.code} (risque ${r.score}) : ${resumeLigne(r, Boolean(decisionDe.get(r.code)?.rappelDu))}`).join("\n")}${attendus.length ? `\n\nPas de relance cette semaine : ${attendus.length} client(s), voir ${url}/?liste=attend` : ""}${aNoter ? `\n\n${aNoter} relance(s) attendent leur résultat : ${url}/?liste=resultats` : ""}\n\nValider : ${url}/`;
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
