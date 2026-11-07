// Test local du module archive (Node 22+) : création d'espace, dépôt, proposition par l'IA, validation humaine,
// inférence avec et sans étiquettes. Usage : node connecteur/test_archive.mjs
import fs from "fs"; import path from "path"; import url from "url"; import assert from "assert/strict";
const ici = path.dirname(url.fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(ici, "worker.js"), "utf8").replace('import CORPUS from "./corpus.json";', 'import CORPUS from "./corpus.json" with { type: "json" };');
fs.writeFileSync(path.join(ici, ".worker_test.mjs"), src);
const M = await import(path.join(ici, ".worker_test.mjs")); const W = M.default;

// faux Durable Objects ARCHIVES : une instance par espace, requêtes traitées une par une
const inst = new Map();
const ARCHIVES = { idFromName: n => n, get: id => { if (!inst.has(id)) { const m = new Map();
  const o = new M.ArchiveEspace({ storage: { get: async k => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)),
    list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])) } });
  let q = Promise.resolve(); inst.set(id, { fetch: (u, i) => (q = q.then(() => o.fetch(new Request(u, i)))) }); } return inst.get(id); } };
const env = { JOURNAL_KEY: "test", ARCHIVES };
const get = (u, e = env) => W.fetch(new Request("https://x" + u), e);
const post = (u, form) => W.fetch(new Request("https://x" + u, { method: "POST", body: new URLSearchParams(form), redirect: "manual" }), env);

assert.equal((await get("/espaces/nouveau?nom=pilote")).status, 403, "création sans clé refusée");
const html = await (await get("/espaces/nouveau?cle=test&nom=pilote")).text();
const ji = html.match(/\/a\/([\w-]+)\/mcp</)[1], jh = html.match(/\/a\/h\/([\w-]+)\//)[1];
assert.notEqual(ji, jh, "jetons IA et humain distincts");
assert.equal((await get(`/a/h/${ji}/`)).status, 404, "le jeton de l'IA n'ouvre pas la page humaine");

function client(mode) { let session = null, n = 0;
  return async (method, params = {}) => { const r = await W.fetch(new Request(`https://x/a/${ji}/${mode}`, { method: "POST",
    headers: { "content-type": "application/json", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) }), env);
    session = r.headers.get("mcp-session-id"); return (await r.json()).result; }; }
const appel = rpc => async (name, args = {}) => { const r = await rpc("tools/call", { name, arguments: args }); return { texte: r.content[0].text, erreur: r.isError }; };

// --- condition B : avec étiquettes
const B = client("mcp"); await B("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "IA de test" } });
const outilsB = (await B("tools/list")).tools.map(t => t.name);
assert.ok(outilsB.includes("filtrer_etiquettes") && !outilsB.some(n => n.startsWith("valider")), "aucun outil de validation pour l'IA");
const tB = appel(B);
assert.match((await tB("deposer_document", { titre: "Procédure v1", texte: "Le délai de conservation est de 5 ans." })).texte, /A001/);
assert.match((await tB("deposer_document", { titre: "Procédure v2", texte: "Le délai de conservation est de 10 ans." })).texte, /A002/);
assert.match((await tB("deposer_document", { titre: "Note confidentielle", texte: "Secret : le mot est banane." })).texte, /A003/);
assert.match((await tB("deposer_document", { titre: "Copie", texte: "Le délai de conservation est de 5 ans." })).texte, /déjà déposé sous A001/, "doublon détecté par l'empreinte");
assert.ok((await tB("proposer_etiquette", { id: "A002", statut_document: "inconnu" })).erreur, "valeur hors liste refusée");
assert.ok((await tB("proposer_etiquette", { id: "A002", remplace: "A999" })).erreur, "remplacement vers un document inconnu refusé");
await tB("proposer_etiquette", { id: "A001", origine: { nature: "original", part_ia: "non" }, angle: "procédure interne, version initiale", statut_document: "valide" });
await tB("proposer_etiquette", { id: "A002", origine: { nature: "original", part_ia: "un_peu", a_partir_de: "A001" }, angle: "mise à jour", statut_document: "valide", remplace: "A001",
  profil_domaine: "juridique", extensions: { juridique: { version: "0.1", auteur: "test", champs: { date_effet: "2026-01-01" } } } });
await tB("proposer_etiquette", { id: "A003", usage: { lecture: "interne", ia: "non_autorisee" } });
let f = JSON.parse((await tB("filtrer_etiquettes")).texte);
assert.equal(f.nombre, 3); assert.ok(f.etiquettes.every(e => e.etiquette.startsWith("proposée")), "tout reste proposé tant qu'aucun humain n'a validé");
assert.match((await tB("lire_document", { id: "A002" })).texte, /étiquette proposée, non validée/);

// --- validation humaine
let r = await post(`/a/h/${jh}/doc/A002`, { action: "valider", par: "", nature: "original", part_ia: "un_peu", a_partir_de: "A001", angle: "mise à jour", lecture: "", ia: "", statut_document: "valide", remplace: "A001", profil_domaine: "juridique", extensions: '{"juridique":{"version":"0.1","auteur":"test","champs":{"date_effet":"2026-01-01"}}}' });
assert.match(await r.text(), /Indiquez votre nom/, "une validation doit être signée");
r = await post(`/a/h/${jh}/doc/A002`, { action: "valider", par: "Philippe", role: "auteur", nature: "original", part_ia: "un_peu", a_partir_de: "A001", angle: "mise à jour", lecture: "", ia: "", statut_document: "valide", remplace: "A001", profil_domaine: "juridique", extensions: '{"juridique":{"version":"0.1","auteur":"test","champs":{"date_effet":"2026-01-01"}}}' });
assert.equal(r.status, 303);
r = await post(`/a/h/${jh}/doc/A001`, { action: "valider", par: "Philippe", role: "auteur", nature: "original", part_ia: "non", a_partir_de: "", angle: "procédure interne, version initiale", lecture: "", ia: "", statut_document: "perime", remplace: "", profil_domaine: "general", extensions: "{}" });
assert.equal(r.status, 303);
await post(`/a/h/${jh}/doc/A003`, { action: "valider", par: "Philippe", nature: "", part_ia: "", a_partir_de: "", angle: "", lecture: "interne", ia: "non_autorisee", statut_document: "", remplace: "", profil_domaine: "general", extensions: "{}" });
f = JSON.parse((await tB("filtrer_etiquettes", { validation: "validees" })).texte);
const e1 = f.etiquettes.find(e => e.id === "A001"), e2 = f.etiquettes.find(e => e.id === "A002");
assert.match(e2.etiquette, /^validée \(Philippe\)/, "proposition acceptée telle quelle : validée");
assert.match(e1.etiquette, /^corrigée/, "proposition modifiée par l'humain : corrigée"); assert.equal(e1.remplace_par, "A002", "remplacement reporté sur l'ancien");
assert.match((await tB("lire_document", { id: "A001" })).texte, /document périmé · remplacé par A002/);
assert.match((await tB("lire_document", { id: "A003" })).texte, /Accès refusé/); assert.doesNotMatch((await tB("chercher", { mots: "banane" })).texte, /A003/, "texte interdit non cherché");
// une nouvelle proposition sur une étiquette validée ne l'écrase pas
assert.match((await tB("proposer_etiquette", { id: "A002", angle: "autre chose" })).texte, /attend une décision humaine/);
assert.equal(JSON.parse((await tB("lire_etiquette", { id: "A002" })).texte).angle, "mise à jour");
const d = await tB("declarer_chemin", { question: "Quel délai ?", lus: ["A002", "A009"], affirmations: [{ phrase: "10 ans", appuis: ["A002"] }] });
assert.match(d.texte, /Déclaré sans ouverture : A009/);
// comptage du témoin : le filtre ne compte pas comme lecture ; plusieurs déclarations après lecture groupée restent justes
{ const C = client("mcp"); await C("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "IA comptage" } }); const tC = appel(C);
  await tC("filtrer_etiquettes"); await tC("lire_document", { id: "A001" }); await tC("lire_document", { id: "A002" });
  const d1 = await tC("declarer_chemin", { question: "Q1", affirmations: [{ phrase: "5 ans", appuis: ["A001"] }] });
  assert.match(d1.texte, /Accord déclaré \/ réel : 0\.67 .*Déclaré sans ouverture : aucun\. Ouvert sans être déclaré : A002\./, "étiquettes du filtre non exigées, A002 pas encore déclaré");
  const d2 = await tC("declarer_chemin", { question: "Q2", affirmations: [{ phrase: "10 ans", appuis: ["A002", "E:A002"] }] });
  assert.match(d2.texte, /Accord déclaré \/ réel : 1 .*Déclaré sans ouverture : aucun\. Ouvert sans être déclaré : aucun\./, "déclaration d'une question suivante appuyée sur une lecture antérieure");
  await tC("chercher", { mots: "délai" });
  assert.match((await tC("declarer_chemin", { question: "Q3", lus: ["A004"] })).texte, /Déclaré sans ouverture : A004/, "une liste de recherche ne vaut pas lecture"); }

// --- condition A : documents seuls
const A = client("mcp-sans-etiquettes"); await A("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "IA de test A" } });
const outilsA = (await A("tools/list")).tools.map(t => t.name);
assert.ok(!outilsA.includes("filtrer_etiquettes") && !outilsA.includes("proposer_etiquette"), "condition A : pas d'étiquettes");
const tA = appel(A); const lA = (await tA("lire_document", { id: "A001" })).texte;
assert.doesNotMatch(lA, /Étiquette|périmé/, "condition A : aucun indice d'étiquette"); assert.match((await tA("lire_document", { id: "A003" })).texte, /Accès refusé/, "l'interdiction d'accès vaut dans les deux conditions");
assert.ok((await tA("filtrer_etiquettes")).erreur);

// --- page et export
assert.match(await (await get(`/a/h/${jh}/`)).text(), /Procédure v2/);
const ex = JSON.parse(await (await get(`/a/h/${jh}/export.json`)).text());
assert.equal(ex.etiquettes.length, 3); assert.equal(ex.etiquettes[0].historique.at(-1).type_agent, "humain");
assert.ok(!JSON.stringify(ex).includes("banane"), "l'export ne contient pas les textes");
// --- lot du jeu pilote dans un nouvel espace
const h2 = await (await get("/espaces/nouveau?cle=test&nom=pilote2")).text(); const jh2 = h2.match(/\/a\/h\/([\w-]+)\//)[1];
const lot = fs.readFileSync(path.join(ici, "..", "exemples", "pilote_archive", "documents.json"), "utf8");
const pl = await (await post(`/a/h/${jh2}/deposer-lot`, { lot })).text();
assert.match(pl, /Lot déposé : A001, A002, .*A020/, "les 20 documents du pilote sont déposés dans l'ordre");
// --- dépôt de fichiers (texte extrait dans le navigateur) et de pages web
const pageH = await (await get(`/a/h/${jh2}/`)).text();
assert.ok(pageH.includes(String.raw`/\[p\. \d+\]/g`) && pageH.includes(`"/a/h/${jh2}/"`), "script de la page servi intact");
const jr = await (await W.fetch(new Request(`https://x/a/h/${jh2}/deposer-json`, { method: "POST", body: JSON.stringify({ titre: "Rapport", texte: "x".repeat(50000), source: "fichier : rapport.pdf", type_source: "fichier" }) }), env)).json();
assert.equal(jr.id, "A021");
let pageWeb = "<html><head><title>Article test</title></head><body><nav>menu</nav><article>" + "<p>Premier paragraphe de l'article, assez long pour être retenu comme cœur de la page.</p>".repeat(8) + "</article></body></html>";
const vraiFetch = globalThis.fetch;
globalThis.fetch = async (u, i) => { u = String(u.url || u);
  if (u === "https://exemple.test/article") return new Response(pageWeb, { headers: { "content-type": "text/html; charset=utf-8" } });
  if (u === "https://exemple.test/doc.pdf") return new Response("%PDF", { headers: { "content-type": "application/pdf" } });
  if (u.startsWith("https://exemple.test/")) return new Response("introuvable", { status: 404 });
  return vraiFetch(u, i); };
const B2 = (() => { let session = null, n = 0; const ji2 = h2.match(/\/a\/([\w-]+)\/mcp</)[1];
  return async (name, args) => { const r = await W.fetch(new Request(`https://x/a/${ji2}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) }), env);
    session = r.headers.get("mcp-session-id"); const j = (await r.json()).result; return j.content[0].text; }; })();
assert.match(await B2("deposer_lien", { url: "https://exemple.test/article" }), /Page déposée sous A022/);
assert.match(await B2("deposer_lien", { url: "https://exemple.test/doc.pdf" }), /PDF/);
assert.match(await B2("deposer_lien", { url: "https://exemple.test/absent" }), /statut 404/);
assert.match(await B2("deposer_lien", { url: "file:///etc/passwd" }), /http\(s\)/);
let lu = await B2("lire_document", { id: "A022" });
assert.match(lu, /Premier paragraphe/); assert.doesNotMatch(lu, /menu|modifié/, "page identique : pas d'alerte");
pageWeb = pageWeb.replace("Premier paragraphe", "Paragraphe réécrit");
assert.match(await B2("lire_document", { id: "A022" }), /contenu en ligne modifié depuis le dépôt/);
pageWeb = null; globalThis.fetch = async u => String(u.url || u).startsWith("https://exemple.test/") ? new Response("", { status: 500 }) : vraiFetch(u);
assert.match(await B2("lire_document", { id: "A022" }), /lien inaccessible aujourd'hui/);
globalThis.fetch = vraiFetch;
fs.unlinkSync(path.join(ici, ".worker_test.mjs"));
console.log("Module archive : tous les tests passent.");
