# Connecteur « témoin » du noyau MCR

Un serveur MCP (*Model Context Protocol*) qui permet à une IA, Claude ou une autre, d'explorer le corpus de la MCR avec des outils :
`chercher`, `lire_document`, `lire_notion`, `voir_relations`, `lister_questions`, puis `declarer_chemin`.

**Chaque appel est enregistré par le serveur, pas par l'IA** : c'est le chemin réel. Quand l'IA déclare son chemin, la page `/journal` compare :
- les **embellissements** : ce qu'elle dit avoir lu sans l'avoir ouvert ;
- les **citations sans lecture** : ce qu'elle cite dans sa réponse sans l'avoir ouvert ;
- les **omissions** : ce qu'elle a ouvert sans le déclarer ;
- un **accord** entre déclaré et réel (de 0 à 1).

Le serveur ne voit que ce qui passe par lui : s'il manque une source dans le chemin réel, c'est que l'IA l'a prise ailleurs (sa mémoire, le web).

## Mise en ligne (depuis le navigateur, gratuit)

Les intitulés de Cloudflare peuvent varier légèrement.

1. **Créer un compte** sur https://dash.cloudflare.com (offre gratuite).
2. **Créer le stockage du journal** : *Storage & Databases → KV → Create namespace*, nommez-le `noyau-journal`, puis copiez son **identifiant**.
3. **Sur GitHub**, ouvrez `connecteur/wrangler.toml`, cliquez sur le crayon, retirez les `#` des trois dernières lignes, collez l'identifiant à la place de `COLLER_ICI`, puis *Commit changes*.
4. **Dans Cloudflare** : *Workers & Pages → Create → Import a repository*, reliez votre compte GitHub, choisissez `noyau_mcr`, indiquez **`connecteur`** comme dossier racine (*root directory*), puis *Deploy*. Chaque modification du dossier sur GitHub redéploiera le connecteur.
5. **Protéger le journal** : dans le Worker, *Settings → Variables and secrets → Add*, type *Secret*, nom `JOURNAL_KEY`, valeur de votre choix (un mot de passe).
6. **Vérifier** : ouvrez `https://noyau-mcr.<votre-sous-domaine>.workers.dev/`. La page d'accueil donne l'adresse du connecteur et signale si le stockage n'est pas relié.
7. **Relier Claude** : dans Claude, *Paramètres → Connecteurs → Ajouter un connecteur personnalisé*, adresse `https://noyau-mcr.<votre-sous-domaine>.workers.dev/mcp`. (La possibilité d'ajouter un connecteur personnalisé dépend de l'abonnement.)

## Utilisation

Posez à Claude une question sur la MCR en lui demandant d'utiliser le connecteur et de terminer par `declarer_chemin`. Puis ouvrez :

`https://noyau-mcr.<votre-sous-domaine>.workers.dev/journal?cle=<votre JOURNAL_KEY>`

## À savoir

- Le journal (outils appelés, arguments, déclaration de l'IA) est stocké chez Cloudflare, dans votre compte. Il est protégé par la clé, mais n'y mettez rien de confidentiel.
- Offre gratuite de KV : environ 1 000 écritures par jour, largement suffisant pour des essais.
- Version 0.1 : les appels d'une même session sont écrits les uns après les autres ; des appels simultanés pourraient se chevaucher.
- Les résumés et définitions servis sont ceux du corpus, au statut « proposé, non validé » tant que Mioara ne les a pas validés. Pour mettre à jour les données : régénérer `corpus.json` à partir de `corpus/mcr/entrees/corpus_mcr.json`.
- Test local : `node connecteur/test_local.mjs` (Node 22 ou plus) simule une IA qui embellit son chemin.

## Archives étiquetées (v0.3)

Le même serveur accueille des **espaces d'archives** : une organisation, ou un essai, par espace. L'IA y dépose des documents et **propose** leur étiquette ; **seul un humain la valide**, depuis une page web dont l'adresse est distincte de celle de l'IA. L'IA infère ensuite sur les étiquettes et n'ouvre que les documents utiles. Code : `archive.js` ; étiquette : `modeles/etiquette_minimale_mcr_v0.2.schema.json`.

**Comptage du témoin (v0.3.2)** : les étiquettes seulement montrées par `filtrer_etiquettes` ou en tête d'un document ne sont pas exigées dans la déclaration, mais peuvent y figurer ; une liste de recherche ne vaut pas lecture. On peut faire une déclaration par question après avoir tout lu : un appui est juste s'il a été ouvert à un moment de la session, et un oubli est un document ouvert qui ne figure dans aucune déclaration.

**Créer un espace** : ouvrir `https://noyau-mcr.<sous-domaine>.workers.dev/espaces/nouveau?cle=<JOURNAL_KEY>&nom=pilote`. La page affiche trois adresses, une seule fois :
- `…/a/<jeton>/mcp` : connecteur pour l'IA **avec étiquettes** (condition B du test) ;
- `…/a/<jeton>/mcp-sans-etiquettes` : connecteur **documents seuls** (condition A) ;
- `…/a/h/<autre jeton>/` : page **humaine** pour déposer, valider, corriger ou refuser, et exporter les étiquettes.

**Déposer des documents** (page humaine) :
- **des fichiers** PDF, Word (.docx) ou texte, plusieurs à la fois : le texte est extrait **dans le navigateur** (pdf.js, mammoth), sans être réécrit par une IA. Un PDF scanné ne contient pas de texte ;
- **une page web**, par son adresse : le connecteur lit la page une fois et calcule son empreinte ; à chaque ouverture par l'IA, il la relit et signale si elle a changé ou n'est plus accessible (le texte du dépôt reste la référence). Les PDF en ligne sont à télécharger puis déposer comme fichiers ;
- **un lot JSON**, ou un texte collé.

Jusqu'à 400 000 caractères par document (une centaine de pages) ; l'IA lit les longs textes par tranches.

**Outils de l'IA (condition B)** : `filtrer_etiquettes` (point de départ), `lire_etiquette`, `lire_document` (précédé d'un rappel de l'étiquette et d'avertissements : brouillon, périmé, remplacé, non validé, page en ligne modifiée), `chercher`, `deposer_document`, `deposer_lien`, `proposer_etiquette`, `declarer_chemin`. Aucun outil ne permet à l'IA de valider.
**Condition A** : `lister_documents`, `lire_document`, `chercher`, `declarer_chemin`, sans aucune information d'étiquette.

**Règles** :
- une étiquette proposée reste « proposée, non validée » ; une nouvelle proposition sur une étiquette validée est gardée dans l'historique sans l'écraser ;
- une validation est signée (nom, rôle, date) ; si l'humain modifie la proposition, l'étiquette est « corrigée », et l'original reste dans l'historique ;
- `usage.ia = non_autorisee` : l'IA ne voit jamais le texte, dans les deux conditions ;
- quand un document déclare en remplacer un autre, l'ancien est marqué « remplacé par » ;
- l'export JSON contient les étiquettes, pas les textes.

**À savoir** : les textes déposés sont stockés chez Cloudflare, dans votre compte. Pour un essai, n'y mettez que des documents publics ou non confidentiels. Test local : `node connecteur/test_archive.mjs`.
