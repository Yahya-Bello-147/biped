"""
Prépare les données Biped pour l'agent de fidélisation.

À lancer SUR TON PC (les données nominatives ne sortent pas de la machine) :
    python preparer_donnees.py "D:\\ESD\\M2\\IA WEEK\\TRI\\1_UTILE"

Lit : HubSpot (affaires, sociétés, appels, réunions, tâches, dates des notes).
Écrit dans ./sortie :
  - clients.csv, achats.csv, interactions.csv : PSEUDONYMISÉS (code C-001), à charger dans Supabase
  - correspondance_PRIVE.csv : code -> nom réel. NE JAMAIS l'envoyer en ligne ni le committer.
  - resumes_A_RELIRE.csv : les résumés qui partiront en ligne, avec une colonne « a_verifier ». À relire avant l'envoi.
Aucun nom, e-mail ou nom d'affaire n'est écrit dans les fichiers à charger. Pour chaque échange, seuls partent
le titre et la 1re phrase (140 caractères maximum), anonymisés : noms, e-mails, téléphones, liens et nom de
l'entreprise sont remplacés par [contact], [e-mail], [tél], [lien], [client]. Le texte complet reste sur le PC.
"""
import html
import re
import unicodedata
import gzip
import json
import sys
from pathlib import Path

import pandas as pd

PIPELINE_SUR_MESURE = "707027745"   # pipeline HubSpot des offres sur mesure / intra

SAISONS = [  # mot-clé dans le libellé du challenge -> nom de saison lisible
    ("OCTOBRE ROSE", "Octobre Rose"), ("QVCT", "Semaine QVCT (juin)"),
    ("MOVEMBER", "Movember"), ("SEEPH", "SEEPH (novembre)"), ("NOEL", "Challenge de Noël"),
    ("SANTE", "Challenge Santé"), ("TELETHON", "Téléthon"), ("NUMERIQUE", "Challenge Numérique"),
]


def saison(libelle):
    if not isinstance(libelle, str):
        return None
    up = libelle.upper()
    for cle, nom in SAISONS:
        if cle in up:
            return nom
    return None


def lire_csv_parties(dossier, prefixe, colonnes):
    parties = sorted(dossier.glob(f"{prefixe}_part*.csv"))
    return pd.concat(
        [pd.read_csv(p, usecols=lambda c: c in colonnes, dtype=str, low_memory=False) for p in parties],
        ignore_index=True,
    )


# ---------- Résumé court et anonymisé de chaque échange (règles, sans IA) ----------
ETIQUETTES = [  # mot-clé (texte sans accents, minuscules) -> étiquette
    ("Frein : budget", [r"budget", r"\bcout", r"trop cher", r"\bcse\b", r"financ"]),
    ("Devis", [r"devis", r"proposition commerciale", r"\btarif", r"\bprix\b"]),
    ("Devis accepté", [r"devis (accepte|signe|valide)", r"bon de commande", r"\bsigne\b"]),
    ("Bilan", [r"bilan", r"\brecap", r"compte rendu", r"retour d.experience"]),
    ("Participation faible", [r"faible participation", r"participation[^.]{0,25}(faible|baisse|basse)", r"peu de participants", r"baisse de participation"]),
    ("Intéressé", [r"interesse", r"\bpartant", r"veut (refaire|renouveler|continuer)", r"\bok pour\b"]),
    ("Pas intéressé", [r"pas interesse", r"ne souhaite pas", r"ne renouvelle pas", r"pas de suite", r"\brefus"]),
    ("Rappel promis", [r"rappell?e", r"rappeler", r"recontacter", r"revenir vers", r"relancer en", r"\ba rappeler\b"]),
    ("Nouvel interlocuteur", [r"nouveau contact", r"nouvel interlocuteur", r"remplace", r"a quitte", r"successeur"]),
    ("Inscription / lancement", [r"inscription", r"lancement", r"\blien"]),
]
MOTS_AUTORISES = {  # mots avec majuscule qui ne sont pas des noms de personnes
    "biped", "octobre", "rose", "movember", "seeph", "qvct", "telethon", "noel", "challenge", "inter", "intra", "cse", "rh",
    "drh", "qvt", "rse", "pdf", "excel", "teams", "zoom", "meet", "google", "hubspot", "linkedin", "devis", "bilan", "appel",
    "relance", "relancer", "envoyer", "envoi", "rdv", "point", "suivi", "premier", "contact", "la", "le", "les", "un", "une",
    "pierre", "hugues", "client", "contact", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "janvier", "fevrier", "mars",
    "avril", "mai", "juin", "juillet", "aout", "septembre", "novembre", "decembre", "sante", "numerique", "france", "paris",
    "call", "cause", "tech", "team", "squad", "cool", "mise", "controle", "cancer", "fondation", "booster", "united", "heroes",
    "vendee", "paca", "nantes", "belgique", "mayenne", "baule", "lyon", "bordeaux", "lille", "rennes", "angers", "toulouse",
}


def sans_accents(t):
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn").lower()


def texte_brut(t):
    if not isinstance(t, str):
        return ""
    t = re.sub(r"<(br|/p|/div|/li)[^>]*>", ". ", t, flags=re.I)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\s+", " ", t).strip()


def premiere_phrase(t):
    t = texte_brut(t)
    t = re.split(r"-{3,}\s*(message d.origine|original message)|_{5,}|\bDe ?: .{0,80}Envoy", t, flags=re.I)[0]
    # formule de politesse au début (« Bonjour Marie, ») : sans intérêt pour le résumé
    t = re.sub(r"^\s*(bonjour|hello|salut|bonsoir|cher|chère|madame|monsieur)\b[^,.!:]{0,40}[,.!:]+\s*", "", t, flags=re.I)
    m = re.match(r"(.{20,}?[.!?])(\s|$)", t)
    return (m.group(1) if m else t).strip(" .,")


# Tâches créées par les outils d'automatisation (campagnes e-mail, LinkedIn) : pas un vrai échange
AUTOMATIQUE = re.compile(r"(opened|clicked|skipped|deleted|replied|bounced|sent|accepted|visited|enrolled|unsubscribed).{0,40}(from|in|to) campaign|\bcampaign\b|\bsequence\b", re.I)


def anonymiser(t, noms_interdits):
    societes, personnes, entreprises = noms_interdits
    t = re.sub(r"[\w.+-]+@[\w-]+(\.[\w.]+)?", "[e-mail]", t)
    t = re.sub(r"https?://\S+|www\.\S+", "[lien]", t)
    t = re.sub(r"(\+33\s?(\(0\))?|0)\s?[1-9]([\s.-]?\d{2}){4}", "[tél]", t)
    t = re.sub(r"\b(M\.|Mme|Mlle|Monsieur|Madame)\s+[A-ZÀ-Ý][\w'-]+", "[contact]", t)
    if societes is not None:
        t = societes.sub("[client]", t)
    # mot avec majuscule qui est un prénom ou un nom de contact HubSpot -> [contact]
    def nom_propre(m):
        x = sans_accents(m.group(0))
        return "[contact]" if x in personnes else "[entreprise]" if x in entreprises else m.group(0)
    t = re.sub(r"\b[A-ZÀ-Ý][\w'-]+", nom_propre, t)
    # prénom écrit sans majuscule (« relance cassandre ») : seulement s'il n'est jamais un mot courant
    t = re.sub(r"\b[a-zà-ÿ][\w'-]{2,}", lambda m: "[contact]" if sans_accents(m.group(0)) in personnes else m.group(0), t)
    # « Prénom Nom » inconnu (2 mots à majuscule qui ne sont pas des mots courants) -> [contact]
    def personne(m):
        mots = m.group(0).split()
        return m.group(0) if all(sans_accents(x) in MOTS_AUTORISES for x in mots) else "[contact]"
    t = re.sub(r"\b[A-ZÀ-Ý][a-zà-ÿ'-]{1,}(?:[ -][A-ZÀ-Ý][a-zà-ÿ'-]{1,})+\b", personne, t)
    return re.sub(r"\[contact\](?:[ -]\[contact\])+", "[contact]", t)


ABREVIATIONS = [(r"\bOR\b", "Octobre Rose"), (r"\bMOV\b", "Movember"), (r"\bMov\b", "Movember"), (r"\bLK\b", "LinkedIn"),
                (r"\bprez\b", "présentation"), (r"\bcompo\b", "composition")]


def deplier(t):
    for a, b in ABREVIATIONS:
        t = re.sub(a, b, t)
    return t


def couper(t, n=140):
    return t if len(t) <= n else t[: n - 1].rsplit(" ", 1)[0] + "…"


def a_verifier(t):
    # mots avec majuscule au milieu d'une phrase : peut-être un nom oublié, à relire
    doutes = []
    for m in re.finditer(r"(?<![.!?]\s)(?<!^)\b[A-ZÀ-Ý][a-zà-ÿ'-]{2,}\b", t):
        if sans_accents(m.group(0)) not in MOTS_AUTORISES:
            doutes.append(m.group(0))
    return ", ".join(dict.fromkeys(doutes))


def etiquettes(t):
    x = sans_accents(t)
    res = [nom for nom, motifs in ETIQUETTES if any(re.search(m, x) for m in motifs)]
    if "Devis accepté" in res and "Devis" in res:
        res.remove("Devis")
    if "Pas intéressé" in res and "Intéressé" in res:
        res.remove("Intéressé")
    return res


def resumer(titre, corps, noms_interdits):
    if AUTOMATIQUE.search(texte_brut(titre) or premiere_phrase(corps)):
        return "Campagne automatique (e-mail ou LinkedIn)", "", []
    titre = couper(deplier(anonymiser(texte_brut(titre), noms_interdits)), 80)
    resume = couper(deplier(anonymiser(premiere_phrase(corps), noms_interdits)))
    if sans_accents(resume) == sans_accents(titre):
        resume = ""
    return titre, resume, etiquettes(f"{titre} {resume} {texte_brut(corps)}")


def mots_courants(hs):
    """Mots plus souvent écrits en minuscules qu'avec une majuscule dans les échanges : des mots courants, pas des noms."""
    minus, majus = {}, {}
    fichiers = [hs / "Bruts_autres_activites" / f for f in
                ("hubspot_calls_raw.jsonl.gz", "hubspot_meetings_raw.jsonl.gz", "hubspot_tasks_raw.jsonl.gz")]
    fichiers += sorted((hs / "Bruts_notes").glob("hubspot_notes_raw_part*.jsonl.gz"))
    for f in fichiers:
        with gzip.open(f, "rt", encoding="utf-8") as g:
            for ligne in g:
                p = json.loads(ligne).get("properties") or {}
                for k in ("hs_task_subject", "hs_task_body", "hs_call_title", "hs_call_body", "hs_meeting_title",
                          "hs_meeting_body", "hs_note_body"):
                    t = re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+|https?://\S+|www\.\S+", " ", texte_brut(p.get(k)))
                    for mot in re.findall(r"(?<![\w'-])[\wà-ÿÀ-Ý][\w'-]{2,}", t):
                        d = majus if mot[0].isupper() else minus
                        x = sans_accents(mot)
                        d[x] = d.get(x, 0) + 1
    return {m for m, n in minus.items() if n >= 2 and n >= majus.get(m, 0)}


def noms_a_retirer(hs, societes):
    """Noms des entreprises clientes (-> [client]) et prénoms/noms des contacts HubSpot (-> [contact])."""
    vides = {"groupe", "group", "france", "societe", "association", "cabinet", "the", "de", "du", "des", "la", "le", "les", "et"}
    noms = set()
    for nom in societes.dropna():
        noms.add(nom.strip())
        noms |= {m for m in re.findall(r"[\w'-]{4,}", nom) if sans_accents(m) not in vides | MOTS_AUTORISES}
    motif = re.compile(r"(?<![\w])(" + "|".join(re.escape(n) for n in sorted(noms, key=len, reverse=True)) + r")(?![\w])", re.I) if noms else None
    personnes, entreprises = set(), set()
    for f in sorted(hs.glob("hubspot_contacts*.csv")):
        c = pd.read_csv(f, usecols=lambda x: x in {"firstname", "lastname"}, dtype=str, low_memory=False)
        for col in ["lastname", "firstname"]:
            if col in c:
                for n in c[col].dropna().unique():
                    for mot in re.findall(r"[\w'-]{3,}", n):
                        if sans_accents(mot) not in MOTS_AUTORISES:
                            personnes.add(sans_accents(mot))
    # toutes les autres entreprises de HubSpot (prospects, partenaires…) : nom propre -> [entreprise]
    for f in sorted(hs.glob("hubspot_companies_part*.csv")):
        c = pd.read_csv(f, usecols=lambda x: x == "name", dtype=str, low_memory=False)
        for n in c["name"].dropna().unique():
            for mot in re.findall(r"[\w'-]{4,}", n):
                if sans_accents(mot) not in MOTS_AUTORISES | vides:
                    entreprises.add(sans_accents(mot))
    courants = mots_courants(hs)
    return motif, personnes - courants, entreprises - personnes - courants


def jour(s):
    return pd.to_datetime(s, utc=True, errors="coerce", format="ISO8601").dt.strftime("%Y-%m-%d")


def main(racine):
    hs = Path(racine) / "HUBSPOT"
    sortie = Path(__file__).parent / "sortie"
    sortie.mkdir(exist_ok=True)

    # 1. Achats = affaires gagnées
    d = pd.read_csv(hs / "hubspot_deals.csv", dtype=str, low_memory=False)
    d = d[d["hs_is_closed_won"].str.lower() == "true"].copy()
    d["societe_id"] = d["hs_primary_associated_company"].str.replace(r"\.0$", "", regex=True)
    d["date"] = jour(d["closedate"].fillna(d["hs_closed_won_date"]).fillna(d["createdate"]))
    d["montant"] = pd.to_numeric(d["amount"], errors="coerce").fillna(0).round(0)
    d["offre"] = d["pipeline"].map(lambda p: "sur mesure" if p == PIPELINE_SUR_MESURE else "offre principale")
    d["challenge"] = d["challenge_ok"].where(d["challenge_ok"].str.startswith("INTER", na=False))
    d["saison"] = d["challenge"].map(saison)
    d = d.dropna(subset=["societe_id", "date"])

    # 2. Codes clients, dans l'ordre du premier achat
    premier = d.groupby("societe_id")["date"].min().sort_values()
    codes = {sid: f"C-{i:03d}" for i, sid in enumerate(premier.index, start=1)}
    d["code"] = d["societe_id"].map(codes)

    # 3. Sociétés : uniquement des informations non personnelles
    cols = {"hs_object_id", "name", "hs_industry_group", "industry", "hs_employee_range",
            "numberofemployees", "num_associated_contacts", "notes_last_contacted",
            "notes_next_activity_date", "hs_last_booked_meeting_date"}
    s = lire_csv_parties(hs, "hubspot_companies", cols)
    s = s[s["hs_object_id"].isin(codes)].drop_duplicates("hs_object_id")
    s["code"] = s["hs_object_id"].map(codes)
    for c in ["notes_last_contacted", "notes_next_activity_date", "hs_last_booked_meeting_date"]:
        s[c] = jour(s[c])

    # 4. Interactions (appels, réunions, tâches, notes) liées à un client, avec un résumé court anonymisé
    noms_interdits = noms_a_retirer(hs, s["name"])
    CHAMPS = {"appel": ("hs_call_title", "hs_call_body"), "reunion": ("hs_meeting_title", "hs_meeting_body"),
              "tache": ("hs_task_subject", "hs_task_body"), "note": (None, "hs_note_body")}
    lignes = []
    brut = hs / "Bruts_autres_activites"
    for fichier, type_ in [("hubspot_calls_raw.jsonl.gz", "appel"),
                           ("hubspot_meetings_raw.jsonl.gz", "reunion"),
                           ("hubspot_tasks_raw.jsonl.gz", "tache")]:
        with gzip.open(brut / fichier, "rt", encoding="utf-8") as f:
            for ligne in f:
                o = json.loads(ligne)
                if o.get("archived"):
                    continue
                p = o["properties"]
                socs = (o.get("associations_ids") or {}).get("companies") or []
                champ_titre, champ_corps = CHAMPS[type_]
                titre, resume, etq = resumer(p.get(champ_titre), p.get(champ_corps), noms_interdits)
                for sid in {str(x) for x in socs}:
                    if sid not in codes:
                        continue
                    lignes.append({
                        "titre": titre, "resume": resume, "etiquettes": "|".join(etq),
                        "code": codes[sid],
                        "type": type_,
                        "date": p.get("hs_timestamp"),            # date de l'échange ou échéance de la tâche
                        "cree_le": p.get("hs_createdate"),
                        "termine_le": p.get("hs_task_completion_date") if type_ == "tache" else None,
                        "statut": p.get("hs_task_status") or p.get("hs_call_status") or p.get("hs_meeting_outcome"),
                    })
    # notes rattachées à une société (le texte n'est jamais lu ni copié)
    for fichier in sorted((hs / "Bruts_notes").glob("hubspot_notes_raw_part*.jsonl.gz")):
        with gzip.open(fichier, "rt", encoding="utf-8") as f:
            for ligne in f:
                if '"companies"' not in ligne:
                    continue
                o = json.loads(ligne)
                socs = (o.get("associations_ids") or {}).get("companies") or []
                for sid in {str(x) for x in socs}:
                    if sid in codes and not o.get("archived"):
                        p = o["properties"]
                        titre, resume, etq = resumer(None, p.get("hs_note_body"), noms_interdits)
                        if not titre:  # une note n'a pas de titre : sa 1re phrase en tient lieu
                            titre, resume = couper(resume, 80), ""
                        lignes.append({"titre": titre, "resume": resume, "etiquettes": "|".join(etq),
                                       "code": codes[sid], "type": "note", "date": p.get("hs_timestamp"),
                                       "cree_le": p.get("hs_createdate"), "termine_le": None, "statut": None})
    it = pd.DataFrame(lignes)
    for c in ["date", "cree_le", "termine_le"]:
        it[c] = jour(it[c])
    it = it.dropna(subset=["date"]).drop_duplicates()

    # 5. Écriture
    clients = pd.DataFrame({"code": sorted(codes.values())}).merge(
        s[["code", "hs_industry_group", "industry", "hs_employee_range", "numberofemployees",
           "num_associated_contacts", "notes_last_contacted", "notes_next_activity_date",
           "hs_last_booked_meeting_date"]], on="code", how="left")
    clients = clients.rename(columns={
        "hs_industry_group": "secteur_groupe", "industry": "secteur", "hs_employee_range": "taille",
        "numberofemployees": "effectif", "num_associated_contacts": "nb_interlocuteurs",
        "notes_last_contacted": "dernier_contact", "notes_next_activity_date": "prochaine_action",
        "hs_last_booked_meeting_date": "derniere_reunion"})
    clients.to_csv(sortie / "clients.csv", index=False)
    d[["code", "date", "montant", "offre", "challenge", "saison"]].sort_values(["code", "date"]).to_csv(
        sortie / "achats.csv", index=False)
    # Messages types (le même texte envoyé à beaucoup de clients) : sans intérêt pour le résumé
    repetes = it["resume"].value_counts()
    it.loc[it["resume"].isin(repetes[repetes >= 5].index), "resume"] = ""
    repetes = it["titre"].value_counts()
    it.loc[it["titre"].isin(repetes[repetes >= 5].index) & (it["type"] == "note"), "titre"] = "Message type envoyé à plusieurs clients"
    it = it[["code", "type", "date", "cree_le", "termine_le", "statut", "titre", "resume", "etiquettes"]]
    it.sort_values(["code", "date"]).to_csv(sortie / "interactions.csv", index=False)
    # Fichier de contrôle : exactement ce qui partira en ligne, avec les mots à vérifier en premier
    ctrl = it[(it["titre"].fillna("") != "") | (it["resume"].fillna("") != "")].copy()
    ctrl["a_verifier"] = (ctrl["titre"].fillna("") + " " + ctrl["resume"].fillna("")).map(a_verifier)
    ctrl.sort_values(["a_verifier", "code", "date"], ascending=[False, True, True])[
        ["a_verifier", "code", "date", "type", "titre", "resume", "etiquettes"]].to_csv(
        sortie / "resumes_A_RELIRE.csv", index=False, encoding="utf-8-sig")
    s[["code", "hs_object_id", "name"]].rename(columns={"hs_object_id": "hubspot_id", "name": "nom"}) \
        .sort_values("code").to_csv(sortie / "correspondance_PRIVE.csv", index=False)

    print(f"{len(codes)} clients, {len(d)} achats, {len(it)} interactions -> {sortie}")
    print(f"{(ctrl['a_verifier'] != '').sum()} résumés avec un mot à vérifier : ouvre resumes_A_RELIRE.csv (Excel), "
          "corrige si besoin dans interactions.csv, puis envoie interactions.csv.")
    print("Rappel : correspondance_PRIVE.csv reste sur ce PC.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\ESD\M2\IA WEEK\TRI\1_UTILE")
