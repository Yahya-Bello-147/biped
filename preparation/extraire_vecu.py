"""Ce que chaque client a vécu lors de son dernier challenge, pour ouvrir la relance par un petit résumé.

1. Chiffres de l'appli Biped (depuis juin 2026) : participants, équipes, pas, activités, cause.
   Totaux par entreprise uniquement (aucun nom de personne).
2. Sinon, une phrase positive du bilan (section « Résumé » du compte rendu), coupée avant les réserves.

Sortie : sortie/vecu.csv à relire avant de le charger dans la table Supabase « vecu ».
Usage : python extraire_vecu.py "D:\\ESD\\M2\\IA WEEK\\TRI\\1_UTILE"
"""
import re
import sys
from pathlib import Path

import pandas as pd

from extraire_signaux import codes_clients, date_doc, lire_docx, mots, sans_accents, trouver_client

POSITIF = r"engouement|engagement|appreci|succes|enthousias|satisf|cohesion|positi|plaisir|reussi|ambiance|fierte|emulation|mobilisation"
NEGATIF = r"cout|limit|demotiv|trich|difficult|probleme|tension|faible|baisse|manqu|erreur|retard|simples|duree|inegal"
RESERVE = r"\s+(malgr[eé]|cependant|toutefois|bien que|même si|mais)\b|,\s*(mais|cependant|toutefois)\b"


def nom_cle(s):
    return " ".join(mots(str(s)))


def chiffres_appli(racine, noms):
    b, bo = racine / "APPLI_BASE", racine / "APPLI_BACKOFFICE"
    ch = pd.read_csv(b / "challenges.csv")
    ch = ch[ch["date_suppression"].isna() & ~ch["nom"].str.contains("test|interne", case=False)]
    ms = pd.read_csv(b / "memberships.csv")
    ms = ms[ms["date_retrait"].isna()].merge(ch[["challenge_id", "nom", "date_debut", "date_fin"]], on="challenge_id")
    eq = pd.read_csv(bo / "BO_equipes.csv", encoding="utf-8-sig")
    eq["k"] = eq["CHALLENGE"].map(nom_cle) + "|" + eq["NOM"].map(nom_cle)
    ms["k"] = ms["nom"].map(nom_cle) + "|" + ms["equipe"].map(nom_cle)
    ms = ms.merge(eq[["k", "ENTREPRISE"]].drop_duplicates("k"), on="k")
    ac = pd.read_csv(b / "activities.csv", low_memory=False)
    ac = ac[ac["statut_validation"] != "supprimee"].groupby(["challenge_id", "member_id"]).size().rename("nact").reset_index()
    ms = ms.merge(ac, on=["challenge_id", "member_id"], how="left")
    g = ms.groupby(["ENTREPRISE", "nom", "date_debut"]).agg(
        participants=("member_id", "nunique"), equipes=("equipe", "nunique"),
        pas=("pas_total", "sum"), activites=("nact", "sum")).reset_index()
    # La cause du back-office colle titre + association : on garde l'association, connue par challenge_entreprises
    assos = set(pd.read_csv(b / "challenge_entreprises.csv")["association"].dropna()) | set(ASSOCIATIONS)
    assos = sorted(assos, key=len, reverse=True)
    cause = pd.read_csv(bo / "BO_entreprises.csv", encoding="utf-8-sig").drop_duplicates("NOM")
    cause["association"] = cause["CAUSE"].map(lambda c: next((a for a in assos if str(c).strip().endswith(a)), None))
    g = g.merge(cause[["NOM", "association"]], left_on="ENTREPRISE", right_on="NOM", how="left")
    par_nom = {nom_cle(n): c for c, n in noms.items()}
    g["code"] = g["ENTREPRISE"].map(lambda e: par_nom.get(nom_cle(e)))
    g = g.dropna(subset=["code"]).sort_values("date_debut").drop_duplicates("code", keep="last")
    return [{"code": r.code, "source": "appli", "challenge": nom_challenge(r.nom), "mois": r.date_debut[:7],
             "participants": int(r.participants), "equipes": int(r.equipes), "pas": int(r.pas),
             "activites": int(r.activites or 0), "cause": association(r.association), "retour": None} for r in g.itertuples()]


def nom_challenge(n):
    n = re.sub(r"[^\w\s'’/-]", "", n).strip()                     # sans émoji
    n = re.sub(r"\s*-\s*Groupe.*$|\s*-\s*\d{4}$|\s+\d{4}$", "", n)  # sans « - Groupe X » ni l'année
    for s in ["Octobre Rose", "Movember", "Rosember", "SEEPH", "Téléthon", "QVCT"]:
        if s.lower() in n.lower():
            return f"challenge {s}"
    return "challenge Biped"


# Associations vues dans le back-office (la cause y est écrite « slogan + association »)
ASSOCIATIONS = ["Les Extraordinaires", "Persévérance", "Cancer Osons", "La Ligue Contre le Cancer", "La Ligue contre le cancer",
                "Ma Parenthèse", "Fête Le Mur", "AFM-Téléthon", "Alliance Maladies Rares", "Jeune & Rose", "Comité Féminin 49",
                "Association Duo de Coeur", "APF France Handicap", "Parenthèse 53", "Siel Bleu", "Rose Up", "Institut Gustave Roussy",
                "Institut du Sein de Charente Maritime", "Roses en Baie", "Marraine & Vous", "Belle & Bien", "Agir Contre La Maladie"]


def association(a):
    """Nom de l'association soutenue, sauf cause générique ou non définie."""
    if not isinstance(a, str) or re.search(r"non d[eé]finie|belle cause|de votre choix", a, re.I):
        return None
    return re.sub(r"[^\w\s&'’.-]", "", a).strip()


def phrase_bilan(lignes):
    """1re phrase positive de la section Résumé, coupée avant les réserves (« malgré des tensions… »)."""
    texte = " ".join(lignes[1:12])
    texte = re.split(r"Étapes suivantes|Détails", texte)[0]
    # Le résumé colle parfois les phrases et les intertitres (« …cohésion.Engagement et suite… »)
    for ph in re.split(r"(?<=[.!])\s*|(?<=[a-zé])(?=[A-Z][’'a-zé])", texte):
        ph = re.split(RESERVE, ph, maxsplit=1, flags=re.I)[0].strip().rstrip(".")
        t = sans_accents(ph)
        if (re.search(POSITIF, t) and not re.search(NEGATIF, t) and re.search(r"challenge|evenement|participants|equipes|collaborateurs|mobilisation", t)
                and re.search(r"\b(a|ont|est|sont|a ete)\b", t) and 25 <= len(ph) <= 160 and not re.search(r"[A-Z][a-z]+ [A-Z][A-Z]+", ph)):  # pas de « Prénom NOM »
            return ph[0].lower() + ph[1:]
    return None


def main(racine):
    racine = Path(racine)
    noms = codes_clients(racine / "HUBSPOT")
    lignes = chiffres_appli(racine, noms)
    deja = {l["code"] for l in lignes}
    for p in sorted((racine / "COMPTES_RENDUS" / "BILAN CHALLENGE").glob("*.docx")):
        code = trouver_client(p.stem, noms)
        if not code or code in deja:
            continue
        doc = lire_docx(p)
        d, ph = date_doc(doc, p.name), phrase_bilan(doc)
        if d and ph:
            lignes.append({"code": code, "source": "bilan", "challenge": None, "mois": d.strftime("%Y-%m"),
                           "participants": None, "equipes": None, "pas": None, "activites": None, "cause": None, "retour": ph})
            deja.add(code)
    sortie = Path(__file__).parent / "sortie"
    sortie.mkdir(exist_ok=True)
    df = pd.DataFrame(lignes).sort_values("code")
    df.to_csv(sortie / "vecu.csv", index=False, encoding="utf-8-sig")
    print(f"{(df.source == 'appli').sum()} clients avec chiffres de l'appli, {(df.source == 'bilan').sum()} avec une phrase de bilan -> {sortie / 'vecu.csv'}")
    print("Relire la colonne « retour » avant de charger (aucun nom de personne).")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\ESD\M2\IA WEEK\TRI\1_UTILE")
