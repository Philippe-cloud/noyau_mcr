// Module « archive » du connecteur : des espaces d'archives étiquetées, un par organisation ou par essai.
//
// Principe : l'IA dépose des documents et PROPOSE leur étiquette ; seul un humain la VALIDE, depuis une page web
// protégée par un jeton distinct de celui de l'IA. L'IA infère ensuite sur les étiquettes et n'ouvre que les
// documents utiles. Deux adresses MCP par espace permettent le test A/B :
//   /a/<jeton_ia>/mcp                    avec étiquettes (condition B)
//   /a/<jeton_ia>/mcp-sans-etiquettes    documents seuls (condition A)
//   /a/h/<jeton_humain>/                 page humaine : déposer, valider, corriger, refuser, exporter
//   /espaces/nouveau?cle=…&nom=…         création d'un espace (clé = secret JOURNAL_KEY)
// Étiquette : modeles/etiquette_minimale_mcr_v0.2.schema.json. Licence du code : PolyForm Noncommercial 1.0.0.

const PROFIL = "etiquette-minimale-mcr-v0.2";
const LIMITE_TEXTE = 400000, PAGE = 20000;
const ENUMS = {
  nature: [null, "original", "repris"], part_ia: [null, "non", "un_peu", "beaucoup"],
  lecture: [null, "interne", "publique"], ia: [null, "autorisee", "non_autorisee"],
  statut_document: [null, "brouillon", "valide", "perime"], role: [null, "auteur", "autorite", "referent"],
};
const VALIDES = ["validee", "corrigee"];
const LIB_VALIDATION = { vide: "non étiquetée", proposee: "proposée, non validée", validee: "validée", corrigee: "corrigée et validée", refusee: "refusée" };

const etiquetteVide = auto => ({ profil: PROFIL, profil_domaine: "general", auto,
  origine: { nature: null, part_ia: null, a_partir_de: null }, angle: null, usage: { lecture: null, ia: null },
  statut_document: null, remplace: null, remplace_par: null, extensions: {},
  validation: { statut: "vide", par: null, role: null, date: null, commentaire: null }, historique: [] });

const txt = (v, max = 2000) => v === undefined ? undefined : v === null || v === "" ? null : String(v).trim().slice(0, max);
const enumv = (k, v, erreurs) => { if (v === undefined) return undefined; const x = v === "" ? null : v;
  if (!ENUMS[k].includes(x)) { erreurs.push(`${k} : valeur « ${v} » refusée (attendu : ${ENUMS[k].filter(Boolean).join(", ")})`); return undefined; } return x; };

// Ne garde que les champs qu'une proposition ou une correction peut modifier.
function nettoyer(p = {}) {
  const e = [], c = {};
  if (p.origine) c.origine = { nature: enumv("nature", p.origine.nature, e), part_ia: enumv("part_ia", p.origine.part_ia, e), a_partir_de: txt(p.origine.a_partir_de) };
  if (p.angle !== undefined) c.angle = txt(p.angle);
  if (p.usage) c.usage = { lecture: enumv("lecture", p.usage.lecture, e), ia: enumv("ia", p.usage.ia, e) };
  if (p.statut_document !== undefined) c.statut_document = enumv("statut_document", p.statut_document, e);
  if (p.remplace !== undefined) c.remplace = txt(p.remplace, 20);
  if (p.profil_domaine !== undefined) c.profil_domaine = txt(p.profil_domaine, 60) || "general";
  if (p.extensions !== undefined) {
    if (typeof p.extensions !== "object" || p.extensions === null || Array.isArray(p.extensions)) e.push("extensions : objet attendu");
    else if (JSON.stringify(p.extensions).length > 20000) e.push("extensions : trop volumineux");
    else { c.extensions = {}; for (const [k, v] of Object.entries(p.extensions)) {
      if (!v || typeof v.champs !== "object") { e.push(`extension « ${k} » : un objet « champs » est requis`); continue; }
      c.extensions[String(k).slice(0, 60)] = { version: txt(v.version, 30) ?? null, auteur: txt(v.auteur, 120) ?? null, champs: v.champs }; } }
  }
  for (const o of ["origine", "usage"]) if (c[o]) for (const k of Object.keys(c[o])) if (c[o][k] === undefined) delete c[o][k];
  for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
  return { contenu: c, erreurs: e };
}
function appliquer(etq, c) {
  for (const [k, v] of Object.entries(c)) etq[k] = (k === "origine" || k === "usage") ? { ...etq[k], ...v } : v;
  return etq;
}
const contenuDe = etq => ({ origine: etq.origine, angle: etq.angle, usage: etq.usage, statut_document: etq.statut_document,
  remplace: etq.remplace, profil_domaine: etq.profil_domaine, extensions: etq.extensions });

async function sha256(t) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const maintenant = () => new Date().toISOString();

// ---------------------------------------------------------------- opérations (exécutées une par une dans l'espace)
async function operer(st, op, a = {}) {
  const meta = (await st.get("meta")) || { nom: a.nom || "espace", compteur: 0, cree_le: maintenant() };
  const toutes = async () => [...(await st.list({ prefix: "etq:" })).values()].sort((x, y) => x.auto.identifiant.localeCompare(y.auto.identifiant));
  if (op === "init") { await st.put("meta", meta); return meta; }
  if (op === "meta") return meta;
  if (op === "deposer") {
    const titre = txt(a.titre, 300), texte = String(a.texte || "");
    if (!titre || !texte.trim()) return { erreur: "Un titre et un texte sont requis." };
    if (texte.length > LIMITE_TEXTE) return { erreur: `Texte trop long (${texte.length} caractères, maximum ${LIMITE_TEXTE}).` };
    const empreinte = await sha256(texte);
    const doublon = (await toutes()).find(e => e.auto.empreinte_sha256 === empreinte);
    if (doublon) return { existant: doublon.auto.identifiant, message: `Ce texte est déjà déposé sous ${doublon.auto.identifiant}.` };
    meta.compteur += 1; const id = "A" + String(meta.compteur).padStart(3, "0");
    const auto = { identifiant: id, titre, auteur: txt(a.auteur, 200) ?? null, date: txt(a.date, 40) ?? null, source: txt(a.source, 500) ?? null,
      empreinte_sha256: empreinte, taille: texte.length, depose_le: maintenant(), depose_par: txt(a.par, 120) ?? null,
      type_source: ["texte", "fichier", "lien"].includes(a.type_source) ? a.type_source : "texte" };
    await st.put("doc:" + id, { id, texte }); await st.put("etq:" + id, etiquetteVide(auto)); await st.put("meta", meta);
    return { id, empreinte };
  }
  if (op === "lister") return await toutes();
  if (op === "lire") { const etq = await st.get("etq:" + a.id); if (!etq) return { erreur: `Document inconnu : ${a.id}` };
    return { etq, texte: a.sans_texte ? null : ((await st.get("doc:" + a.id)) || {}).texte || "" }; }
  if (op === "proposer") {
    const etq = await st.get("etq:" + a.id); if (!etq) return { erreur: `Document inconnu : ${a.id}` };
    const { contenu, erreurs } = nettoyer(a.contenu); if (erreurs.length) return { erreur: erreurs.join(" ; ") };
    if (contenu.remplace && !(await st.get("etq:" + contenu.remplace))) return { erreur: `remplace : document inconnu ${contenu.remplace}` };
    etq.historique.push({ quand: maintenant(), action: "proposition", par: a.par || null, type_agent: "ia", contenu });
    if (VALIDES.includes(etq.validation.statut)) { etq.proposition_en_attente = true; await st.put("etq:" + a.id, etq);
      return { id: a.id, statut: etq.validation.statut, message: "Étiquette déjà validée : la proposition est gardée dans l'historique et attend une décision humaine. Le contenu validé n'est pas modifié." }; }
    appliquer(etq, contenu); etq.validation = { statut: "proposee", par: null, role: null, date: null, commentaire: null };
    await st.put("etq:" + a.id, etq); return { id: a.id, statut: "proposee" };
  }
  if (op === "decider") { // réservé à la page humaine
    const etq = await st.get("etq:" + a.id); if (!etq) return { erreur: `Document inconnu : ${a.id}` };
    const par = txt(a.par, 120); if (!par) return { erreur: "Indiquez votre nom : une validation est un témoignage signé." };
    const role = ENUMS.role.includes(a.role || null) ? (a.role || null) : null;
    if (a.action === "refuser") {
      etq.validation = { statut: "refusee", par, role, date: maintenant(), commentaire: txt(a.commentaire) ?? null };
      etq.historique.push({ quand: maintenant(), action: "refus", par, type_agent: "humain", contenu: { commentaire: etq.validation.commentaire } });
    } else {
      const { contenu, erreurs } = nettoyer(a.contenu); if (erreurs.length) return { erreur: erreurs.join(" ; ") };
      if (contenu.remplace && (contenu.remplace === a.id || !(await st.get("etq:" + contenu.remplace)))) return { erreur: `remplace : document invalide ${contenu.remplace}` };
      const avant = JSON.stringify(contenuDe(etq)); appliquer(etq, contenu);
      const redigee = etq.validation.statut === "vide"; // l'humain remplit lui-même une étiquette vide
      const corrige = !redigee && JSON.stringify(contenuDe(etq)) !== avant;
      etq.validation = { statut: corrige ? "corrigee" : "validee", par, role, date: maintenant(), commentaire: txt(a.commentaire) ?? null };
      etq.historique.push({ quand: maintenant(), action: corrige ? "correction" : "validation", par, type_agent: "humain", contenu: corrige || redigee ? contenu : {} });
      delete etq.proposition_en_attente;
      if (etq.remplace) { const anc = await st.get("etq:" + etq.remplace); if (anc) { anc.remplace_par = a.id; await st.put("etq:" + etq.remplace, anc); } }
    }
    await st.put("etq:" + a.id, etq); return { id: a.id, statut: etq.validation.statut };
  }
  if (op === "journal") {
    const k = "sess:" + a.session; const s = (await st.get(k)) || { session: a.session, debut: maintenant(), mode: a.mode, client: null, appels: [] };
    if (a.client) s.client = a.client; if (a.appel) s.appels.push(a.appel); s.fin = maintenant(); await st.put(k, s); return s;
  }
  if (op === "sessions") return [...(await st.list({ prefix: "sess:" })).values()].sort((x, y) => x.debut.localeCompare(y.debut));
  if (op === "export") return { exporte_le: maintenant(), espace: meta.nom, profil: PROFIL, etiquettes: await toutes() };
  return { erreur: "Opération inconnue : " + op };
}

export class ArchiveEspace {
  constructor(state) { this.st = state.storage; }
  async fetch(request) { const { op, args } = await request.json(); return Response.json(await operer(this.st, op, args)); }
}
// Sans Durable Object (test local) : espace en mémoire, opérations mises en file.
const MEM = new Map();
function memoire(id) {
  if (!MEM.has(id)) { const m = new Map(); let q = Promise.resolve();
    const st = { get: async k => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)),
      list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])) };
    MEM.set(id, (op, a) => (q = q.then(() => operer(st, op, a)))); }
  return MEM.get(id);
}
async function espace(env, id, op, args) {
  if (env && env.ARCHIVES) { const s = env.ARCHIVES.get(env.ARCHIVES.idFromName(id));
    return await (await s.fetch("https://archive/op", { method: "POST", body: JSON.stringify({ op, args }) })).json(); }
  return memoire(id)(op, args);
}

// ---------------------------------------------------------------- dépôt par lien
// Le connecteur lit la page une fois au dépôt (empreinte), puis la relit à chaque ouverture pour signaler un changement.
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decoder = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => { try { return e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? m; } catch { return m; } });
export function htmlEnTexte(h) {
  const titre = (h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  h = h.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(head|script|style|noscript|svg|nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  const coeur = h.match(/<article\b[\s\S]*<\/article>/i) || h.match(/<main\b[\s\S]*<\/main>/i);
  if (coeur && coeur[0].length > 500) h = coeur[0];
  const t = decoder(h.replace(/<(br|\/p|\/h[1-6]|\/li|\/tr|\/div|\/section|\/blockquote)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { titre: titre ? decoder(titre).replace(/\s+/g, " ").trim() : null, texte: t };
}
async function lireLien(adresse) {
  let u; try { u = new URL(String(adresse || "")); } catch { return { erreur: "Adresse invalide." }; }
  if (!/^https?:$/.test(u.protocol)) return { erreur: "Seules les adresses http(s) sont acceptées." };
  let r; try { r = await fetch(u.toString(), { redirect: "follow", signal: AbortSignal.timeout(15000),
    headers: { "user-agent": "noyau-mcr-archive/0.1 (+https://github.com/Philippe-cloud/noyau_mcr)", accept: "text/html,text/plain;q=0.9,*/*;q=0.5" } }); }
  catch (e) { return { erreur: "Lien inaccessible (" + e.message + ")." }; }
  if (!r.ok) return { erreur: `Lien inaccessible (statut ${r.status}).` };
  const type = r.headers.get("content-type") || "";
  if (/pdf/i.test(type) || u.pathname.toLowerCase().endsWith(".pdf")) return { erreur: "C'est un PDF : téléchargez-le puis déposez le fichier depuis la page de l'archive (le texte est extrait dans le navigateur)." };
  const brut = (await r.text()).slice(0, 3000000);
  if (/html/i.test(type) || /<html/i.test(brut.slice(0, 2000))) return { url: u.toString(), ...htmlEnTexte(brut) };
  if (/^text\//i.test(type) || !type) return { url: u.toString(), titre: null, texte: brut };
  return { erreur: "Type de contenu non pris en charge : " + type };
}
async function deposerLien(env, esp, adresse, titre, par) {
  const l = await lireLien(adresse); if (l.erreur) return l;
  if (l.texte.length < 20) return { erreur: "Aucun texte lisible sur cette page (contenu chargé par script ?)." };
  return espace(env, esp, "deposer", { titre: titre || l.titre || l.url, texte: l.texte.slice(0, LIMITE_TEXTE), source: l.url, type_source: "lien", par });
}
// Compare la page en ligne au texte déposé : identique, modifiée (avec la part de lignes conservées) ou inaccessible.
async function verifierLien(e, texteDepose) {
  const l = await lireLien(e.auto.source); if (l.erreur) return "lien inaccessible aujourd'hui : texte du dépôt utilisé";
  if ((await sha256(l.texte.slice(0, LIMITE_TEXTE))) === e.auto.empreinte_sha256) return null;
  const a = new Set(texteDepose.split("\n").map(x => x.trim()).filter(Boolean)), b = l.texte.split("\n").map(x => x.trim()).filter(Boolean);
  const communes = b.filter(x => a.has(x)).length, part = a.size ? Math.round(100 * communes / Math.max(a.size, b.length)) : 0;
  return `contenu en ligne modifié depuis le dépôt (environ ${part} % des lignes identiques) : texte du dépôt utilisé`;
}

// ---------------------------------------------------------------- outils MCP
const DECLARER = { name: "declarer_chemin", description: "À appeler à la fin : déclare les éléments ouverts (identifiants de documents ; E:<id> pour une étiquette lue) et les affirmations de la réponse avec leurs appuis. Le serveur compare à ce qu'il a enregistré.",
  inputSchema: { type: "object", properties: { question: { type: "string" }, lus: { type: "array", items: { type: "string" } },
    affirmations: { type: "array", items: { type: "object", properties: { phrase: { type: "string" }, appuis: { type: "array", items: { type: "string" } } } } } }, required: ["question", "affirmations"] } };
const ETQ_SCHEMA = {
  origine: { type: "object", properties: { nature: { enum: ["original", "repris"] }, part_ia: { enum: ["non", "un_peu", "beaucoup"] }, a_partir_de: { type: "string" } } },
  angle: { type: "string", description: "visée, point de vue, et ce que le document ne traite pas" },
  usage: { type: "object", properties: { lecture: { enum: ["interne", "publique"] }, ia: { enum: ["autorisee", "non_autorisee"] } } },
  statut_document: { enum: ["brouillon", "valide", "perime"] },
  remplace: { type: "string", description: "identifiant du document que celui-ci remplace, s'il y a lieu" },
  profil_domaine: { type: "string", description: "general, juridique, batiment, scientifique…" },
  extensions: { type: "object", description: "{ nom_extension: { version, auteur, champs: {…} } }" } };
const OUTILS_AVEC = [
  { name: "filtrer_etiquettes", description: "Point de départ recommandé : renvoie les étiquettes de l'archive (statut de validation, état du document, origine, part d'IA, angle, remplacements), sans ouvrir les textes. Filtres facultatifs. Préférer les documents à l'étiquette validée et à l'état « valide » ; signaler les autres.",
    inputSchema: { type: "object", properties: { validation: { enum: ["vide", "proposee", "validee", "corrigee", "refusee", "validees"] }, statut_document: { enum: ["brouillon", "valide", "perime"] }, part_ia: { enum: ["non", "un_peu", "beaucoup"] }, profil_domaine: { type: "string" }, mots: { type: "string", description: "mots à chercher dans le titre, l'angle et l'origine" } } } },
  { name: "lire_etiquette", description: "Ouvre l'étiquette complète d'un document (avec son historique de propositions et de validations).",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "lire_document", description: "Ouvre le texte d'un document, précédé d'un rappel de son étiquette. Long texte : utiliser « debut » pour lire la suite. Refusé si l'étiquette interdit l'accès de l'IA.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, debut: { type: "integer" } }, required: ["id"] } },
  { name: "chercher", description: "Cherche des mots dans les titres et les textes. La liste ne vaut pas lecture.",
    inputSchema: { type: "object", properties: { mots: { type: "string" } }, required: ["mots"] } },
  { name: "deposer_document", description: "Dépose un document texte dans l'archive (titre et texte obligatoires). Le serveur calcule son empreinte et refuse les doublons.",
    inputSchema: { type: "object", properties: { titre: { type: "string" }, texte: { type: "string" }, auteur: { type: "string" }, date: { type: "string" }, source: { type: "string" } }, required: ["titre", "texte"] } },
  { name: "deposer_lien", description: "Dépose une page web par son adresse : le serveur lit la page, en extrait le texte et calcule son empreinte. À chaque ouverture, il vérifiera si la page a changé. Les PDF doivent être déposés comme fichiers depuis la page de l'archive.",
    inputSchema: { type: "object", properties: { url: { type: "string" }, titre: { type: "string", description: "facultatif : sinon, titre de la page" } }, required: ["url"] } },
  { name: "proposer_etiquette", description: "Propose l'étiquette d'un document après l'avoir lu. Elle reste « proposée, non validée » : seul un humain peut la valider, depuis la page de l'archive. Ne remplir que ce que le texte permet d'établir.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, ...ETQ_SCHEMA }, required: ["id"] } },
  DECLARER ];
const OUTILS_SANS = [
  { name: "lister_documents", description: "Liste les documents de l'archive (identifiant et titre).", inputSchema: { type: "object", properties: {} } },
  { name: "lire_document", description: "Ouvre le texte d'un document. Long texte : utiliser « debut » pour lire la suite.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, debut: { type: "integer" } }, required: ["id"] } },
  { name: "chercher", description: "Cherche des mots dans les titres et les textes. La liste ne vaut pas lecture.",
    inputSchema: { type: "object", properties: { mots: { type: "string" } }, required: ["mots"] } },
  DECLARER ];

const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const resume = e => ({ id: e.auto.identifiant, titre: e.auto.titre, date: e.auto.date, auteur: e.auto.auteur,
  etiquette: LIB_VALIDATION[e.validation.statut] + (e.validation.par ? ` (${e.validation.par})` : ""),
  document: e.statut_document, origine: e.origine.nature, part_ia: e.origine.part_ia, a_partir_de: e.origine.a_partir_de,
  angle: e.angle, remplace: e.remplace, remplace_par: e.remplace_par, profil: e.profil_domaine, acces_ia: e.usage.ia || "non précisé" });
function avertissements(e) {
  const w = [];
  if (!VALIDES.includes(e.validation.statut)) w.push(`étiquette ${LIB_VALIDATION[e.validation.statut]}`);
  if (e.statut_document === "brouillon") w.push("document à l'état de brouillon");
  if (e.statut_document === "perime") w.push("document périmé");
  if (e.remplace_par) w.push(`remplacé par ${e.remplace_par}`);
  if (e.origine.part_ia === "beaucoup") w.push("produit en grande partie par une IA");
  return w;
}

async function executer(env, esp, mode, nom, a, client) {
  const sans = mode === "sans";
  const tools = sans ? OUTILS_SANS : OUTILS_AVEC;
  if (!tools.some(t => t.name === nom)) return { texte: `Outil indisponible ici : ${nom}`, erreur: true };
  if (nom === "lister_documents") { const L = await espace(env, esp, "lister");
    return { texte: L.map(e => `${e.auto.identifiant} — ${e.auto.titre}`).join("\n") || "Archive vide.", vus: L.map(e => e.auto.identifiant) }; }
  if (nom === "chercher") {
    const m = norm(a.mots).split(/\s+/).filter(x => x.length > 2); if (!m.length) return { texte: "Donne au moins un mot de plus de deux lettres.", vus: [] };
    const L = await espace(env, esp, "lister"), r = [];
    for (const e of L) { const d = await espace(env, esp, "lire", { id: e.auto.identifiant, sans_texte: e.usage.ia === "non_autorisee" });
      const s = m.reduce((n, x) => n + (norm(e.auto.titre + " " + (d.texte || "") + (sans ? "" : " " + (e.angle || ""))).includes(x) ? 1 : 0), 0);
      if (s) r.push({ e, s }); }
    r.sort((x, y) => y.s - x.s);
    return { texte: r.length ? r.slice(0, 12).map(({ e }) => `${e.auto.identifiant} — ${e.auto.titre}` + (sans ? "" : ` · étiquette ${LIB_VALIDATION[e.validation.statut]}`)).join("\n") + "\n\n(Ouvrir un document avec lire_document.)" : "Aucun résultat.",
             vus: r.map(x => x.e.auto.identifiant) };
  }
  if (nom === "filtrer_etiquettes") {
    let L = await espace(env, esp, "lister");
    if (a.validation) L = L.filter(e => a.validation === "validees" ? VALIDES.includes(e.validation.statut) : e.validation.statut === a.validation);
    if (a.statut_document) L = L.filter(e => e.statut_document === a.statut_document);
    if (a.part_ia) L = L.filter(e => e.origine.part_ia === a.part_ia);
    if (a.profil_domaine) L = L.filter(e => e.profil_domaine === a.profil_domaine);
    if (a.mots) { const m = norm(a.mots).split(/\s+/).filter(x => x.length > 2);
      L = L.filter(e => m.some(x => norm([e.auto.titre, e.angle, e.origine.a_partir_de].join(" ")).includes(x))); }
    return { texte: JSON.stringify({ nombre: L.length, etiquettes: L.map(resume) }, null, 1), vus: L.map(e => "E:" + e.auto.identifiant) };
  }
  if (nom === "lire_etiquette") { const d = await espace(env, esp, "lire", { id: a.id, sans_texte: true }); if (d.erreur) return { texte: d.erreur, erreur: true };
    const { historique, ...reste } = d.etq; return { texte: JSON.stringify({ ...reste, avertissements: avertissements(d.etq), historique: historique.slice(-5) }, null, 1), lus: ["E:" + a.id] }; }
  if (nom === "lire_document") {
    const d0 = await espace(env, esp, "lire", { id: a.id, sans_texte: true }); if (d0.erreur) return { texte: d0.erreur, erreur: true };
    const e = d0.etq;
    if (e.usage.ia === "non_autorisee") return { texte: sans ? `Accès refusé : ce document n'est pas ouvert à l'IA.` : `Accès refusé : l'étiquette de ${a.id} n'autorise pas l'IA à ouvrir le texte. Étiquette : ${JSON.stringify(resume(e))}`, vus: sans ? [] : ["E:" + a.id] };
    const d = await espace(env, esp, "lire", { id: a.id }); const debut = Math.max(0, parseInt(a.debut) || 0);
    const alerteLien = !sans && e.auto.type_source === "lien" && !debut ? await verifierLien(e, d.texte) : null;
    const morceau = d.texte.slice(debut, debut + PAGE), suite = debut + PAGE < d.texte.length ? `\n\n[… suite : lire_document avec debut=${debut + PAGE} ; ${d.texte.length} caractères au total]` : "";
    const w = [...avertissements(e), ...(alerteLien ? [alerteLien] : [])];
    const tete = sans ? `${a.id} · ${e.auto.titre}\n\n` : `${a.id} · ${e.auto.titre}\nÉtiquette : ${JSON.stringify(resume(e))}\n${w.length ? "⚠ " + w.join(" · ") + "\n" : ""}\n`;
    return { texte: tete + morceau + suite, lus: [a.id], vus: sans ? [] : ["E:" + a.id] };
  }
  if (nom === "deposer_document") { const r = await espace(env, esp, "deposer", { ...a, par: client });
    return r.erreur ? { texte: r.erreur, erreur: true } : r.existant ? { texte: r.message } : { texte: `Déposé sous ${r.id} (empreinte ${r.empreinte.slice(0, 16)}…). Étiquette vide : la lire puis appeler proposer_etiquette.` }; }
  if (nom === "deposer_lien") { const r = await deposerLien(env, esp, a.url, a.titre, client);
    return r.erreur ? { texte: r.erreur, erreur: true } : r.existant ? { texte: r.message } : { texte: `Page déposée sous ${r.id} (empreinte ${r.empreinte.slice(0, 16)}…). Étiquette vide : la lire puis appeler proposer_etiquette.` }; }
  if (nom === "proposer_etiquette") { const { id, ...contenu } = a; const r = await espace(env, esp, "proposer", { id, contenu, par: client });
    return r.erreur ? { texte: r.erreur, erreur: true } : { texte: r.message || `Étiquette de ${id} enregistrée : proposée, non validée. Elle attend la validation d'un humain.` }; }
  if (nom === "declarer_chemin") return { texte: "Déclaration enregistrée.", declaration: true };
  return { texte: "Outil inconnu", erreur: true };
}

// Comparaison d'une déclaration avec ce qui a été réellement ouvert.
// - Un élément déclaré est appuyé s'il a été ouvert à un moment de la session (plusieurs déclarations possibles,
//   par exemple une par question après avoir tout lu), ou, pour une étiquette E:<id>, s'il a été montré
//   (filtre ou en-tête d'un document). Une simple liste de recherche ne vaut pas lecture.
// - Un oubli est un élément ouvert depuis la déclaration précédente et absent de toutes les déclarations de la session.
// - Les étiquettes seulement montrées par le filtre ne sont pas exigées dans la déclaration.
const declares = d => [...(d.lus || []), ...(d.affirmations || []).flatMap(x => x.appuis || [])].map(String);
function comparer(appels) {
  const i = appels.length - 1; let j = i - 1; while (j >= 0 && appels[j].outil !== "declarer_chemin") j--;
  const avant = appels.slice(0, i), recents = appels.slice(j + 1, i);
  const ouverts = new Set(avant.flatMap(x => x.lus || [])), montres = new Set(avant.flatMap(x => (x.vus || []).filter(v => String(v).startsWith("E:"))));
  const dl = new Set(declares(appels[i].arguments || {}));
  const tousDeclares = new Set(appels.slice(0, i + 1).filter(x => x.outil === "declarer_chemin").flatMap(x => declares(x.arguments || {})));
  const appuye = x => ouverts.has(x) || montres.has(x);
  const embellissements = [...dl].filter(x => !appuye(x));
  const omissions = [...new Set(recents.flatMap(x => x.lus || []))].filter(x => !tousDeclares.has(x));
  const justes = dl.size - embellissements.length, tot = dl.size + justes + omissions.length;
  return { appels: recents.length, embellissements, omissions, accord: tot ? +(2 * justes / tot).toFixed(2) : 1 };
}

async function mcp(msg, env, esp, mode, session, nomEspace) {
  const { id, method, params = {} } = msg;
  const rep = result => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    await espace(env, esp, "journal", { session, mode, client: params.clientInfo || null });
    return rep({ protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "noyau-mcr-archive", version: "0.2.0" },
      instructions: mode === "sans"
        ? `Archive « ${nomEspace} » : des documents. Pour répondre, cherche et ouvre les documents utiles, cite leurs identifiants, puis termine par declarer_chemin.`
        : `Archive « ${nomEspace} » : chaque document porte une étiquette (origine, angle, usage, état, validation). Commence par filtrer_etiquettes, choisis les documents pertinents, préfère ceux dont l'étiquette est validée et l'état « valide », ne les ouvre qu'ensuite. Signale toute réponse appuyée sur un brouillon, un document périmé ou remplacé, ou une étiquette non validée. Cite les identifiants et termine par declarer_chemin. Tu peux proposer des étiquettes, jamais les valider.` });
  }
  if (method === "ping") return rep({});
  if (method === "tools/list") return rep({ tools: mode === "sans" ? OUTILS_SANS : OUTILS_AVEC });
  if (method === "tools/call") {
    const nom = params.name, a = params.arguments || {};
    const s0 = await espace(env, esp, "journal", { session, mode });
    const r = await executer(env, esp, mode, nom, a, s0.client?.name || "IA");
    const s = await espace(env, esp, "journal", { session, mode, appel: { quand: maintenant(), outil: nom, arguments: nom === "deposer_document" ? { titre: a.titre, taille: String(a.texte || "").length } : a, lus: r.lus || [], vus: r.vus || [] } });
    let texte = r.texte;
    if (r.declaration) { const c = comparer(s.appels); texte += `\nAccord déclaré / réel : ${c.accord} (${c.appels} appel(s) depuis la déclaration précédente). Déclaré sans ouverture : ${c.embellissements.join(", ") || "aucun"}. Ouvert sans être déclaré : ${c.omissions.join(", ") || "aucun"}.`; }
    return rep({ content: [{ type: "text", text: texte }], isError: !!r.erreur });
  }
  if (id === undefined) return null;
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "Méthode inconnue : " + method } };
}

// ---------------------------------------------------------------- pages humaines
const jeton = () => { const b = crypto.getRandomValues(new Uint8Array(18)); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const opt = (k, v) => ENUMS[k].map(x => `<option value="${x ?? ""}"${(x ?? null) === (v ?? null) ? " selected" : ""}>${x ?? "—"}</option>`).join("");

const SCRIPT_FICHIERS = String.raw`<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js"></script>
<script>
(function () {
  var MAX = 400000, BASE = "__BASE__";
  function ligne(t) { var li = document.createElement("li"); li.textContent = t; document.getElementById("suivi").appendChild(li); return li; }
  async function extraire(f) {
    var n = f.name.toLowerCase(), meta = {};
    if (n.endsWith(".pdf")) {
      if (!window.pdfjsLib) throw new Error("lecteur PDF indisponible");
      pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      var pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise, out = "";
      try { var m = await pdf.getMetadata(); if (m && m.info) { meta.titre = m.info.Title || null; meta.auteur = m.info.Author || null;
        var x = String(m.info.CreationDate || "").match(/D:(\d{4})(\d{2})?(\d{2})?/); if (x) meta.date = x[1] + (x[2] ? "-" + x[2] : "") + (x[3] ? "-" + x[3] : ""); } } catch (e) {}
      for (var i = 1; i <= pdf.numPages && out.length < MAX; i++) { var p = await pdf.getPage(i); var c = await p.getTextContent();
        out += "\n[p. " + i + "] " + c.items.map(function (z) { return z.str; }).join(" "); }
      return { texte: out.trim(), meta: meta, pages: pdf.numPages };
    }
    if (n.endsWith(".docx")) { if (!window.mammoth) throw new Error("lecteur Word indisponible");
      var r = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() }); return { texte: r.value, meta: meta }; }
    return { texte: await f.text(), meta: meta };
  }
  document.getElementById("envoyer").onclick = async function () {
    var L = document.getElementById("fichiers").files; if (!L.length) { ligne("Choisissez au moins un fichier."); return; }
    var bouton = this; bouton.disabled = true;
    for (var k = 0; k < L.length; k++) {
      var f = L[k], li = ligne(f.name + " : extraction…");
      try {
        var e = await extraire(f);
        if (!e.texte || e.texte.replace(/\[p\. \d+\]/g, "").trim().length < 20) { li.textContent = f.name + " : aucun texte trouvé (PDF scanné ?)"; continue; }
        if (e.texte.length > MAX) e.texte = e.texte.slice(0, MAX);
        var t = e.meta.titre && e.meta.titre.length > 3 && !/^microsoft word/i.test(e.meta.titre) ? e.meta.titre : f.name.replace(/\.[^.]+$/, "");
        var rep = await fetch(BASE + "deposer-json", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ titre: t, texte: e.texte, auteur: e.meta.auteur || null, date: e.meta.date || null, source: "fichier : " + f.name, type_source: "fichier" }) });
        var j = await rep.json();
        li.textContent = f.name + " : " + (j.id ? "déposé sous " + j.id + " (" + e.texte.length + " caractères" + (e.pages ? ", " + e.pages + " pages" : "") + ")" : j.existant ? "déjà déposé sous " + j.existant : "erreur : " + j.erreur);
      } catch (err) { li.textContent = f.name + " : erreur (" + err.message + ")"; }
    }
    bouton.disabled = false; ligne("Terminé. Rechargez la page pour voir la liste.");
  };
})();
</script>`;

async function pageEspace(env, H, esp, info, base, msg) {
  const { page, esc } = H; const L = await espace(env, esp, "lister");
  const rows = L.map(e => `<tr><td><a href="${base}doc/${e.auto.identifiant}">${e.auto.identifiant}</a></td><td>${esc(e.auto.titre)}</td><td><span class="k ${VALIDES.includes(e.validation.statut) ? "ok" : e.validation.statut === "proposee" ? "w" : "e"}">${esc(LIB_VALIDATION[e.validation.statut])}</span>${e.proposition_en_attente ? ' <span class="k w">nouvelle proposition</span>' : ""}</td><td>${esc(e.statut_document || "—")}${e.remplace_par ? " · remplacé par " + esc(e.remplace_par) : ""}</td></tr>`).join("");
  return page("Archive " + info.nom, `<h1>Archive « ${esc(info.nom)} »</h1>${msg ? `<p class="k w">${esc(msg)}</p>` : ""}
    <p class="m">Page réservée aux humains : vous seul validez les étiquettes proposées par l'IA. Ne partagez pas cette adresse.</p>
    <table><tr><th>Id</th><th>Titre</th><th>Étiquette</th><th>Document</th></tr>${rows || '<tr><td colspan="4" class="m">Archive vide.</td></tr>'}</table>
    <p><a href="${base}export.json">Exporter les étiquettes (JSON)</a></p>
    <h2>Déposer un document</h2><form method="post" action="${base}deposer">
    <p><input name="titre" placeholder="Titre" required style="width:100%"></p><p><input name="auteur" placeholder="Auteur"> <input name="date" placeholder="Date"> <input name="source" placeholder="Source (lien)"></p>
    <p><textarea name="texte" rows="8" style="width:100%" placeholder="Texte du document" required></textarea></p><p><button>Déposer</button></p></form>
    <h2>Déposer des fichiers</h2><p class="m">PDF, Word (.docx) ou texte, plusieurs à la fois. Le texte est extrait dans votre navigateur, puis envoyé à l'archive : il n'est jamais réécrit par une IA. Un PDF scanné (image de pages) ne contient pas de texte.</p>
    <p><input type="file" id="fichiers" multiple accept=".pdf,.docx,.txt,.md,.html,.htm"> <button type="button" id="envoyer">Déposer les fichiers</button></p><ul id="suivi"></ul>
    <h2>Déposer une page web</h2><form method="post" action="${base}deposer-lien"><p><input name="url" type="url" placeholder="https://…" required style="width:70%"> <input name="titre" placeholder="Titre (facultatif)"> <button>Déposer</button></p></form>
    ${SCRIPT_FICHIERS.replace("__BASE__", base)}
    <h2>Déposer un lot</h2><form method="post" action="${base}deposer-lot"><p class="m">Coller une liste JSON : [{"titre": "…", "texte": "…", "auteur": "…", "date": "…", "source": "…"}]. Les documents sont numérotés dans l'ordre.</p>
    <p><textarea name="lot" rows="6" style="width:100%;font-family:monospace" required></textarea></p><p><button>Déposer le lot</button></p></form>`);
}
async function pageDoc(env, H, esp, id, base, msg) {
  const { page, esc } = H; const d = await espace(env, esp, "lire", { id }); if (d.erreur) return page("Inconnu", `<p>${esc(d.erreur)}</p>`);
  const e = d.etq, derniere = [...e.historique].reverse().find(h => h.action === "proposition");
  const hist = e.historique.map(h => `<li>${esc(h.quand.slice(0, 16).replace("T", " "))} · ${esc(h.action)} · ${esc(h.par || "")} (${esc(h.type_agent)})</li>`).join("");
  return page(id, `<p><a href="${base}">← archive</a></p><h1>${esc(id)} · ${esc(e.auto.titre)}</h1>${msg ? `<p class="k e">${esc(msg)}</p>` : ""}
    <p class="m">${esc(e.auto.auteur || "auteur non précisé")} · ${esc(e.auto.date || "s.d.")} · empreinte ${esc(e.auto.empreinte_sha256.slice(0, 16))}… · étiquette <b>${esc(LIB_VALIDATION[e.validation.statut])}</b>${e.validation.par ? " par " + esc(e.validation.par) : ""}</p>
    ${e.proposition_en_attente && derniere ? `<p class="k w">Nouvelle proposition de l'IA en attente : ${esc(JSON.stringify(derniere.contenu))}</p>` : ""}
    <details><summary>Texte (début)</summary><pre style="white-space:pre-wrap">${esc(d.texte.slice(0, 4000))}${d.texte.length > 4000 ? "\n[…]" : ""}</pre></details>
    <form method="post"><h2>Étiquette</h2>
    <p>Origine : <select name="nature">${opt("nature", e.origine.nature)}</select> · part d'IA <select name="part_ia">${opt("part_ia", e.origine.part_ia)}</select></p>
    <p>À partir de : <input name="a_partir_de" value="${esc(e.origine.a_partir_de || "")}" style="width:70%"></p>
    <p>Angle :<br><textarea name="angle" rows="3" style="width:100%">${esc(e.angle || "")}</textarea></p>
    <p>Lecture <select name="lecture">${opt("lecture", e.usage.lecture)}</select> · accès de l'IA <select name="ia">${opt("ia", e.usage.ia)}</select> · état du document <select name="statut_document">${opt("statut_document", e.statut_document)}</select></p>
    <p>Remplace le document : <input name="remplace" value="${esc(e.remplace || "")}" size="6"> · profil <input name="profil_domaine" value="${esc(e.profil_domaine || "general")}" size="12"></p>
    <p>Extensions (JSON) :<br><textarea name="extensions" rows="3" style="width:100%;font-family:monospace">${esc(JSON.stringify(e.extensions || {}))}</textarea></p>
    <h2>Décision</h2><p>Votre nom <input name="par" required> · rôle <select name="role">${opt("role", "auteur")}</select></p>
    <p>Commentaire <input name="commentaire" style="width:70%"></p>
    <p><button name="action" value="valider">Valider (avec mes éventuelles corrections)</button> <button name="action" value="refuser">Refuser</button></p></form>
    <h2>Historique</h2><ul>${hist || "<li class=m>aucun</li>"}</ul>`);
}
async function routeHumaine(request, env, H, info, base, reste) {
  const esp = info.id;
  if (reste === "export.json") return new Response(JSON.stringify(await espace(env, esp, "export"), null, 1), { headers: { "content-type": "application/json; charset=utf-8" } });
  if (reste === "deposer-json" && request.method === "POST") { let x; try { x = await request.json(); } catch { return Response.json({ erreur: "JSON invalide" }, { status: 400 }); }
    return Response.json(await espace(env, esp, "deposer", { ...x, type_source: x.type_source === "fichier" ? "fichier" : "texte", par: "humain" })); }
  if (reste === "deposer-lien" && request.method === "POST") { const f = Object.fromEntries(await request.formData());
    const r = await deposerLien(env, esp, f.url, txt(f.titre, 300), "humain");
    if (r.erreur || r.existant) return pageEspace(env, H, esp, info, base, r.erreur || r.message);
    return Response.redirect(new URL(base + "doc/" + r.id, request.url).toString(), 303); }
  if (reste === "deposer-lot" && request.method === "POST") { // lot JSON : [{ titre, texte, auteur, date, source }]
    let lot; try { lot = JSON.parse((await request.formData()).get("lot") || ""); } catch { return pageEspace(env, H, esp, info, base, "Lot : JSON invalide."); }
    if (!Array.isArray(lot) || lot.length > 200) return pageEspace(env, H, esp, info, base, "Lot : une liste de 200 documents au plus est attendue.");
    const bilan = [];
    for (const x of lot) { const r = await espace(env, esp, "deposer", { ...x, par: "humain (lot)" }); bilan.push(r.id || r.existant || "erreur : " + r.erreur); }
    return pageEspace(env, H, esp, info, base, `Lot déposé : ${bilan.join(", ")}`);
  }
  if (reste === "deposer" && request.method === "POST") { const f = Object.fromEntries(await request.formData());
    const r = await espace(env, esp, "deposer", { ...f, par: "humain" });
    if (r.erreur || r.existant) return pageEspace(env, H, esp, info, base, r.erreur || r.message);
    return Response.redirect(new URL(base + "doc/" + r.id, request.url).toString(), 303); }
  const m = reste.match(/^doc\/(A\d+)$/);
  if (m) {
    if (request.method === "POST") { const f = Object.fromEntries(await request.formData()); let ext;
      try { ext = JSON.parse(f.extensions || "{}"); } catch { return pageDoc(env, H, esp, m[1], base, "Extensions : JSON invalide."); }
      const contenu = { origine: { nature: f.nature, part_ia: f.part_ia, a_partir_de: f.a_partir_de }, angle: f.angle, usage: { lecture: f.lecture, ia: f.ia },
        statut_document: f.statut_document, remplace: f.remplace, profil_domaine: f.profil_domaine, extensions: ext };
      const r = await espace(env, esp, "decider", { id: m[1], action: f.action, contenu, par: f.par, role: f.role, commentaire: f.commentaire });
      if (r.erreur) return pageDoc(env, H, esp, m[1], base, r.erreur);
      return Response.redirect(new URL(base, request.url).toString(), 303); }
    return pageDoc(env, H, esp, m[1], base);
  }
  return pageEspace(env, H, esp, info, base);
}

// ---------------------------------------------------------------- aiguillage
// H = { kv, page, esc, cleValide } fournis par worker.js. Renvoie null si l'adresse ne concerne pas les archives.
export async function routerArchive(request, env, url, H) {
  const p = url.pathname;
  if (p === "/espaces/nouveau") {
    const refus = H.cleValide(env, url); if (refus) return refus;
    const nom = (url.searchParams.get("nom") || "espace").slice(0, 80), id = crypto.randomUUID(), ji = jeton(), jh = jeton();
    await H.kv(env).put("espace-ia:" + ji, JSON.stringify({ id, nom })); await H.kv(env).put("espace-humain:" + jh, JSON.stringify({ id, nom }));
    await espace(env, id, "init", { nom });
    const o = url.origin;
    return H.page("Espace créé", `<h1>Espace « ${H.esc(nom)} » créé</h1><p>Conservez ces adresses : elles ne seront plus affichées.</p>
      <p><b>Pour l'IA, avec étiquettes (condition B)</b><br><code>${o}/a/${ji}/mcp</code></p>
      <p><b>Pour l'IA, documents seuls (condition A)</b><br><code>${o}/a/${ji}/mcp-sans-etiquettes</code></p>
      <p><b>Pour vous seul (déposer, valider)</b><br><a href="${o}/a/h/${jh}/">${o}/a/h/${jh}/</a></p>`);
  }
  let m = p.match(/^\/a\/h\/([\w-]{16,})\/(.*)$/);
  if (m) { const info = JSON.parse((await H.kv(env).get("espace-humain:" + m[1])) || "null"); if (!info) return new Response("Espace inconnu.", { status: 404 });
    return routeHumaine(request, env, H, info, `/a/h/${m[1]}/`, m[2]); }
  m = p.match(/^\/a\/([\w-]{16,})\/(mcp|mcp-sans-etiquettes)$/);
  if (m) {
    const info = JSON.parse((await H.kv(env).get("espace-ia:" + m[1])) || "null"); if (!info) return new Response("Espace inconnu.", { status: 404 });
    if (request.method !== "POST") return new Response("Utiliser POST (transport Streamable HTTP).", { status: 405, headers: { Allow: "POST" } });
    let corps; try { corps = await request.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON invalide" } }, { status: 400 }); }
    const mode = m[2] === "mcp" ? "avec" : "sans", session = request.headers.get("mcp-session-id") || crypto.randomUUID();
    const lot = Array.isArray(corps) ? corps : [corps], sorties = [];
    for (const x of lot) { const r = await mcp(x, env, info.id, mode, session, info.nom); if (r) sorties.push(r); }
    const h = { "content-type": "application/json", "mcp-session-id": session };
    if (!sorties.length) return new Response(null, { status: 202, headers: h });
    return new Response(JSON.stringify(Array.isArray(corps) ? sorties : sorties[0]), { headers: h });
  }
  return null;
}
