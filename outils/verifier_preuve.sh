#!/usr/bin/env bash
# Vérifie une preuve du registre : ./outils/verifier_preuve.sh <fichier ou empreinte> <jeton .tsr>
# Exemple : ./outils/verifier_preuve.sh MMS_2026-12-02_matin.m4a preuves/jetons/0002_9f2c1a3b4c5d.tsr
set -euo pipefail
cible="$1"; jeton="$2"
if [ -f "$cible" ]; then empreinte=$(sha256sum "$cible" | cut -d' ' -f1); else empreinte="$cible"; fi
echo "Empreinte : $empreinte"
openssl ts -reply -in "$jeton" -text | grep -E "Time stamp|Message data" -A2 | head -8
if openssl ts -verify -digest "$empreinte" -in "$jeton" \
     -CAfile preuves/autorites/FreeTSA/cacert.pem -untrusted preuves/autorites/FreeTSA/tsa.crt >/dev/null 2>&1; then
  echo "Preuve valide : ce contenu existait sous cette forme exacte à la date indiquée."
else
  echo "Vérification impossible ou échouée : l'empreinte ne correspond pas, ou le jeton vient d'une autre autorité."
  exit 1
fi
