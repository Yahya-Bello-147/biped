"""
Prépare les données Biped pour l'agent de fidélisation.

À lancer SUR TON PC (les données nominatives ne sortent pas de la machine) :
    python preparer_donnees.py "D:\\ESD\\M2\\IA WEEK\\TRI\\1_UTILE"

Lit : HubSpot (affaires, sociétés, appels, réunions, tâches, dates des notes).
Écrit dans ./sortie :
  - clients.csv, achats.csv, interactions.csv : PSEUDONYMISÉS (code C-001), à charger dans Supabase
  - correspondance_PRIVE.csv : code -> nom réel. NE JAMAIS l'envoyer en ligne ni le committer.
Aucun nom, e-mail, nom d'affaire ou texte libre n'est écrit dans les fichiers à charger.
"""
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

    # 4. Interactions (appels, réunions, tâches) liées à un client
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
                for sid in {str(x) for x in socs}:
                    if sid not in codes:
                        continue
                    lignes.append({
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
                        lignes.append({"code": codes[sid], "type": "note", "date": p.get("hs_timestamp"),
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
    it.sort_values(["code", "date"]).to_csv(sortie / "interactions.csv", index=False)
    s[["code", "hs_object_id", "name"]].rename(columns={"hs_object_id": "hubspot_id", "name": "nom"}) \
        .sort_values("code").to_csv(sortie / "correspondance_PRIVE.csv", index=False)

    print(f"{len(codes)} clients, {len(d)} achats, {len(it)} interactions -> {sortie}")
    print("Rappel : correspondance_PRIVE.csv reste sur ce PC.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\ESD\M2\IA WEEK\TRI\1_UTILE")
