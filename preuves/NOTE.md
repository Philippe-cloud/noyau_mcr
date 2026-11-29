# Note : les preuves horodatées dans la trajectoire MCR

29 novembre 2026 · Philippe Lacassaigne

## Pourquoi des preuves horodatées

Une preuve horodatée atteste qu'un contenu existait sous cette forme exacte à une date donnée. Elle donne une valeur probante au traçage de la trajectoire, sans rien changer à la méthode : on garde le processus (rédaction, relecture, validation), et on ajoute une trace de preuve à ses étapes clés.

- **Ce qu'elle garantit** : le contenu n'a pas été modifié depuis la date de l'horodatage, et cette date est fixée par une autorité indépendante.
- **Ce qu'elle ne garantit pas** : ni qui a validé (il faut pour cela une signature), ni que le contenu est juste. L'autorité reste celle de l'auteure, et la rigueur celle de la vérification dans les textes.
- **Ce qui sort de l'ordinateur** : seule l'empreinte du contenu, jamais le contenu lui-même. L'enregistrement de Mioara ne quitte donc pas l'ordinateur.

## Comment ça marche

Chaque preuve suit le même circuit, en trois temps.

1. **L'empreinte.** On calcule l'empreinte du contenu (SHA-256) : un code de 64 caractères qui change si un seul caractère du fichier change. Le calcul se fait sur l'ordinateur.
2. **L'horodatage.** L'empreinte, et elle seule, est envoyée à une autorité d'horodatage indépendante, selon le standard RFC 3161 : FreeTSA, avec DigiCert en secours. L'autorité renvoie un jeton signé qui lie l'empreinte à une date.
3. **Le registre.** Le jeton est vérifié, puis inscrit dans le registre de preuves du dépôt. Chaque ligne porte l'empreinte de la ligne précédente : modifier une ligne casse la chaîne.

```mermaid
flowchart LR
  subgraph ordi[Sur votre ordinateur]
    F[Le fichier<br/>audio, fiche, pivot] --> E[Son empreinte<br/>SHA-256]
  end
  E --> A[L'autorité<br/>horodatage RFC 3161]
  A --> J[Le jeton<br/>empreinte + date signées]
  J --> R[Le registre de preuves<br/>une ligne par preuve, chaînée]
```

Le fichier reste sur l'ordinateur ; seuls son empreinte et le jeton rejoignent le registre.

## Les étapes où poser une preuve

Six étapes du processus reçoivent une preuve. Seule la dernière est automatique ; les autres se lancent à la main, de préférence le jour même.

| Étape | Ce qu'on horodate | Quand | Comment |
| --- | --- | --- | --- |
| Enregistrement de l'entretien | Le fichier audio, matin et après-midi | Le soir de l'entretien | À la main |
| Transcription | Le fichier texte de la transcription | Dès qu'elle est prête | À la main |
| Fiche vérifiée | L'export JSON de la page Trajectoire de Mioara | Après vérification dans les textes | À la main |
| Relecture | Le même export, relu par Doina | Après la relecture | À la main |
| Validation par l'auteure | Le récapitulatif validé par Mioara | Le jour de la validation | À la main, avec sa signature à terme |
| Version publiée du pivot | Le fichier pivot du dépôt | À chaque nouvelle version | Automatique |

## Mode d'emploi : horodater l'enregistrement de l'entretien

Le soir de l'entretien, une fois les fichiers copiés du téléphone sur l'ordinateur, compter cinq minutes par fichier.

1. **Calculer l'empreinte.** Ouvrir la page [Trajectoire de Mioara](https://philippe-cloud.github.io/noyau_mcr/trajectoire/mioara/). Dans la question concernée, cliquer sur « Calculer » à côté de « Empreinte de l'enregistrement » et choisir le fichier audio. L'empreinte s'affiche ; le fichier n'a pas quitté l'ordinateur. La copier.
2. **Lancer l'horodatage.** Sur GitHub, dans ce dépôt, onglet **Actions**, puis **« Horodatage des preuves »**, puis **« Run workflow »**. Remplir les trois champs :
    - **empreinte** : coller l'empreinte ;
    - **étape** : « enregistrement de l'entretien » ;
    - **libellé** : le nom du fichier, par exemple « MMS_2026-12-02_matin.m4a ».

    Cliquer sur le bouton vert « Run workflow ».
3. **Relever le numéro de preuve.** Une minute plus tard, la preuve est inscrite dans le fichier `preuves/registre.jsonl`, avec son numéro. Le reporter dans la page, champ « N° de preuve dans le registre ».
4. **Garder l'original intact.** Ne jamais modifier le fichier horodaté : le moindre changement, même une réécriture par un logiciel, change l'empreinte. Travailler sur une copie.

Une empreinte déjà inscrite n'est pas horodatée une seconde fois.

## Vérifier une preuve

N'importe qui peut vérifier qu'un fichier correspond à une preuve, sans faire confiance au projet : il suffit du fichier, du jeton et des certificats de l'autorité, tous conservés dans le dépôt.

Depuis le dossier du dépôt, avec OpenSSL installé :

```bash
./outils/verifier_preuve.sh MMS_2026-12-02_matin.m4a preuves/jetons/0002_9f2c1a3b4c5d.tsr
```

- **Réponse attendue** : « Preuve valide : ce contenu existait sous cette forme exacte à la date indiquée. »
- **Si le fichier a changé**, même d'un seul caractère, la vérification échoue.
- **Si l'on n'a que l'empreinte**, on la donne à la place du fichier.

Le nom du jeton figure dans la ligne de la preuve, dans le registre (champ « jeton »).

## Où trouver quoi

La première preuve a été inscrite le 29 novembre 2026 à 18 h 38 (heure de Paris) : le fichier pivot, horodaté par FreeTSA et vérifié à l'émission. Un fichier modifié d'un seul caractère est bien rejeté à la vérification.

| Élément | Emplacement |
| --- | --- |
| Registre des preuves | [preuves/registre.jsonl](registre.jsonl) |
| Jetons d'horodatage | [preuves/jetons/](jetons/) |
| Certificats de l'autorité | [preuves/autorites/FreeTSA/](autorites/FreeTSA/) |
| Lancer un horodatage | [Actions → Horodatage des preuves](https://github.com/Philippe-cloud/noyau_mcr/actions/workflows/horodatage.yml) |
| Outil de vérification | [outils/verifier_preuve.sh](../outils/verifier_preuve.sh) |
| Calcul des empreintes | [Trajectoire de Mioara](https://philippe-cloud.github.io/noyau_mcr/trajectoire/mioara/), bouton « Calculer » |

À terme, la validation par Mioara pourra recevoir sa signature électronique, en plus de l'horodatage : la preuve dira alors aussi qui a validé.

Version en ligne de cette note : <https://claude.ai/artifact/2Pf1NxxTCr7ZUcbtcDGwCi>
