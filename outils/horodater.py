"""Horodate une empreinte SHA-256 auprès d'une autorité d'horodatage RFC 3161
et l'inscrit dans le registre chaîné preuves/registre.jsonl.

Seule l'empreinte quitte le dépôt : jamais le contenu du fichier.
Lancé par le workflow « Horodatage des preuves » (.github/workflows/horodatage.yml).
"""
import datetime, hashlib, json, os, re, subprocess, sys, urllib.request
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
PREUVES = RACINE / "preuves"
REGISTRE = PREUVES / "registre.jsonl"
PIVOT = RACINE / "corpus/mcr/entrees/corpus_mcr.json"
AUTORITES = [  # (nom, url de requête, certificats pour la vérification)
    ("FreeTSA", "https://freetsa.org/tsr",
     ["https://freetsa.org/files/cacert.pem", "https://freetsa.org/files/tsa.crt"]),
    ("DigiCert", "http://timestamp.digicert.com", []),
]

def sha256_fichier(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for bloc in iter(lambda: f.read(1 << 20), b""):
            h.update(bloc)
    return h.hexdigest()

def lancer(*cmd, entree=None):
    return subprocess.run(cmd, input=entree, capture_output=True, check=True).stdout

def main():
    empreinte = (os.environ.get("EMPREINTE") or "").strip().lower()
    etape = (os.environ.get("ETAPE") or "").strip()[:200]
    libelle = (os.environ.get("LIBELLE") or "").strip()[:300]
    if empreinte:
        if not re.fullmatch(r"[0-9a-f]{64}", empreinte):
            sys.exit("L'empreinte doit compter 64 caractères hexadécimaux (SHA-256).")
        objet = "fichier externe (seule l'empreinte est connue)"
    else:
        empreinte = sha256_fichier(PIVOT)
        objet = f"{PIVOT.relative_to(RACINE)} au commit {os.environ.get('COMMIT', '')[:12]}"
        etape = etape or "version publiée du fichier pivot"
        libelle = libelle or "fichier pivot de la MCR"

    PREUVES.mkdir(exist_ok=True)
    (PREUVES / "jetons").mkdir(exist_ok=True)
    lignes = REGISTRE.read_text(encoding="utf-8").splitlines() if REGISTRE.exists() else []
    if any(json.loads(l).get("empreinte") == empreinte for l in lignes if l.strip()):
        print("Cette empreinte est déjà dans le registre : rien à faire.")
        return
    n = len(lignes) + 1
    precedent = hashlib.sha256(lignes[-1].encode("utf-8")).hexdigest() if lignes else None

    requete = lancer("openssl", "ts", "-query", "-sha256", "-digest", empreinte, "-cert")
    for nom, url, certs in AUTORITES:
        try:
            req = urllib.request.Request(url, data=requete, headers={"Content-Type": "application/timestamp-query"})
            reponse = urllib.request.urlopen(req, timeout=30).read()
            texte = lancer("openssl", "ts", "-reply", "-in", "/dev/stdin", "-text", entree=reponse).decode()
            if "Granted" not in texte:
                raise RuntimeError("jeton refusé")
            date = re.search(r"Time stamp: (.+)", texte).group(1).strip()
            break
        except Exception as e:
            print(f"{nom} indisponible ({e}), autorité suivante.")
    else:
        sys.exit("Aucune autorité d'horodatage n'a répondu.")

    jeton = PREUVES / "jetons" / f"{n:04d}_{empreinte[:12]}.tsr"
    jeton.write_bytes(reponse)
    verifie = None
    if certs:
        dossier = PREUVES / "autorites" / nom
        dossier.mkdir(parents=True, exist_ok=True)
        for u in certs:
            cible = dossier / u.rsplit("/", 1)[1]
            if not cible.exists():
                cible.write_bytes(urllib.request.urlopen(u, timeout=30).read())
        r = subprocess.run(["openssl", "ts", "-verify", "-digest", empreinte, "-in", str(jeton),
                            "-CAfile", str(dossier / "cacert.pem"), "-untrusted", str(dossier / "tsa.crt")],
                           capture_output=True, text=True)
        verifie = r.returncode == 0

    ligne = {"n": n, "etape": etape, "libelle": libelle, "objet": objet,
             "empreinte": "sha256:" + empreinte, "autorite": nom, "date_horodatage": date,
             "jeton": str(jeton.relative_to(RACINE)), "verifie_a_l_emission": verifie,
             "inscrit_le": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
             "precedent": precedent and "sha256:" + precedent}
    with open(REGISTRE, "a", encoding="utf-8") as f:
        f.write(json.dumps(ligne, ensure_ascii=False) + "\n")
    print(json.dumps(ligne, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    main()
