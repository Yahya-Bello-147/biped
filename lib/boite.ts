import "server-only";
import { randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import { client, fichesClients } from "@/lib/donnees";
import { classer } from "@/lib/classer";
import { redigerProposition, verifierChiffres } from "@/lib/relances";

// La boîte mail de Rebond (Gmail gratuit, mot de passe d'application).
// Elle envoie la relance validée par Pierre et lit la réponse du client.
// Rien n'est stocké du mail : ni adresse, ni texte. Seulement le résultat et les mots-clés trouvés.

export const SANS_REPONSE_APRES = 7; // jours sans réponse => « pas de réponse »
export const AUTO_CONFIRME_APRES = 3; // jours sans action de Pierre => la proposition de Rebond est appliquée

export type Envoi = {
  id: number; relance_id: number | null; code: string; demo: boolean; envoye_le: string; statut: string;
  reponse_le: string | null; resultat_propose: string | null; mots: string[]; rappel: string | null; raison: string | null;
  resultat_final: string | null; absences: number; traite_le: string | null;
};

export const boiteConfiguree = () => Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
const user = () => process.env.GMAIL_USER!.trim();
const motDePasse = () => process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, "");

// rebond.biped@gmail.com + jeton => rebond.biped+rab12cd@gmail.com : Gmail livre dans la même boîte,
// et Rebond sait à quelle relance la réponse correspond.
const adresseRetour = (jeton: string) => { const [l, d] = user().split("@"); return `${l}+r${jeton}@${d}`; };

export const adresseValide = (a: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(a);

export async function envoyerDepuisRebond(p: { a: string; objet: string; texte: string; code: string; relanceId: number | null; demo: boolean; enReponseA?: string }) {
  if (!boiteConfiguree()) throw new Error("boîte de Rebond non branchée (GMAIL_USER et GMAIL_APP_PASSWORD dans Vercel)");
  if (!adresseValide(p.a)) throw new Error("adresse e-mail invalide");
  if (/\[[^\]]+\]/.test(p.texte) || /\[[^\]]+\]/.test(p.objet)) throw new Error("il reste un champ à remplir entre crochets dans le message");
  const jeton = randomBytes(4).toString("hex");
  const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: user(), pass: motDePasse() } });
  const nom = process.env.REBOND_NOM_EXPEDITEUR?.trim() || "Biped";
  const info = await transport.sendMail({
    from: { name: nom, address: user() }, to: p.a, replyTo: adresseRetour(jeton), subject: p.objet, text: p.texte,
    // Réponse dans la même conversation que le message du client
    ...(p.enReponseA ? { inReplyTo: p.enReponseA, references: [p.enReponseA] } : {}),
  });
  const { error } = await client().from("envois").insert({
    relance_id: p.relanceId, code: p.code, demo: p.demo, jeton, message_id: info.messageId ?? null,
  });
  if (error) throw new Error(error.message);
  return jeton;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

// Applique le résultat d'un envoi à la relance correspondante (mêmes règles que les 4 boutons).
async function appliquer(e: Pick<Envoi, "relance_id">, r: { resultat: string; rappel: string | null; raison: string | null }) {
  if (!e.relance_id || !["rachat", "interesse", "refus", "sans_reponse"].includes(r.resultat)) return;
  await client().from("relances").update({
    resultat: r.resultat, resultat_le: new Date().toISOString(),
    resultat_rappel: r.resultat === "interesse" ? r.rappel : null,
    resultat_raison: r.resultat === "refus" ? r.raison ?? "Autre" : null,
  }).eq("id", e.relance_id).eq("statut", "validee");
}

export async function trancher(id: number, r: { resultat: string; rappel: string | null; raison: string | null }, corrige: boolean) {
  const sb = client();
  const { data: e } = await sb.from("envois").select("*").eq("id", id).single();
  if (!e) throw new Error("envoi introuvable");
  await sb.from("envois").update({
    statut: corrige ? "corrige" : "confirme", resultat_final: r.resultat, rappel: r.rappel, raison: r.raison,
    traite_le: new Date().toISOString(),
  }).eq("id", id);
  await appliquer(e, r);
  return e.code as string;
}

// Le passage de lecture : réponses reçues, rachats vus dans HubSpot, silences de 7 jours, confirmations auto.
export async function lireReponses() {
  const sb = client();
  const journal: string[] = [];
  const aujourdhui = iso(new Date());
  const { data: ouverts } = await sb.from("envois").select("*").eq("statut", "envoye").order("envoye_le");
  const attente = (ouverts ?? []) as (Envoi & { jeton: string; message_id: string | null })[];
  let lues = 0, absences = 0, horsSujet = 0, demandes = 0;

  if (attente.length && boiteConfiguree()) {
    const parJeton = new Map(attente.map((e) => [e.jeton, e]));
    const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: user(), pass: motDePasse() }, logger: false });
    await imap.connect();
    const verrou = await imap.getMailboxLock("INBOX");
    try {
      const depuis = new Date(new Date(attente[0].envoye_le).getTime() - 86400000);
      const uids = (await imap.search({ since: depuis }, { uid: true })) || [];
      for (const uid of uids.slice(-200)) {
        const m = await imap.fetchOne(String(uid), { source: true }, { uid: true });
        if (!m || !m.source) continue;
        const mail = await simpleParser(m.source);
        const adresses = ([] as AddressObject[]).concat(mail.to ?? [], mail.cc ?? [])
          .flatMap((a) => a.value.map((v) => (v.address ?? "").toLowerCase()));
        const delivre = String(mail.headers.get("delivered-to") ?? "").toLowerCase();
        const refs = [mail.inReplyTo ?? "", ...([] as string[]).concat(mail.references ?? [])].join(" ");
        const e = [...parJeton.values()].find((x) =>
          adresses.some((a) => a.includes(`+r${x.jeton}@`)) || delivre.includes(`+r${x.jeton}@`) || (x.message_id && refs.includes(x.message_id)));
        if (!e || e.statut !== "envoye") { horsSujet++; continue; }
        if (mail.date && mail.date < new Date(e.envoye_le)) continue;
        const auto = String(mail.headers.get("auto-submitted") ?? "no").toLowerCase() !== "no" || mail.headers.has("x-autoreply");
        const c = classer(mail.text ?? "", mail.subject ?? "", aujourdhui, auto);
        if (c.resultat === "absence") {
          absences++;
          await sb.from("envois").update({ absences: e.absences + 1 }).eq("id", e.id);
          e.absences++;
          continue;
        }
        lues++;
        if (c.resultat === "demande") {
          demandes++;
          await preparerReponseDemande(e, c, mail.messageId ?? null, mail.subject ?? null, aujourdhui);
          e.statut = "auto";
          continue;
        }
        await sb.from("envois").update({
          statut: "propose", reponse_le: new Date().toISOString(), resultat_propose: c.resultat,
          mots: c.rappelDevine ? [...c.mots, "date non donnée : +14 jours"] : c.mots, rappel: c.rappel, raison: c.raison,
        }).eq("id", e.id);
        e.statut = "propose";
      }
    } finally {
      verrou.release();
      await imap.logout().catch(() => {});
    }
  } else if (attente.length) {
    journal.push("Boîte de Rebond non branchée : aucune réponse lue");
  }

  // Rachat : un nouvel achat (affaire gagnée HubSpot) après la relance
  let rachats = 0, silences = 0;
  for (const e of attente) {
    if (e.statut !== "envoye" || e.demo) continue;
    const { data: achat } = await sb.from("achats").select("date").eq("code", e.code).gte("date", e.envoye_le.slice(0, 10)).limit(1);
    if (achat?.length) {
      rachats++;
      await sb.from("envois").update({ statut: "propose", reponse_le: new Date().toISOString(), resultat_propose: "rachat", mots: ["nouvel achat dans HubSpot"] }).eq("id", e.id);
      e.statut = "propose";
    } else if (Date.now() - new Date(e.envoye_le).getTime() > SANS_REPONSE_APRES * 86400000) {
      silences++;
      await sb.from("envois").update({ statut: "propose", reponse_le: new Date().toISOString(), resultat_propose: "sans_reponse",
        mots: [`aucune réponse en ${SANS_REPONSE_APRES} jours`] }).eq("id", e.id);
      e.statut = "propose";
    }
  }

  // Sans action de Pierre sous 3 jours, la proposition est appliquée (sauf si Rebond n'a pas compris).
  const limite = new Date(Date.now() - AUTO_CONFIRME_APRES * 86400000).toISOString();
  const { data: aAppliquer } = await sb.from("envois").select("*").eq("statut", "propose").neq("resultat_propose", "incompris").lte("reponse_le", limite);
  for (const e of (aAppliquer ?? []) as Envoi[]) {
    const r = { resultat: e.resultat_propose!, rappel: e.rappel, raison: e.raison };
    await sb.from("envois").update({ statut: "auto", resultat_final: r.resultat, traite_le: new Date().toISOString() }).eq("id", e.id);
    await appliquer(e, r);
  }

  journal.unshift(
    `${lues} réponse${lues > 1 ? "s" : ""} lue${lues > 1 ? "s" : ""}`,
    ...(demandes ? [`${demandes} demande${demandes > 1 ? "s" : ""} de proposition : réponse prête dans « À valider »`] : []),
    ...(absences ? [`${absences} message${absences > 1 ? "s" : ""} d'absence ignoré${absences > 1 ? "s" : ""}`] : []),
    ...(rachats ? [`${rachats} rachat${rachats > 1 ? "s" : ""} vu${rachats > 1 ? "s" : ""} dans HubSpot`] : []),
    ...(silences ? [`${silences} sans réponse depuis ${SANS_REPONSE_APRES} jours`] : []),
    ...(aAppliquer?.length ? [`${aAppliquer.length} confirmé${aAppliquer.length > 1 ? "s" : ""} automatiquement`] : []),
  );
  void horsSujet;
  return { journal, lues, demandes, absences, rachats, silences, auto: aAppliquer?.length ?? 0 };
}

// « Que proposez-vous ? » : pas d'attente. Le client est noté intéressé (rappel = aujourd'hui) et Rebond
// prépare tout de suite une réponse, en tête de « À valider ». Pierre la relit et la valide.
async function preparerReponseDemande(
  e: Envoi, c: { mots: string[]; rappel: string | null }, messageId: string | null, objet: string | null, aujourdhui: string,
) {
  const sb = client();
  await sb.from("envois").update({
    statut: "auto", reponse_le: new Date().toISOString(), traite_le: new Date().toISOString(),
    resultat_propose: "demande", resultat_final: "interesse", mots: c.mots, rappel: c.rappel ?? aujourdhui,
    reponse_message_id: messageId, objet_conversation: objet,
  }).eq("id", e.id);
  await appliquer(e, { resultat: "interesse", rappel: aujourdhui, raison: null });
  const f = e.demo ? null : (await fichesClients(aujourdhui)).find((x) => x.code === e.code) ?? null;
  const r = redigerProposition(f, objet);
  // Une seule relance en attente par client : la réponse à sa demande remplace la relance classique.
  await sb.from("relances").delete().eq("code", e.code).eq("statut", "a_valider");
  const { error } = await sb.from("relances").insert({
    code: e.code, score: f?.score ?? 100, raisons: ["A demandé une proposition"], statut_client: f?.statut_client ?? "a_relancer",
    modele: r.modele, objet: r.objet, texte: r.texte, envoi_id: e.id,
    verification: f ? verifierChiffres(r, f) : { ok: true, chiffres: ["20"], inconnus: [] }, signaux: null,
  });
  if (error) throw new Error(error.message);
}

// Validation d'une réponse à une demande : Rebond retrouve le message du client dans sa boîte et y répond.
// L'adresse est lue dans la boîte au moment de l'envoi, jamais enregistrée.
export async function repondreDansConversation(envoiId: number, p: { objet: string; texte: string; relanceId: number }) {
  if (!boiteConfiguree()) throw new Error("boîte de Rebond non branchée");
  const { data: e } = await client().from("envois").select("code, demo, reponse_message_id").eq("id", envoiId).single();
  if (!e?.reponse_message_id) throw new Error("message du client introuvable");
  const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: user(), pass: motDePasse() }, logger: false });
  await imap.connect();
  let a: string | null = null;
  const verrou = await imap.getMailboxLock("INBOX");
  try {
    const uids = (await imap.search({ header: { "message-id": e.reponse_message_id } }, { uid: true })) || [];
    if (uids.length) {
      const m = await imap.fetchOne(String(uids[uids.length - 1]), { source: true }, { uid: true });
      if (m && m.source) {
        const mail = await simpleParser(m.source);
        a = mail.replyTo?.value[0]?.address ?? mail.from?.value[0]?.address ?? null;
      }
    }
  } finally {
    verrou.release();
    await imap.logout().catch(() => {});
  }
  if (!a) throw new Error("message du client introuvable dans la boîte de Rebond");
  await envoyerDepuisRebond({ a, objet: p.objet, texte: p.texte, code: e.code, relanceId: p.relanceId, demo: e.demo, enReponseA: e.reponse_message_id });
}
