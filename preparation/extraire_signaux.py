"""
Signaux clients tirés des comptes rendus (bilans de challenge et RDV), pour l'agent de fidélisation.

À lancer SUR TON PC, après preparer_donnees.py :
    python extraire_signaux.py "D:\\ESD\\M2\\IA WEEK\\TRI\\1_UTILE"

Lit : COMPTES_RENDUS\\BILAN CHALLENGE et COMPTES_RENDUS\\RDV COMMERCIAUX (notes Gemini .docx),
      HUBSPOT\\hubspot_deals.csv et hubspot_companies_part*.csv (pour retrouver le code client).
Écrit dans ./sortie :
  - signaux.csv : PSEUDONYMISÉ, à charger dans Supabase. Seulement code client, date, type d'échange
    et des étiquettes (intention, freins, date de rappel promise...). Aucun nom, aucune phrase du compte rendu.
  - signaux_PRIVE.csv : la phrase d'où vient chaque étiquette, pour vérifier. NE JAMAIS l'envoyer en ligne.
Pas d'IA : des règles de mots-clés sur les parties « Résumé », « Décisions » et « Étapes suivantes ».
"""
import re
import sys
import unicodedata
import zipfile
from datetime import date
from pathlib import Path
from xml.etree import ElementTree as ET

import pandas as pd

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
MOIS = {"janv": 1, "janvier": 1, "fevr": 2, "fevrier": 2, "mars": 3, "avr": 4, "avril": 4, "mai": 5, "juin": 6,
        "juil": 7, "juillet": 7, "aout": 8, "sept": 9, "septembre": 9, "oct": 10, "octobre": 10, "nov": 11,
        "novembre": 11, "dec": 12, "decembre": 12}
MOTS_VIDES = {"groupe", "group", "sas", "sa", "sarl", "france", "societe", "association", "cabinet", "the", "de",
              "du", "des", "la", "le", "les", "et", "x", "biped", "inter", "intra", "rdv", "bilan", "challenge"}

# --- Règles (mots-clés cherchés dans le texte sans accents, en minuscules) ---
OUI = [r"renouvel", r"reconduction (semestrielle|annuelle|valide)", r"reconduire", r"abonnement annuel[^.]{0,60}decid", r"projet de reconduction", r"reconduction (des|du) challenge",
       r"pret[s]? a renouveler", r"prochain challenge", r"prochaine edition", r"2 challenges annuels",
       r"evenement annuel phare", r"perenni", r"relancer un defi", r"interet pour une collaboration"]
NON = [r"non-reconduction", r"ne pas reconduire", r"impossibilite de reconduire", r"arret probable",
       r"bilan negatif", r"evaluation globale insatisfaisante"]
FREINS = {
    "budget": [r"budget", r"cout", r"financ", r"\bcse\b"],
    "participation faible": [r"faible participation", r"participation (est restee |globale )?faible",
                             r"baisse de participation", r"engagement (des participants )?(a ete )?inegal",
                             r"participation initiale moderee"],
    "calendrier": [r"charge de travail", r"aligner les futures dates"],
    "triche": [r"(cas|soupcons?|perception) de trich", r"fraude"],
    "réorganisation": [r"situation economique", r"changements organisationnels", r"rachat", r"climat d'incertitude"],
}
FREINS_NEGATIFS = {"budget": [r"contrainte", r"baisse", r"limit", r"eleve", r"selon les budgets", r"dependra",
                              r"impossib", r"ajustement"]}
INTERLOCUTEUR = [r"ajouter .{0,40}(boucle|liste de diffusion)", r"transmettre (les )?coordonnees",
                 r"identifier (la )?(personne|contact)", r"nouveau contact",
                 r"responsable .{0,30}dans la boucle"]
RECONTACT = r"(recontact|revenir vers|contacter|planifier|suivi projet|relancer)"


def sans_accents(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").lower()


def mots(s):
    return [m for m in re.findall(r"[a-z0-9]+", sans_accents(s)) if m not in MOTS_VIDES and len(m) > 1]


def lire_docx(p):
    x = ET.fromstring(zipfile.ZipFile(p).read("word/document.xml"))
    paras = ["".join(t.text or "" for t in pp.iter(W + "t")) for pp in x.iter(W + "p")]
    return [q.strip() for q in paras if q.strip()]


def date_doc(lignes, nom):
    m = re.search(r"(\d{4})_(\d{2})_(\d{2})", nom)
    if m:
        return date(int(m[1]), int(m[2]), int(m[3]))
    for l in lignes[:4]:
        t = sans_accents(l)
        m = re.search(r"(\d{1,2}) ([a-z]+)\.? (\d{4})", t) or re.search(r"([a-z]+)\.? (\d{1,2}), (\d{4})", t)
        if not m:
            continue
        a, b, c = m.groups()
        j, mo = (a, b) if a.isdigit() else (b, a)
        if mo in MOIS:
            return date(int(c), MOIS[mo], int(j))
    return None


def sections(lignes):
    """Garde Résumé, Décisions, Étapes suivantes. Coupe avant « Détails » et la transcription."""
    garde = []
    for l in lignes[1:]:
        t = sans_accents(l)
        if t.startswith("details") or "- transcription" in t or t.startswith("transcription terminee"):
            break
        garde.append(l)
    return garde


def date_rappel(phrase, d):
    t = sans_accents(phrase)
    cands = []
    for nom, num in MOIS.items():
        if re.search(rf"\b{nom}\b", t):
            an = d.year if num > d.month else d.year + 1
            cands.append(date(an, num, 5))
    if re.search(r"fin d'?annee", t):
        cands.append(date(d.year, 12, 1) if d.month < 12 else date(d.year + 1, 1, 5))
    if re.search(r"annee prochaine|l'an prochain|2027", t):
        cands.append(date(d.year + 1, 1, 5))
    if re.search(r"rentree", t):
        cands.append(date(d.year if d.month < 9 else d.year + 1, 9, 5))
    return min(cands) if cands else None


def analyser(lignes, d, typ):
    texte = " ".join(lignes)
    t = sans_accents(texte)
    preuves = {}

    def chercher(motifs, cle):
        for m in motifs:
            r = re.search(m, t)
            if r:
                preuves.setdefault(cle, t[max(0, r.start() - 80): r.end() + 80])
                return True
        return False

    # Intention lue seulement dans les bilans : en RDV de vente, « abonnement annuel » décrit l'offre, pas le client
    intention = None
    if typ == "bilan":
        intention = "non" if chercher(NON, "intention") else "oui" if chercher(OUI, "intention") else None
    freins = []
    for nom, motifs in FREINS.items():
        if chercher(motifs, "frein " + nom):
            extrait = preuves["frein " + nom]
            if nom in FREINS_NEGATIFS and not any(re.search(n, extrait) for n in FREINS_NEGATIFS[nom]):
                del preuves["frein " + nom]
                continue
            freins.append(nom)
    rappel = None
    for l in lignes:
        if re.search(RECONTACT, sans_accents(l)):
            r = date_rappel(l, d)
            if r and r > d and (rappel is None or r < rappel):
                rappel, preuves["rappel"] = r, l
    interloc = chercher(INTERLOCUTEUR, "nouvel interlocuteur")
    sat = None
    m = re.search(r"(\d[,.]\d+) sur 5", t)
    if m:
        sat = f"{m[1].replace('.', ',')}/5"
    else:
        m = re.search(r"satisfaction[^.]{0,40}?(\d{2,3}) ?(%|pour ?cent)", t) or \
            re.search(r"(\d{2,3}) ?(%|pour ?cent)[^.]{0,40}(prets? a renouveler|satisf)", t)
        if m:
            sat = f"{m[1]} %"
    return intention, freins, rappel, interloc, sat, preuves


def codes_clients(hs):
    d = pd.read_csv(hs / "hubspot_deals.csv", dtype=str, low_memory=False)
    d = d[d["hs_is_closed_won"].str.lower() == "true"].copy()
    d["societe_id"] = d["hs_primary_associated_company"].str.replace(r"\.0$", "", regex=True)
    d["date"] = pd.to_datetime(d["closedate"].fillna(d["hs_closed_won_date"]).fillna(d["createdate"]),
                               utc=True, errors="coerce", format="ISO8601").dt.strftime("%Y-%m-%d")
    d = d.dropna(subset=["societe_id", "date"])
    premier = d.groupby("societe_id")["date"].min().sort_values()
    codes = {sid: f"C-{i:03d}" for i, sid in enumerate(premier.index, start=1)}
    s = pd.concat([pd.read_csv(p, usecols=["hs_object_id", "name"], dtype=str)
                   for p in sorted(hs.glob("hubspot_companies_part*.csv"))])
    s = s[s["hs_object_id"].isin(codes)].drop_duplicates("hs_object_id")
    return {codes[r.hs_object_id]: r.name for r in s.itertuples() if isinstance(r.name, str)}


GENERIQUES = {"ville", "centre", "clinique", "mairie", "agence", "atelier", "hotel", "institut", "ecole", "pole",
              "communaute", "commune", "conseil", "credit", "mutuelle", "solutions", "services", "industrie",
              "destination", "cci", "cancer", "accompagnement", "ocean", "energies"}


ALIAS = {"cmb": "credit mutuel de bretagne"}  # abréviations vues dans les noms de fichiers


def cles_nom(nom):
    """Façons de reconnaître une entreprise : nom complet, 2 premiers mots collés, 1er mot s'il est distinctif."""
    m = mots(nom.split("|")[0])
    if not m:
        return []
    cles = [" ".join(m), "".join(m[:2])]
    if m[0] not in GENERIQUES and (len(m[0]) >= 4 or (len(m[0]) == 3 and len(m) > 1)):
        cles.append(m[0])
    return [c for c in dict.fromkeys(cles) if len(c.replace(" ", "")) >= 3]


def trouver_client(nom_fichier, noms):
    """Le nom d'entreprise le plus long trouvé dans le nom du fichier (le corps du texte cite trop d'autres noms)."""
    for source in (nom_fichier,):
        m = [ALIAS.get(x, x) for x in mots(source)]
        m = " ".join(m).split()
        espaces, colles = " " + " ".join(m) + " ", "".join(m)
        meilleurs = []
        for code, nom in noms.items():
            for cle in cles_nom(nom):
                if f" {cle} " in espaces or (len(cle) >= 6 and " " not in cle and cle in colles):
                    meilleurs.append((len(cle), code))
        if meilleurs:
            return max(meilleurs)[1]
    return None


def main(racine):
    racine = Path(racine)
    noms = codes_clients(racine / "HUBSPOT")
    sortie = Path(__file__).parent / "sortie"
    sortie.mkdir(exist_ok=True)
    lignes_pub, lignes_priv, non_relies = [], [], []
    for dossier, source in [("BILAN CHALLENGE", "bilan"), ("RDV COMMERCIAUX", "rdv")]:
        for p in sorted((racine / "COMPTES_RENDUS" / dossier).glob("*.docx")):
            lignes = lire_docx(p)
            d = date_doc(lignes, p.name)
            garde = sections(lignes)
            code = trouver_client(p.stem, noms)
            if not code or not d:
                non_relies.append(p.name)
                continue
            typ = "bilan" if source == "bilan" or "bilan" in p.name.lower() else "rdv"
            intention, freins, rappel, interloc, sat, preuves = analyser(garde, d, typ)
            lignes_pub.append({"code": code, "date": d.isoformat(), "source": typ, "intention": intention,
                               "freins": "|".join(freins), "rappel_le": rappel.isoformat() if rappel else None,
                               "nouvel_interlocuteur": interloc, "satisfaction": sat})
            lignes_priv.append({"code": code, "fichier": p.name, **{k: v[:300] for k, v in preuves.items()}})
    pub = pd.DataFrame(lignes_pub).sort_values(["code", "date"])
    pub.to_csv(sortie / "signaux.csv", index=False)
    pd.DataFrame(lignes_priv).to_csv(sortie / "signaux_PRIVE.csv", index=False)
    print(f"{len(pub)} comptes rendus reliés à {pub['code'].nunique()} clients ; {len(non_relies)} sans client "
          f"(prospects ou nom introuvable) -> {sortie}")
    print("Rappel : signaux_PRIVE.csv reste sur ce PC.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\ESD\M2\IA WEEK\TRI\1_UTILE")
