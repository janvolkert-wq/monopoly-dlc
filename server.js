// WIRTSCHAFTSWUNDER DLC – Server. Keine externen Pakete nötig, nur Node 18+.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data.json');

// Rollen & Gehälter laut Projektübergabe (Kap. 4/5)
const ROLES = {
  bankdirektor: ['Bankdirektor', 400], polizeichef: ['Polizeichef', 400], buergermeister: ['Bürgermeister', 300],
  journalist: ['Journalist', 250], makler: ['Immobilienmakler', 250], casino: ['Casino-Besitzer', 500],
  anwalt: ['Rechtsanwalt', 250], investor: ['Investor', 250], normal1: ['Normalspieler 1', 200], normal2: ['Normalspieler 2', 200],
};
const TIERS = { 500: 550, 1000: 1100, 1500: 1650 }, LATE_FEE = 50, BONUS = 100, DEFER_FEE = 0.10; // DEFER_FEE: Zinsaufschlag ab dem 2. Zahlungsaufschub
// Aktienmarkt (Kap. 9): 6 Firmen à 100 G. Ereigniskarten sind ein ENTWURF (Beispiele aus der Übergabe + wenige Ergänzungen)
const COMPANIES = [['mt', 'NovaTech', 'Technologie', 140], ['re', 'Royal Estates', 'Immobilien', 110], ['ge', 'Global Energy', 'Energie', 90], ['ff', 'FastFood Group', 'Gastronomie', 65], ['tx', 'TransportX', 'Transport', 80], ['gs', 'Gold & Silver', 'Rohstoffe', 125], ['s1', 'NeoLabs', 'Startup', 30], ['s2', 'RocketGreen', 'Startup', 22]]; // 4. Wert = Startkurs (ENTWURF) = Basiswert, zu dem der Kurs langfristig zurückkehrt
const BASE = Object.fromEntries(COMPANIES.map(c => [c[0], c[3]]));
// Startkurse sind nur Richtwerte: JEDES Spiel würfelt seine eigenen Kurse, Schwankungsstärke und Trendphasen (siehe newMarket).
const isStartup = id => id === 's1' || id === 's2';
const clampPrice = (st, id, v) => Math.min(Math.round(st.base[id] * 10), Math.max(isStartup(id) ? Math.max(1, Math.round(st.base[id] * 0.02)) : Math.max(4, Math.round(st.base[id] * 0.08)), Math.round(v))); // Spanne: 8 % bis 1000 % des Startkurses
const CARDS = [ // jede Firma hat Plus- UND Minus-Karten (sonst laufen Kurse unbegrenzt weg)
  { t: 'Technologie-Durchbruch', co: 'mt', pct: 20 }, { t: 'Sicherheitslücke', co: 'mt', pct: -20 },
  { t: 'Immobilienboom', co: 're', pct: 20 }, { t: 'Immobilienflaute', co: 're', pct: -15 },
  { t: 'Energiequelle entdeckt', co: 'ge', pct: 25 }, { t: 'Energiekrise', co: 'ge', pct: -20 },
  { t: 'Gastro-Hype', co: 'ff', pct: 15 }, { t: 'Gastro-Skandal', co: 'ff', pct: -15 },
  { t: 'Neue Verkehrsachse', co: 'tx', pct: 15 }, { t: 'Verkehrsstreik', co: 'tx', pct: -15 },
  { t: 'Goldrausch', co: 'gs', pct: 20 }, { t: 'Rohstoffeinbruch', co: 'gs', pct: -15 },
  { t: 'Börsenpanik', all: true, pct: -10 }, { t: 'Marktoptimismus', all: true, pct: 5 }, { t: 'Konjunkturaufschwung', all: true, pct: 5 },
  { t: 'Ruhiger Handelstag', all: true, pct: 0, calm: true }, { t: 'Ruhiger Handelstag', all: true, pct: 0, calm: true }, // Kurse stagnieren
  { t: 'Übernahmeangebot für NovaTech', co: 'mt', pct: 35 }, { t: 'Bilanzskandal bei Royal Estates', co: 're', pct: -30 }, { t: 'Rohstoff-Superzyklus', co: 'gs', pct: 30 }, { t: 'Umweltkatastrophe bei Global Energy', co: 'ge', pct: -30 },
  // Startups: nur über Karten gesteuert, hohes Risiko (Totalverlust möglich)
  { t: 'Investor steigt ein bei NeoLabs', co: 's1', pct: 80 }, { t: 'Durchbruch-Patent bei NeoLabs', co: 's1', pct: 150 }, { t: 'Produktstart verzögert sich bei NeoLabs', co: 's1', pct: -40 }, { t: 'Gründer verlässt NeoLabs', co: 's1', pct: -50 }, { t: 'NeoLabs meldet Insolvenz an', co: 's1', pct: -92 }, { t: 'Rettungsfinanzierung für NeoLabs', co: 's1', pct: 120 }, { t: 'Börsengang-Gerücht um NeoLabs', co: 's1', pct: 150 },
  { t: 'Großauftrag für RocketGreen', co: 's2', pct: 90 }, { t: 'Hype-Welle um RocketGreen', co: 's2', pct: 150 }, { t: 'Lieferprobleme bei RocketGreen', co: 's2', pct: -45 }, { t: 'Anlegerklage gegen RocketGreen', co: 's2', pct: -50 }, { t: 'RocketGreen ist pleite', co: 's2', pct: -92 }, { t: 'Rettungsfinanzierung für RocketGreen', co: 's2', pct: 120 }, { t: 'Staatlicher Förderauftrag für RocketGreen', co: 's2', pct: 150 },
  { t: 'Dividende NovaTech', co: 'mt', div: 4 }, { t: 'Dividende Royal Estates', co: 're', div: 4 }, { t: 'Dividende Global Energy', co: 'ge', div: 4 },
];
const SELL_FEE = 0.30; // 30 % Gewinnsteuer beim Verkauf (nur auf den Gewinn); Gewinne zahlt ein imaginärer Markt, nicht die Bank
const LAWS = [ // kind: 'digital' = wirkt dauerhaft automatisch · 'once' = einmalige Wirkung beim Beschluss · 'table' = Tischregel (Anzeige)
  { id: 'luxus', kind: 'table', name: 'Luxussteuer', desc: 'Tischregel: Spieler mit mindestens drei Immobilien zahlen einmalig 100 G an die Bank.' },
  { id: 'grund', kind: 'table', name: 'Grundsteuer', desc: 'Tischregel: Beim Passieren von LOS zahlt jeder 25 G je eigener Immobilie an die Bank.' },
  { id: 'entlast', kind: 'digital', name: 'Steuerentlastung', desc: 'Beim nächsten LOS erhält jeder Spieler einmalig 50 G zusätzlich.' },
  { id: 'vermoegen', kind: 'once', name: 'Vermögensabgabe', desc: 'Spieler mit mehr als 3.000 G zahlen einmalig 100 G.' },
  { id: 'wohnbau', kind: 'table', name: 'Wohnungsbauförderung', desc: 'Tischregel: Spieler mit mindestens einem Haus erhalten einmalig 100 G von der Bank.' },
  { id: 'bausub', kind: 'table', name: 'Bausubvention', desc: 'Tischregel: Baukosten sinken um 20 %.' },
  { id: 'aufschlag', kind: 'table', name: 'Immobilienaufschlag', desc: 'Tischregel: Immobilienkäufe von der Bank kosten 10 % mehr.' },
  { id: 'mietbremse', kind: 'table', name: 'Mietpreisbremse', desc: 'Tischregel: Mieten sinken um 20 %.' },
  { id: 'bauboom', kind: 'table', name: 'Bauboom', desc: 'Tischregel: Ein zusätzliches Haus pro Zug ist möglich, sofern die normalen Regeln erfüllt sind.' },
  { id: 'boerse', kind: 'digital', name: 'Börsenförderung', desc: 'Beim Aktienhandel entfällt die Gewinnsteuer (30 %).' },
  { id: 'fts', kind: 'digital', name: 'Finanztransaktionssteuer', desc: 'Bei jedem Aktienkauf und -verkauf fallen zusätzlich 5 G Gebühr an die Bank an.' },
  { id: 'invest', kind: 'digital', name: 'Investitionsförderung', desc: 'Der erste Aktienkauf jedes Spielers bringt 50 G von der Bank.' },
  { id: 'aufsicht', kind: 'digital', name: 'Börsenaufsicht', desc: 'Alle Aktiengeschäfte werden öffentlich in den Nachrichten dokumentiert.' },
  { id: 'handel', kind: 'table', name: 'Handelsförderung', desc: 'Tischregel: Ein erfolgreich abgeschlossener Immobilienhandel bringt 50 G von der Bank (am Tisch).' },
  { id: 'makler', kind: 'digital', name: 'Maklerpflicht', desc: 'Kaufverträge müssen über den Makler laufen (5 % Provision).' },
  { id: 'vertrag', kind: 'table', name: 'Vertragspflicht', desc: 'Neue Verträge müssen schriftlich oder digital festgehalten werden (auf der Seite sowieso der Fall).' },
  { id: 'kredit', kind: 'digital', name: 'Kreditlimit', desc: 'Höchstens ein aktiver Kredit pro Spieler.' },
  { id: 'nied', kind: 'digital', name: 'Niedrigzinsphase', desc: 'Neue Kredite haben 5 % statt 10 % Gesamtzins.' },
  { id: 'casinoreg', kind: 'table', name: 'Casino-Regulierung', desc: 'Tischregel: Offizielle Casino-Events benötigen eine Casino-Ereigniskarte.' },
];
const LAW_ROUNDS = 3, FUND_AMOUNT = 100; // Gesetzesdauer: 3 Runden des Bürgermeisters (Vorschlag); Förderprogramm: 100 G pro Spieler aus der Bank (Entwurf)
// Verträge / Gericht (ENTWURF: Geldstrafen-Tabelle und Ablauf sind Vorschläge laut Übergabe Kap. 12/14)
const CONTRACT_TYPES = ['Kaufvertrag', 'Mietvertrag', 'Kaufoption', 'Vorkaufsrecht', 'Immobilienpartnerschaft', 'Privatkredit', 'Kreditverlängerung', 'Ratenzahlung', 'Schuldenerlass', 'Bürgschaft', 'Tauschvertrag', 'Handelsabkommen', 'Gewinnbeteiligung', 'Exklusivvertrag', 'Kooperation', 'Vertragsverlängerung', 'Einvernehmliche Kündigung', 'Vertragsänderung', 'Geheimhaltungsvereinbarung', 'Sondervereinbarung'];
const CASE_CATS = { 'Vertragsbruch': 150, 'Betrug': 300, 'Verweigerte Zahlung': 100, 'Regelverletzung': 100, 'Polizeiverdacht': 200 }; // feste Geldstrafen je Kategorie (an Frei Parken)
const VERDICTS = ['Freispruch', 'Rückzahlung', 'Schadensersatz', 'Vertragserfüllung', 'Geldstrafe', 'Verwarnung'], BROKER_RATE = 0.05;
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); // Sicherheit: nur echte Einträge, keine eingebauten Namen wie 'constructor'
const txt = (v, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const START = { G: 2500, D: 300, P: 500 }, BANK_G = 100000;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let games = {};
try { games = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch { games = {}; }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(DATA + '.tmp', JSON.stringify(games)); fs.renameSync(DATA + '.tmp', DATA); } catch (e) { console.error('Speichern fehlgeschlagen', e.message); } }, 100);
}
const rid = n => crypto.randomBytes(n).toString('hex');

const clients = {}; // code -> Set({res, pid})

// ---- Runden: Jeder Spieler hat seine EIGENE Runde, sie beginnt mit seinem bestätigten LOS-Gehalt ----
const rnd = (g, pid) => ((g.los || {})[pid] || 0) + 1;
function useAbility(g, me, key, perGame) { // "einmal pro Runde" bzw. "einmal pro Spiel"
  const u = ((g.used ||= {})[me.id] ||= {}), mark = perGame ? 'game' : rnd(g, me.id);
  if (u[key] === mark) throw new Err(perGame ? 'Das geht nur einmal pro Spiel' : 'In dieser Runde schon benutzt – neue Runde mit deinem nächsten LOS');
  u[key] = mark;
}
const usedMap = (g, pid) => Object.fromEntries(Object.entries((g.used || {})[pid] || {}).filter(([, m]) => m === 'game' || m === rnd(g, pid)).map(([k]) => [k, true]));
const news = (g, text, b) => { (g.news ||= []).push({ t: Date.now(), text, b: !!b }); g.news = g.news.slice(-30); };
const addSecret = (g, pid, text, extra) => { ((g.secrets ||= {})[pid] ||= []).push({ id: rid(3), text, t: Date.now(), ...extra }); };
const HOST_W = 1.5, LAWYER_W = 1.5, POLICE_MAX = 200; // Stimmgewicht Spielleitung / Anwalt; höchste Strafe, die der Polizeichef allein verhängen darf
const readable = c => !c.co || !isStartup(c.co); // Startups lassen sich nicht einsehen
const voterList = c => c.voters || (c.voters = c.jurors.map(p => ({ pid: p, w: 1, kind: 'Geschworener' })));
function startupPick() { // neuer Stapel: normale Karten immer; Startup-Karten nur zufällig (große Sprünge ab +120 % zu 35 %, alle anderen zu 60 %) – ein Boom ist möglich, aber nicht in jedem Durchgang sicher
  return CARDS.map((c, i) => i).filter(i => { const c = CARDS[i]; return !(c.co && isStartup(c.co)) || Math.random() < (c.pct >= 120 ? .35 : .6); });
}
function prepDeck(st) { st.deck = st.deck.filter(i => i < CARDS.length); if (!st.deck.length) st.deck = shuffle(startupPick()); return CARDS[st.deck[st.deck.length - 1]]; }
const coName = id => COMPANIES.find(x => x[0] === id)[1];
const describe = c => c.calm ? 'Ruhiger Handel – die Kurse bewegen sich kaum' : c.pct ? `${c.all ? 'Alle Aktien' : coName(c.co)} ${c.pct > 0 ? '+' : ''}${c.pct} %` : `${coName(c.co)}: ${c.div} % Dividende vom Kurs pro Aktie`;
function activeLaws(g) {
  const m = g.players.find(p => p.role === 'buergermeister'), now = m ? (g.los || {})[m.id] || 0 : 0;
  return (g.laws || []).filter(l => now < l.until).map(l => ({ ...LAWS.find(x => x.id === l.id), left: l.until - now }));
}
const hasLaw = (g, id) => activeLaws(g).some(l => l.id === id);
const sellRate = (g, pid) => hasLaw(g, 'boerse') ? 0 : pid && rankOf(g, pid) >= 2 ? 0.25 : SELL_FEE; // ab Platin 25 % statt 30 %
function lawRec(g, id) { const m = g.players.find(p => p.role === 'buergermeister'), now = m ? (g.los || {})[m.id] || 0 : 0; return (g.laws || []).find(l => l.id === id && now < l.until); }
function bankMove(g, pid, cur, amt, type, note) { // amt > 0: Bank gibt, amt < 0: Spieler zahlt (G läuft über die Bankreserve; D/P entstehen bzw. verschwinden)
  if (!amt) return; if (cur === 'G') g.bank.G -= amt; g.accounts[pid][cur] += amt;
  g.log.push({ t: Date.now(), type, from: amt < 0 ? pid : null, to: amt > 0 ? pid : null, cur, amt: Math.abs(amt), note });
}
function applyOnceLaw(g, id) {
  for (const p of g.players) if (id === 'vermoegen' && g.accounts[p.id].G > 3000) bankMove(g, p.id, 'G', -100, 'gesetz', 'Vermögensabgabe');
}
const FEE_CASINO = 0.02, FEE_BANK = 0.03; // Umtausch P → G/D: 2 % an das Casino-Konto (in P), 3 % an die Bank; G → P ohne Gebühr
const CASINO_START = 10000, CASINO_LIMIT = 1000, CASINO_BIG = 5000; // Casino-Konto: Startguthaben, Freigabe-Grenze, Grenze für fette Nachricht
const casinoOf = g => (g.casino ||= { P: CASINO_START, log: [{ t: Date.now(), type: 'start', amt: CASINO_START, note: 'Startguthaben' }], req: [] });
const casinoApprover = g => { const o = g.players.find(p => p.role === 'casino'); return g.players.find(p => p.role === 'polizeichef')?.id || (g.hostId !== o?.id ? g.hostId : undefined); };
const D_LIMIT = 1000, FTS = 5, INVEST_BONUS = 50;
// ---- Kartenstufen (reine Statusanzeige, ändert keine Spielregel): Gold / Platin / Black nach Gesamtvermögen ----
// Gesamtvermögen = G + D + P + Aktien + Grundstücke − Schulden (wie die Endabrechnung). Schwellen per Umgebungsvariable änderbar.
const tierMin = (k, d) => { const v = Number(process.env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
const CARD_TIERS = [ // aufsteigend: Rang 1 = Gold, 2 = Platin, 3 = Black
  { id: 'gold', name: 'Gold Card', min: tierMin('CARD_GOLD', 10000) },
  { id: 'platin', name: 'Platin Card', min: tierMin('CARD_PLATIN', 18000) },
  { id: 'black', name: 'Black Card', min: tierMin('CARD_BLACK', 40000) },
];
const PUBLIC_TIERS = process.env.TIERS_PUBLIC !== '0'; // true: alle sehen die Kartenstufe der anderen (nicht den Kontostand)
const tierRank = w => CARD_TIERS.reduce((r, t, i) => w >= t.min ? i + 1 : r, 0);
const tierOf = w => CARD_TIERS[tierRank(w) - 1] || null;
// Kartenboni (gelten, solange man die Stufe hält): Gold 1 · Platin 2 · Black 3 – jede Stufe hat auch die Boni darunter
const rankOf = (g, pid) => g.accounts && g.accounts[pid] ? tierRank(worthOf(g, pid).total) : 0;
const LOAN_EXTRA = { 1: [2000], 2: [2000, 3000], 3: [2000, 3000, 5000] }; // zusätzliche Kreditstufen
const loanRate = (g, pid) => Math.min(hasLaw(g, 'nied') ? 0.05 : 0.10, rankOf(g, pid) >= 1 ? 0.08 : 0.10); // ab Gold 8 % Zins
const feeBankOf = (g, pid) => rankOf(g, pid) >= 1 ? 0.01 : FEE_BANK; // ab Gold: Umtausch P → G/D 3 % statt 5 % (Bankanteil sinkt)
function blackShield(g, pid, amt, what) { // Black Card: einmal pro Spiel wird eine Polizeistrafe oder negative Sonderkarte halbiert
  if (amt <= 0 || rankOf(g, pid) < 3 || (g.shield ||= {})[pid]) return amt; g.shield[pid] = true; const n = Math.round(amt / 2);
  news(g, `🛡️ Black-Card-Schutzschild: ${pname(g, pid)} zahlt bei „${what}“ nur ${n} statt ${amt} G`); return n;
}
function worthOf(g, pid, st) {
  st ||= stocksOf(g);
  const a = g.accounts[pid], stocks = COMPANIES.reduce((n, c) => n + heldOf(g, pid, c[0]) * st.prices[c[0]], 0), property = ((g.property || {})[pid] || 0) + estOwned(g, pid),
    debt = (g.loans || []).filter(l => l.pid === pid && l.status === 'active').reduce((n, l) => n + l.repay, 0);
  return { G: a.G, D: a.D, P: a.P, stocks, property, debt, total: a.G + a.D + a.P + stocks + property - debt };
}
function cardOf(g, pid) {
  const w = worthOf(g, pid), r = tierRank(w.total), t = CARD_TIERS[r - 1] || null, nx = CARD_TIERS[r] || null;
  return { worth: w, card: { tier: t ? t.id : null, rank: r, best: Math.max((g.tierBest || {})[pid] || 0, r), total: w.total, next: nx ? { id: nx.id, name: nx.name, min: nx.min, missing: Math.max(0, nx.min - w.total), from: t ? t.min : 0 } : null } };
}
function checkTiers(g) { // Aufstieg einmalig in den Nachrichten feiern (nur bei neuem Höchstrang)
  if (g.status !== 'running' || !g.accounts) return;
  const st = stocksOf(g), best = (g.tierBest ||= {});
  for (const p of g.players) { if (!g.accounts[p.id]) continue; const r = tierRank(worthOf(g, p.id, st).total); if (r > (best[p.id] || 0)) { best[p.id] = r; news(g, `💳 ${p.name} steigt zur ${CARD_TIERS[r - 1].name} auf!`); } }
}
function dEx(g, pid) { const e = ((g.dEx ||= {})[pid] ||= { round: 0, used: 0 }), r = rnd(g, pid); if (e.round !== r) { e.round = r; e.used = 0; } return e; }
function standings(g) {
  const st = stocksOf(g);
  return g.players.map(p => ({ pid: p.id, name: p.name, role: p.role, ...worthOf(g, p.id, st) })).sort((x, y) => y.total - x.total);
}
function resolveVote(g) {
  const v = g.vote, yes = Object.values(v.votes).filter(Boolean).length, no = Object.values(v.votes).length - yes, passed = yes > no; // Gleichstand = abgelehnt
  const law = v.lawId === 'fund' ? { name: 'Förderprogramm', id: 'fund' } : LAWS.find(x => x.id === v.lawId), m = g.players.find(p => p.role === 'buergermeister');
  if (passed && v.lawId === 'fund') { for (const p of g.players) { g.accounts[p.id].G += FUND_AMOUNT; g.bank.G -= FUND_AMOUNT; g.log.push({ t: Date.now(), type: 'förderprogramm', from: null, to: p.id, cur: 'G', amt: FUND_AMOUNT }); } }
  else if (passed && law.kind === 'once') applyOnceLaw(g, law.id);
  else if (passed) (g.laws ||= []).push({ id: law.id, until: ((g.los || {})[m.id] || 0) + LAW_ROUNDS, paid: {} });
  news(g, `🏛️ ${law.name} ${passed ? (law.kind === 'once' ? 'angenommen und angewendet' : 'angenommen') : 'abgelehnt'} (Ja ${yes} · Nein ${no})`); g.vote = null;
}
const pname = (g, id) => id ? (g.players.find(p => p.id === id)?.name || '?') : 'Bank';
const roleOf = (g, pid) => g.players.find(p => p.id === pid)?.role;
const deciderOf = (g, c) => { // Wer Verfahren eröffnet, die Jury startet und bei Patt entscheidet: die Spielleitung – außer sie ist selbst Kläger oder Beklagter
  const party = id => id === c.plaintiff || id === c.defendant || (c.lawyers || []).some(l => l.pid === id);
  if (!party(g.hostId)) return g.hostId; const pick = r => g.players.find(p => p.role === r && !party(p.id))?.id;
  return pick('polizeichef') || pick('bankdirektor') || g.players.find(p => !party(p.id))?.id;
};
const involved = (g, c, pid) => pid === c.plaintiff || pid === c.defendant || pid === g.hostId || pid === deciderOf(g, c) || roleOf(g, pid) === 'polizeichef' || c.jurors.includes(pid) || c.lawyers.some(l => l.pid === pid);
const validVerdict = (c, v) => VERDICTS.includes(v) && !((v === 'Rückzahlung' || v === 'Schadensersatz') && !c.amount);
function execVerdict(g, c, v) {
  const amt = c.fineId ? 0 : v === 'Geldstrafe' ? CASE_CATS[c.category] : (v === 'Rückzahlung' || v === 'Schadensersatz') ? c.amount : 0; // negative Kontostände sind laut Regeln erlaubt
  if (amt) { g.accounts[c.defendant].G -= amt; if (v === 'Geldstrafe') parkOf(g).G += amt; else g.accounts[c.plaintiff].G += amt;
    g.log.push({ t: Date.now(), type: 'gerichtsurteil', from: c.defendant, to: v === 'Geldstrafe' ? null : c.plaintiff, cur: 'G', amt, note: `${v} · ${c.category}` }); }
  const fn = c.fineId && (g.fines || []).find(f => f.id === c.fineId);
  if (fn && v === 'Freispruch' && !fn.refunded) { fn.refunded = true; g.accounts[fn.target].G += fn.amt; parkOf(g).G -= fn.amt; g.log.push({ t: Date.now(), type: 'gerichtsurteil', from: null, to: fn.target, cur: 'G', amt: fn.amt, note: 'Strafe aufgehoben · Freispruch' }); }
  c.verdict = { type: v, amount: amt }; c.status = 'abgeschlossen';
  news(g, `⚖️ Urteil ${pname(g, c.plaintiff)} ./. ${pname(g, c.defendant)} (${c.category}): ${v}${amt ? ` – ${amt} G` : ''}`);
}

// ---- Immobilien (nur Makler): eigener Markt mit 10 Angeboten; öffentliche Ereignisse wirken NICHT darauf ----
const EST_TYPES = [['Kleine Wohnung', 900, 'wohnung'], ['Altbau-Wohnung', 1400, 'wohnung'], ['Lagerhalle', 1800, 'gewerbe'], ['Reihenhaus', 2200, 'haus'], ['Gewerbeladen', 2600, 'gewerbe'], ['Bauernhof', 2800, 'haus'], ['Einfamilienhaus', 3200, 'haus'], ['Ferienhaus', 3600, 'haus'], ['Stadtvilla', 4800, 'haus'], ['Mehrfamilienhaus', 5200, 'haus']];
const EST_STREETS = ['Gartenstraße', 'Bahnhofstraße', 'Lindenallee', 'Marktplatz', 'Am Hafen', 'Schulweg', 'Birkenweg', 'Hauptstraße', 'Mühlenweg', 'Rosenhof', 'Uferpromenade', 'Industrieweg'];
const EST_EXTRAS = { garage: { n: 'Garage anbauen', c: .10, v: 0.115, k: ['haus'], min: 40 }, einlieger: { n: 'Einliegerwohnung ausbauen', c: .26, v: 0.299, k: ['haus'], min: 60 }, balkon: { n: 'Balkon / Terrasse', c: .05, v: 0.0575, k: ['wohnung', 'haus'], min: 30 }, solar: { n: 'Solaranlage', c: .12, v: 0.138, k: ['haus', 'gewerbe'], min: 40 }, garten: { n: 'Garten anlegen', c: .04, v: 0.046, k: ['haus'], min: 30 }, lager: { n: 'Lagererweiterung', c: .14, v: 0.161, k: ['gewerbe'], min: 50 }, aufzug: { n: 'Aufzug & Modernisierung', c: .15, v: 0.1725, k: ['wohnung'], min: 50 }  }; // Ausbau-Wert ≈ 115 % der Kosten (vorher ca. 70 %), dazu mehr Miete
const EST_MAX = 6, EST_BUY_TAX = .03, EST_SELL_TAX = .05, EST_RENT = .04, EST_COST = .007, EST_VACANT = 0, EST_RENO_K = .003;
const estVal = p => Math.round(p.base * (0.5 + 0.5 * p.cond / 100) * p.loc + p.extras.reduce((n, x) => n + EST_EXTRAS[x].v * p.base, 0) * p.loc);
const estRenoCost = (p, to) => Math.round(p.base * EST_RENO_K * (to - p.cond) * (0.6 + (p.cond + to) / 200));
const estNet = p => Math.round(estVal(p) * EST_RENT * (1 - EST_VACANT)) - Math.round(estVal(p) * EST_COST);
function estNew(e) {
  const [type, bp, kind] = EST_TYPES[Math.floor(Math.random() * EST_TYPES.length)], base = Math.round(bp * rr(.85, 1.2) / 10) * 10, cond = Math.round(rr(25, 90));
  const p = { id: rid(3), name: `${type}, ${EST_STREETS[Math.floor(Math.random() * EST_STREETS.length)]} ${1 + Math.floor(Math.random() * 60)}`, type, kind, base, cond, loc: 1, extras: [] };
  p.ask = Math.max(50, Math.round(estVal(p) * rr(.85, 1.1) / 10) * 10); p.loc = Math.round(rr(.9, 1.1) * 100) / 100; e.open.push(p);
}
function estateOf(g) { const e = (g.estate ||= { open: [], mine: [] }); while (e.open.length < 10) estNew(e); return e; }
const estOwned = (g, pid) => { const m = g.players.find(p => p.id === pid); return m && m.role === 'makler' && g.estate ? g.estate.mine.reduce((n, p) => n + estVal(p), 0) : 0; };
function estTick(g, pid) { // beim bestätigten LOS des Maklers: Baustellen fertig, Miete, Verschleiß, neue Angebote
  const e = estateOf(g); let net = 0, txt2 = [];
  for (const p of e.mine) {
    if (p.build) { if (p.build.to) p.cond = p.build.to; if (p.build.extra) p.extras.push(p.build.extra); txt2.push(`${p.name}: Umbau fertig`); p.build = null; continue; }
    if (!p.rent) continue; const v = estVal(p), cost = Math.round(v * EST_COST); net -= cost;
    if (Math.random() >= EST_VACANT) net += Math.round(v * EST_RENT); else txt2.push(`${p.name}: Leerstand`);
    p.cond = Math.max(20, p.cond - 1);
  }
  for (let i = 0; i < 2 && e.open.length < 10; i++) estNew(e);
  if (net) { g.accounts[pid].G += net; g.log.push({ t: Date.now(), type: 'immobilien', from: net < 0 ? pid : null, to: net < 0 ? null : pid, cur: 'G', amt: Math.abs(net), note: 'Mieteinnahmen abzgl. Kosten' }); }
  e.lastTick = { net, notes: txt2 };
}
// ---- Karten-Modul: die Karten liegen real am Tisch; der Spielleiter wählt die gezogene Karte, die Seite bucht die digitalen Effekte ----
const gv = (id, t, d, cur, amt, x) => ({ id, t, d, fx: [{ k: 'give', cur, amt, who: 'target', ...x }] }), man = (id, t, d) => ({ id, t, d, fx: [] }), ev = (id, t, d, ...fx) => ({ id, t, d, fx });
const gA = (amt, x) => ({ k: 'give', cur: 'G', amt, who: 'all', ...x }), sw = (id, t, d, price) => ({ id, t, d, fx: [{ k: 'offer', price, title: t }] });
const DECK_NAMES = { sonder: 'Sonderkarten', ereignis: 'Öffentliche Ereignisse' };
const DECKS = {
  gemein: [gv('g1', 'Erbschaft', 'Du erhältst 300 G von der Bank.', 'G', 300), gv('g2', 'Geschäftserfolg', 'Du erhältst 200 G von der Bank.', 'G', 200), gv('g3', 'Steuerrückzahlung', 'Du erhältst 150 G von der Bank.', 'G', 150),
    gv('g4', 'Wertvoller Fund', 'Du erhältst 100 D.', 'D', 100), gv('g5', 'Glückstag', 'Du erhältst 200 G von der Bank.', 'G', 200), gv('g6', 'Erfolgreiche Investition', 'Du erhältst 150 G von der Bank.', 'G', 150), gv('g7', 'Geschenk', 'Du erhältst 100 G von der Bank.', 'G', 100),
    gv('g8', 'Treuebonus', 'Du erhältst 100 G, nachdem du zwei Kredite vollständig zurückgezahlt hast (Spielleiter prüft).', 'G', 100), gv('g9', 'Autoreparatur', 'Du zahlst 150 G.', 'G', -150), gv('g10', 'Unerwartete Rechnung', 'Du zahlst 200 G.', 'G', -200),
        man('g11', 'Gebäudeschaden', 'Du zahlst 50 G je Haus und 100 G je Hotel (am Tisch).'),
    gv('g12', 'Verlorene Geldbörse', 'Du verlierst 100 G.', 'G', -100), gv('g13', 'Verspätete Zahlung', 'Du zahlst 50 G.', 'G', -50), gv('g14', 'Unerwartete Reise', 'Du zahlst 100 G.', 'G', -100), man('g15', 'Reparaturkosten', 'Du zahlst 50 G je Immobilie (am Tisch).'),
    man('g16', 'Guter Handel', 'Beim nächsten Immobilienkauf von einem anderen Spieler erhältst du 100 G von der Bank.'), man('g17', 'Geschäftskontakte', 'Du darfst ein freiwilliges Handelsangebot anfragen.'), man('g18', 'Sonderverhandlung', 'Bei deinem nächsten Immobiliengeschäft entfällt die Maklerprovision.'),
    { id: 'g19', t: 'Aktientipp', d: 'Du erhältst öffentliche Informationen zu einer zufällig bestimmten Firma.', fx: [{ k: 'tip' }] }, gv('g20', 'Finanzspritze', 'Du erhältst 100 G von der Bank (keine Rückzahlung).', 'G', 100), gv('g21', 'Spielglück', 'Du erhältst 200 P.', 'P', 200),
    man('g22', 'Exklusiver Zugang', 'Du darfst ein zusätzliches Schwarzmarkt-Angebot ansehen.'), man('g23', 'Gute Beziehungen', 'Du darfst einen anderen Spieler um einen freiwilligen Kredit bitten.'), man('g24', 'Immobilienberatung', 'Der Immobilienmakler bewertet kostenlos eine deiner Immobilien.'),
    man('g25', 'Verhandlungsgeschick', 'Dein nächster erfolgreicher Handel bringt dir zusätzlich 50 G von der Bank.'), man('g26', 'Pokerabend-Einladung', 'Du darfst am nächsten offiziellen Casino-Spiel ohne Eintrittsgebühr teilnehmen.'), man('g27', 'Zusatzinformation', 'Du darfst die nächste öffentliche Ereigniskarte ansehen.'),
    man('g28', 'Gutschein', 'Wenn du in dieser Runde eine Immobilie kaufst, erhältst du 100 G von der Bank.'), man('g29', 'Glückliche Chance', 'Ziehe eine weitere Gemeinschaftskarte.'),
    { id: 'g30', t: 'Freie Wahl', d: 'Wähle 150 G oder 150 D von der Bank.', fx: [{ k: 'choice', a: { cur: 'G', amt: 150 }, b: { cur: 'D', amt: 150 } }] }],
  ereignis: [ev('e1', 'Wirtschaftsboom', 'Jeder aktive Spieler erhält 100 G.', gA(100)), ev('e2', 'Wirtschaftskrise', 'Jeder Spieler zahlt 100 G an die Bank. Nicht zahlbare Beträge werden als Verbindlichkeit (Minus) erfasst.', gA(-100)),
    man('e3', 'Immobilienboom', 'Spieler erhalten 50 G je eigener Immobilie (am Tisch).'), man('e4', 'Steigende Baukosten', 'Baukosten steigen vorübergehend um 25 %.'), ev('e5', 'Börsencrash', 'Alle Aktienkurse fallen um 15 %.', { k: 'stock', pct: -15, n: 'all' }),
    ev('e6', 'Börsenrallye', 'Alle Aktienkurse steigen um 15 %.', { k: 'stock', pct: 15, n: 'all' }), ev('e7', 'Steuerreform', 'Der Bürgermeister darf ein vorhandenes Steuer-Gesetz zur Abstimmung vorschlagen.', { k: 'reset', role: 'buergermeister', ability: 'law' }),
    man('e8', 'Regierungskrise', 'Über die Aufhebung eines aktiven Gesetzes wird abgestimmt (am Tisch).'), ev('e9', 'Liquiditätsspritze', 'Die Bankreserve steigt um 2.000 G.', { k: 'bank', amt: 2000 }), man('e10', 'Steigende Kreditnachfrage', 'Bis zur nächsten Runde können Kreditanträge gestellt werden.'),
    man('e11', 'Großer Pokerabend', 'Ein offizielles freiwilliges Poker-Event wird aktiviert (Casino-Besitzer, real am Tisch).'), ev('e12', 'Schwarzmarkt öffnet', 'Der Schwarzmarkt wird geöffnet beziehungsweise freigeschaltet.', { k: 'market', v: 'open' }),
    ev('e13', 'Energiekrise', 'Jeder Spieler zahlt 100 G an die Bank.', gA(-100)), man('e14', 'Internationale Handelskrise', 'Spielerverkäufe von Immobilien unterliegen einer zusätzlichen Gebühr von 5 %.'), ev('e15', 'Unternehmensfusion', 'Zwei zufällig bestimmte Unternehmen steigen um 10 %.', { k: 'stock', pct: 10, n: 2 }),
    ev('e16', 'Neue Konkurrenz', 'Eine zufällig bestimmte Aktie fällt um 10 %.', { k: 'stock', pct: -10, n: 1 }), man('e17', 'Staatliche Förderung', 'Jeder Immobilienbesitzer erhält 100 G (am Tisch).'), man('e18', 'Bankenaufsicht', 'Der Bankdirektor legt dem Spielleiter eine Übersicht der Kredite vor.'),
    man('e19', 'Großer Immobilienverkauf', 'Eine öffentliche Immobilienauktion wird durchgeführt (am Tisch).'), ev('e20', 'Polizeikontrolle', 'Der Polizeichef darf eine begründete Untersuchung beginnen.', { k: 'reset', role: 'polizeichef', ability: 'investigate' }),
    man('e21', 'Pressekonferenz', 'Der Journalist veröffentlicht eine vorbereitete öffentliche Informationskarte.'), ev('e22', 'Politische Unruhe', 'Der Bürgermeister bringt eine vorhandene Gesetzeskarte zur Abstimmung ein.', { k: 'reset', role: 'buergermeister', ability: 'law' }),
    man('e23', 'Casino-Woche', 'Eine offizielle Poker-Runde wird aktiviert (real am Tisch).'), man('e24', 'Schwarzmarkt-Sonderangebot', 'In dieser Runde werden drei zusätzliche Schwarzmarkt-Angebote bereitgestellt.'), man('e25', 'Steuerprüfung', 'Offene Verbindlichkeiten werden geprüft und fällige Beträge eingefordert.'),
    man('e26', 'Kreditboom', 'In dieser Runde können zusätzliche Kreditanträge gestellt werden; normale Kreditlimits gelten weiter.'), man('e27', 'Streik der Bauarbeiter', 'Bauen ist vorübergehend ausgesetzt.'), ev('e28', 'Großer Aktiengewinn', 'Eine zufällig bestimmte Aktie steigt um 25 %.', { k: 'stock', pct: 25, n: 1 }),
    ev('e29', 'Wirtschaftliche Unsicherheit', 'Eine zufällig bestimmte Aktie fällt um 20 %.', { k: 'stock', pct: -20, n: 1 }), man('e30', 'Wirtschaftsgipfel', 'Es dürfen Vorschläge ausschließlich aus bestehenden Gesetzes- oder Projektkarten eingebracht werden.')],
  casino: [man('c1', 'Pokerabend', 'Der Casino-Besitzer organisiert ein offizielles freiwilliges Poker-Event (real am Tisch).'), man('c2', 'Jackpot', 'Ein zusätzlicher P-Preispool wird bereitgestellt (real am Tisch).'), man('c3', 'High-Roller-Abend', 'Offizieller Pokerabend mit freiwillig höheren Einsätzen.'),
    man('c4', 'Anfängerabend', 'Offizieller Pokerabend mit freiwillig niedrigen Einsätzen.'), ev('c5', 'Casino-Bonus', 'Spieler erhalten 100 P zusätzlich.', { k: 'give', cur: 'P', amt: 100, who: 'all' }), man('c6', 'Pokerfestival', 'Ein besonderes Poker-Event wird veranstaltet.'),
    man('c7', 'Exklusiver Tisch', 'Ein besonderer Pokertisch wird angeboten.'), gv('c8', 'Glücksziehung', 'Ein Spieler erhält 100 P durch eine Ziehung.', 'P', 100), man('c9', 'Turnierabend', 'Ein Pokerturnier wird veranstaltet.'), man('c10', 'Casino-Sonderveranstaltung', 'Eine besondere Casino-Veranstaltung wird aktiviert.'),
    ev('c11', 'Großer Renntag', 'Das Casino erhält 2.000 P Sponsorengeld und muss sofort ein Pferderennen öffnen.', { k: 'casinoP', amt: 2000, note: 'Sponsorengeld Großer Renntag' }, { k: 'race' }), ev('c12', 'Finanzspritze fürs Casino', 'Ein stiller Investor überweist dem Casino 2.000 P.', { k: 'casinoP', amt: 2000, note: 'Finanzspritze' })],
  schwarz: [sw('s1', 'Marktanalyse', 'Eine Marktanalyse wird für 50 D angeboten.', 50), sw('s2', 'Exklusive Grundstücksinformation', 'Exklusive Information zu einem Grundstück für 75 D.', 75), sw('s3', 'Verstecktes Handelsangebot', 'Ein geheimes Handelsangebot wird für 100 D zugänglich.', 100),
    sw('s4', 'Wirtschaftlicher Insiderbericht', 'Ein vertraulicher Wirtschaftsbericht wird für 150 D angeboten.', 150), sw('s5', 'Sondervermittlung', 'Sondervermittlung eines Geschäfts für 100 D.', 100), sw('s6', 'Geheimer Kreditkontakt', 'Kontakt zu einer geheimen Kreditmöglichkeit für 100 D.', 100),
    sw('s7', 'Exklusiver Aktientipp', 'Ein geheimer Aktientipp wird für 125 D angeboten.', 125), sw('s8', 'Verdeckte Auktion', 'Zugang zu einer verdeckten Auktion für 150 D.', 150), sw('s9', 'Geschäftskontakte', 'Zugang zu besonderen Geschäftskontakten für 75 D.', 75), sw('s10', 'Seltene Gelegenheit', 'Eine besondere Gelegenheit wird für 200 D angeboten.', 200),
    man('s11', 'Geheime Recherche', 'Auftrag/Recherche mit einer Belohnung von 150 D (wird am Tisch vergeben).'), man('s12', 'Verdeckter Auftrag', 'Verdeckter Auftrag mit einer Belohnung von 200 D (wird am Tisch vergeben).'),
    man('s13', 'Marktbeobachtung', 'Noch kein genauer Karteneffekt festgelegt.'), man('s14', 'Verlorene Dokumente', 'Noch kein genauer Karteneffekt festgelegt.'), man('s15', 'Exklusiver Kontakt', 'Noch kein genauer Karteneffekt festgelegt.'), man('s16', 'Geheimer Immobilienauftrag', 'Noch kein genauer Karteneffekt festgelegt.'),
    man('s17', 'Spezialinformation', 'Noch kein genauer Karteneffekt festgelegt.'), man('s18', 'Doppelauftrag', 'Noch kein genauer Karteneffekt festgelegt.'), ev('s19', 'Polizeirazzia', 'Der Schwarzmarkt wird für eine Runde geschlossen. Bestehende Deals bleiben gültig.', { k: 'market', v: 'close' }),
    { id: 's20', t: 'Anonymer Informant', d: 'Für 50 D erhält der Spieler eine zufällige geheime Information.', fx: [{ k: 'give', cur: 'D', amt: -50, who: 'target' }, { k: 'tip' }] }, man('s21', 'Exklusiver Zugang', 'Noch kein genauer Karteneffekt festgelegt.'),
    ev('s22', 'Schwarzmarkt-Boom', 'Angebote sind für eine Runde 25 % günstiger.', { k: 'market', v: 'boom' }), ev('s23', 'Verdächtige Transaktion', 'Die Polizei darf eine begründete Untersuchung einleiten.', { k: 'reset', role: 'polizeichef', ability: 'investigate' }),
    man('s24', 'Geheime Auktion', 'Die Teilnahme an einer geheimen Auktion kostet 100 D (am Tisch).'), sw('s25', 'Insider-Netzwerk', 'Für 150 D erhält der Spieler zusätzliche geheime Informationen.', 150)],
};
// Sonderkarten = Gemeinschaftskarten + Casino-Karten + Schwarzmarkt-Karten in EINEM Stapel (67 Karten)
DECKS.sonder = [...DECKS.gemein.map(c => ({ ...c, cat: 'Gemeinschaft' })), ...DECKS.casino.map(c => ({ ...c, cat: 'Casino' })), ...DECKS.schwarz.map(c => ({ ...c, cat: 'Schwarzmarkt' }))]; delete DECKS.gemein; delete DECKS.casino; delete DECKS.schwarz;
const TARGET_DECKS = ['sonder']; // Stapel, bei denen vor dem Ziehen ein Spieler gewählt wird
const FIXED_DECKS = !!process.env.DECK_FIXED; // nur für Tests: feste Reihenfolge statt Zufall
function drawCard(g, key) { // Mischen ohne Zurücklegen, bei leerem Stapel wird neu gemischt
  let d = ((g.decks ||= {})[key] ||= []); if (!d.length) { const ids = DECKS[key].map(c => c.id); d = g.decks[key] = FIXED_DECKS ? ids : shuffle(ids); }
  const id = d.shift(); return DECKS[key].find(c => c.id === id);
}
function drawerFor(g, targetId) { // Für den Spielleiter selbst zieht der Bankdirektor (sonst der Polizeichef) – so kann er sich keine Karten aussuchen oder wiederholen
  if (targetId !== g.hostId) return g.hostId; const pick = r => g.players.find(p => p.role === r && p.id !== g.hostId)?.id; return pick('bankdirektor') || pick('polizeichef') || g.hostId;
}
function moodText(g) { const st = stocksOf(g); prepDeck(st); const rest = st.deck.map(i => CARDS[i]).filter(readable); return `Marktstimmung: noch ${rest.length} Karten im Aktienstapel – ${rest.filter(c => c.pct > 0 || c.div).length} positive, ${rest.filter(c => c.pct < 0).length} negative.`; }
function nextCardText(g) { const c = prepDeck(stocksOf(g)); return `Die nächste Aktien-Ereigniskarte ist „${c.t}“: ${describe(c)}.`; }
// ---- Verdeckte Koffer im Schwarzmarkt: 2 pro Runde (Runde = LOS des Spielleiters), Inhalt erst nach dem Kauf sichtbar ----
const KOFFER = [['geld', 30], ['leer', 20], ['joker', 13], ['kredit', 13], ['papiere', 12], ['steuer', 12]], KOFFER_HINTS = ['verschlossen und schwer', 'aus dunkler Quelle', 'diskret verpackt', 'ohne Absender', 'mit Siegel', 'frisch eingetroffen'], SECRET_LOAN = 2000, SECRET_LOAN_RATE = 0.20;
function kofferRefill(g) {
  const m = (g.market ||= { closed: false, offers: [] }); m.offers.forEach(o => { if (o.koffer && o.status === 'offen') o.status = 'verschwunden'; });
  for (let i = 0; i < 2; i++) { let x = Math.random() * 100, kind = 'leer'; for (const [k, w] of KOFFER) { if (x < w) { kind = k; break; } x -= w; }
    m.offers.push({ id: rid(3), seller: null, title: `🧳 Verdeckter Koffer – ${pickOne(KOFFER_HINTS)}`, price: 300 + 50 * crypto.randomInt(11), koffer: kind, status: 'offen', t: Date.now() }); }
}
function kofferOpen(g, me, o, price) { // Wirkung des gekauften Koffers; Rückgabe = Text für den Käufer
  if (o.koffer === 'leer') return 'Leere Kiste. Pech gehabt.';
  if (o.koffer === 'geld') { const a = Math.round(price * rr(0, 1.8) / 10) * 10; if (a) { g.accounts[me.id].G += a; (g.mkt ||= { G: 0 }).G -= a; g.log.push({ t: Date.now(), type: 'schwarzmarkt', from: null, to: me.id, cur: 'G', amt: a, note: '', privNote: 'Geldkoffer' }); } return a ? `Geldkoffer: ${a} G!` : 'Geldkoffer – aber nur Zeitungspapier drin. 0 G.'; }
  if (o.koffer === 'papiere') { (g.papers ||= {})[me.id] = true; return 'Gefälschte Papiere: Die nächste Polizeistrafe gegen dich platzt automatisch.'; }
  if (o.koffer === 'steuer') { (g.taxFree ||= {})[me.id] = true; return 'Steuerschlupfloch: Dein nächster Aktienverkauf mit Gewinn ist steuerfrei.'; }
  if (o.koffer === 'joker') { (g.joker ||= {})[me.id] = true; return 'Gerichts-Joker: Bei deiner nächsten Jury-Abstimmung zählt deine Stimme doppelt (wird automatisch eingesetzt).'; }
  if (o.koffer === 'kredit') { const due = ((g.los || {})[me.id] || 0) + 2, repay = Math.round(SECRET_LOAN * (1 + SECRET_LOAN_RATE)); (g.loans ||= []).push({ id: rid(3), pid: me.id, principal: SECRET_LOAN, repay, status: 'active', dueLos: due, secret: true, t: Date.now() });
    g.accounts[me.id].G += SECRET_LOAN; (g.mkt ||= { G: 0 }).G -= SECRET_LOAN; g.log.push({ t: Date.now(), type: 'schwarzmarkt', from: null, to: me.id, cur: 'G', amt: SECRET_LOAN, note: '', privNote: 'Geheimer Kredit' });
    return `Geheimer Kredit: ${SECRET_LOAN} G sofort auf dein Konto, ohne Bankdirektor. Zurück: ${repay} G, fällig nach 2 LOS (Bank-Reiter, Kredite).`; }
  return '';
}
function offerSecret(g, id) { // Inhalt der Schwarzmarkt-Angebote: Informationen werden echt erzeugt, Dienste sind Gutscheine, die am Tisch eingelöst werden
  if (id === 's1') return moodText(g); if (id === 's4') return `${moodText(g)} ${nextCardText(g)}`; if (id === 's7') return nextCardText(g); if (id === 's25') return `${nextCardText(g)} ${moodText(g)}`;
  const c = DECKS.sonder.find(x => x.id === id); return c ? `Gutschein „${c.t}“: ${c.d} Der Spielleiter löst ihn am Tisch ein.` : 'Keine Information.';
}
function applyCard(g, card, deckKey, ctx) {
  const { target } = ctx, active = g.players.filter(p => !(g.bankrupt || []).some(x => x.pid === p.id && x.status === 'bestätigt')), st = stocksOf(g), notes = [];
  const give = (f, p) => bankMove(g, p.id, f.cur, deckKey === 'sonder' && f.amt < 0 ? -blackShield(g, p.id, -f.amt, card.t) : f.amt, 'karte', card.t);
  for (const f of card.fx) {
    if (f.k === 'give') (f.who === 'all' ? active : [target]).forEach(p => give(f, p));
    else if (f.k === 'choice') { (g.choices ||= []).push({ id: rid(3), pid: target.id, title: card.t, a: f.a, b: f.b }); notes.push(`${target.name} muss wählen`); }
    else if (f.k === 'stock') { st.prev = { ...st.prices }; const ids = f.n === 'all' ? COMPANIES.map(c => c[0]) : shuffle(COMPANIES.map(c => c[0])).slice(0, f.n);
      for (const id of ids) st.prices[id] = clampPrice(st, id, st.prices[id] * (1 + f.pct / 100)); notes.push(`${ids.map(coName).join(', ')} ${f.pct > 0 ? '+' : ''}${f.pct} %`); st.hist.push({ p: { ...st.prices }, e: `${card.t}: ${ids.map(coName).join(', ')} ${f.pct > 0 ? '+' : ''}${f.pct} %` }); st.hist = st.hist.slice(-300); st.seq = (st.seq || 0) + 1; }
    else if (f.k === 'bank') g.bank.G += f.amt;
    else if (f.k === 'casinoP') { if (g.players.some(p => p.role === 'casino')) { const c = casinoOf(g); c.P += f.amt; c.log.push({ t: Date.now(), type: 'einzahlung', amt: f.amt, note: f.note }); notes.push(`Casino-Konto +${f.amt} P`); } }
    else if (f.k === 'race') { if (g.players.some(p => p.role === 'casino')) { raceSettle(g); if (casinoOf(g).P < 0) notes.push('Kein Rennen: das Casino-Konto ist im Minus'); else if (!g.race || g.race.status === 'done') { g.race = raceNew(); notes.push('Pferderennen ist offen – jetzt wetten!'); } } }
    else if (f.k === 'market') { const m = (g.market ||= { closed: false, offers: [] }); if (f.v === 'close') m.closed = true; if (f.v === 'open') { m.closed = false; } if (f.v === 'boom') m.boom = true; }
    else if (f.k === 'reset') { const p = g.players.find(x => x.role === f.role); if (p && g.used?.[p.id]) delete g.used[p.id][f.ability]; }
    else if (f.k === 'tip') { const id = shuffle(COMPANIES.filter(c => !isStartup(c[0])).map(c => c[0]))[0]; prepDeck(st); const rest = st.deck.map(i => CARDS[i]).filter(c => c.all || c.co === id); addSecret(g, target.id, `Tipp ${coName(id)}: Kurs ${st.prices[id]} G. Im Kartenstapel noch ${rest.filter(c => c.pct > 0 || c.div).length} positive und ${rest.filter(c => c.pct < 0).length} negative Karten für diese Firma.`); }
    else if (f.k === 'offer') { ((g.market ||= { closed: false, offers: [] }).offers).push({ id: rid(3), seller: null, title: card.t, price: f.price, card: card.id, secret: null, status: 'offen', t: Date.now() }); notes.push(`Angebot im Schwarzmarkt (${f.price} D)`); }
  }
  news(g, `🎴 ${DECK_NAMES[deckKey]}${card.cat ? ' (' + card.cat + ')' : ''}: ${card.t}${target ? ' · ' + target.name : ''} – ${card.d}${card.fx.length ? '' : ' (am Tisch umsetzen)'}${notes.length ? ' [' + notes.join('; ') + ']' : ''}`);
}
// ---- Karrierekarten: Fähigkeit der normalen Spieler (ohne Rollenfähigkeit). Pro eigener Runde darf EINE Karte gezogen werden (zufällig) ----
const CK = {
  once: [['Leistungsprämie', 100], ['Quartalsbonus', 150], ['Jahresendprämie', 300], ['Überstundenvergütung', 75], ['Erfolgsprämie', 200], ['Spontanbonus', 50], ['Vertriebsprämie', 250], ['Pünktlichkeitsprämie', 60], ['Weiterbildungszuschuss', 120], ['Firmenjubiläum', 180], ['Mitarbeiter des Monats', 100], ['Kundenlob', 80], ['Sonderzahlung', 140], ['Schichtprämie', 90]],
  temp: [['Leistungszulage', 50, 2], ['Schichtzulage', 30, 4], ['Überstundenpauschale', 40, 3], ['Erfolgsbeteiligung', 75, 2], ['Sonderzulage', 100, 1], ['Hitzezulage', 20, 5], ['Weihnachtsgeld-Vorschuss', 60, 2], ['Fahrtkostenzuschuss', 25, 4], ['Gefahrenzulage', 45, 3], ['Nachtzuschlag', 35, 3], ['Teamzulage', 55, 2], ['Messezulage', 80, 1], ['Bereitschaftszulage', 30, 5], ['Wochenendzuschlag', 65, 2]],
  perm: [['Beförderung', 25], ['Tarifanpassung', 15], ['Gehaltsverhandlung', 20], ['Lohnerhöhung', 30], ['Inflationsausgleich', 10], ['Dienstalterszulage', 15]],
  loyal: [['Treuebonus', 150], ['Betriebstreue', 100], ['Jubiläumsgeld', 200], ['Treueprämie', 120], ['Stammkundenbonus', 80], ['Mitarbeiterbindung', 180], ['Dankeschön vom Chef', 250], ['Loyalitätsprämie', 140], ['Langjährige Zugehörigkeit', 160], ['Treue Seele', 60]],
  delayed: [['Treuebonus nach Probezeit', 200, 2], ['Zukunftsprämie', 150, 1], ['Halteprämie', 250, 3], ['Bindungsbonus', 180, 2], ['Jubiläumsbonus', 300, 4], ['Sparplan der Firma', 120, 2], ['Betriebsrente (Vorschuss)', 220, 3], ['Abfindungsfonds', 160, 2], ['Karrieresprung-Prämie', 280, 3], ['Treueprämie Jahr 2', 100, 1]],
  mult: [['Gehaltssprung', 50], ['Doppelte Schicht', 100], ['Bonusjahr', 25], ['Rekordquartal', 75], ['Chefs Liebling', 50], ['Triple-Bonus', 100]],
  cur: [['Sachbezug in Dollar', 'D', 50], ['Spesenpauschale', 'D', 75], ['Trinkgeldkasse', 'D', 100], ['Nebenjob', 'D', 60], ['Casino-Gutschein', 'P', 100], ['Spielabend-Zuschuss', 'P', 150], ['Pokerrunde im Büro', 'P', 200], ['Gewinnspiel', 'P', 120]],
};
const CAREER = (() => { const out = [], order = ['once', 'temp', 'perm', 'loyal', 'delayed', 'mult', 'cur']; let more = true;
  for (let i = 0; more; i++) { more = false; for (const k of order) { const c = CK[k][i]; if (!c) continue; more = true; const n = out.length + 1, id = 'k' + n;
    if (k === 'once') out.push({ id, t: c[0], d: `Beim nächsten LOS erhältst du ${c[1]} G zusätzlich zum Gehalt.`, fx: [{ k, amt: c[1] }] });
    if (k === 'temp') out.push({ id, t: c[0], d: `${c[2] === 1 ? 'Beim nächsten LOS' : `Für die nächsten ${c[2]} LOS`} erhältst du ${c[2] === 1 ? '' : 'jeweils '}${c[1]} G mehr Gehalt.`, fx: [{ k, amt: c[1], n: c[2] }] });
    if (k === 'perm') out.push({ id, t: c[0], d: `Dein Gehalt steigt dauerhaft um ${c[1]} G pro LOS.`, fx: [{ k, amt: c[1] }] });
    if (k === 'loyal') out.push({ id, t: c[0], d: `Treuebonus: Du erhältst sofort ${c[1]} G von der Bank.`, fx: [{ k, amt: c[1] }] });
    if (k === 'delayed') out.push({ id, t: c[0], d: `Treuebonus: ${c[2] === 1 ? 'Beim nächsten LOS' : `Nach ${c[2]} weiteren LOS (beim ${c[2]}. von jetzt an)`} erhältst du ${c[1]} G zusätzlich.`, fx: [{ k, amt: c[1], n: c[2] }] });
    if (k === 'mult') out.push({ id, t: c[0], d: `Beim nächsten LOS erhältst du ${c[1]} % mehr Gehalt.`, fx: [{ k, pct: c[1] }] });
    if (k === 'cur') out.push({ id, t: c[0], d: `Beim nächsten LOS erhältst du zusätzlich ${c[2]} ${c[1]}.`, fx: [{ k, cur: c[1], amt: c[2] }] }); } } return out; })();
DECKS.karriere = CAREER;
function careerState(g, pid) { const c = ((g.career ||= {})[pid] ||= { perm: 0, temp: [], next: [], mult: [], nextCur: [], delayed: [] }); c.earned ||= { shortG: 0, shortD: 0, shortP: 0, longG: 0 }; return c; }
const bankSalary = B => B > 500000 ? 1500 : B > 200000 ? 800 : B > 150000 ? 600 : B > 110000 ? 500 : B >= 50000 ? 400 : B >= 10000 ? 300 : B > 0 ? 100 : 50; // Bankdirektor: Gehalt hängt von der Bankreserve ab
function baseSalary(g, pid) { // Casino-Besitzer: Gehalt hängt vom Casino-Konto ab (im Minus 20 G, ab 30.000 P 700 G, ab 50.000 P 1000 G, sonst 500 G)
  const r = roleOf(g, pid); if (r === 'bankdirektor') return bankSalary(g.bank.G); if (r !== 'casino') return ROLES[r][1]; const P = casinoOf(g).P; return P < 0 ? 20 : P >= 50000 ? 1000 : P >= 30000 ? 700 : 500;
}
function losPay(g, pid, dry) { // Gehalt bei LOS inkl. aller Karriere-Effekte; dry = nur Vorschau, nichts verbrauchen
  const base = baseSalary(g, pid), c = dry ? JSON.parse(JSON.stringify(careerState(g, pid))) : careerState(g, pid), n = ((g.los || {})[pid] || 0) + 1; let G = base, D = 0, P = 0; const parts = [`Gehalt ${base}`];
  if (c.perm) { G += c.perm; c.earned.longG += c.perm; parts.push(`Dauerzulage ${c.perm}`); }
  for (const x of c.temp) { G += x.amt; c.earned.shortG += x.amt; parts.push(`${x.title} ${x.amt}`); x.left--; } c.temp = c.temp.filter(x => x.left > 0);
  for (const x of c.next) { G += x.amt; c.earned.shortG += x.amt; parts.push(`${x.title} ${x.amt}`); } c.next = [];
  for (const m of c.mult) { const a = Math.round(base * m.pct / 100); G += a; c.earned.shortG += a; parts.push(`${m.title} +${m.pct} % = ${a}`); } c.mult = [];
  for (const x of c.nextCur) { if (x.cur === 'D') { D += x.amt; c.earned.shortD += x.amt; } else { P += x.amt; c.earned.shortP += x.amt; } parts.push(`${x.title} ${x.amt} ${x.cur}`); } c.nextCur = [];
  for (const d of c.delayed) if (n >= d.atLos) { G += d.amt; c.earned.shortG += d.amt; parts.push(`${d.title} ${d.amt}`); } c.delayed = c.delayed.filter(d => n < d.atLos);
  return { G, D, P, note: parts.join(' + ') };
}
const gauss = () => { let u = 0; while (!u) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); };
const rr = (a, b) => a + Math.random() * (b - a), pickOne = a => a[crypto.randomInt(a.length)];
const VOL = { s1: .03, s2: .03, mt: .09, re: .05, ge: .08, ff: .07, tx: .06, gs: .09 }; // typische Schwankung pro Ereignis je Firma (wird je Spiel zufällig skaliert)
function makeParams(base) { // eigene Persönlichkeit jeder Aktie: Schwankung, Marktempfindlichkeit, Startphase
  const out = {}; for (const [id] of COMPANIES) out[id] = { vol: (VOL[id] || .07) * rr(.7, 1.45), beta: rr(.3, 1.7), mode: pickOne(['bull', 'bear', 'flat', 'flat']), mag: rr(.015, .05), last: 0 }; return out;
}
function newMarket() { // zufällige Startkurse: 65 % bis 150 % des Richtwerts
  const base = {}, prices = {}; for (const c of COMPANIES) base[c[0]] = prices[c[0]] = Math.max(isStartup(c[0]) ? 8 : 15, Math.round(c[3] * rr(.65, 1.5)));
  return { prices, prev: { ...prices }, base, params: makeParams(base), deck: [], last: null };
}
function marketTick(st, card) { // jede gezogene Aktienkarte = ein Börsenschritt: Trendphase + Zufall + Marktstimmung + Kartenwirkung + seltene Ausreißer
  st.prev = { ...st.prices }; const calm = !!(card && card.calm), mkt = gauss() * .015 * (calm ? .3 : 1);
  for (const [id] of COMPANIES) {
    if (isStartup(id)) { // Startups: nur leichtes Zittern; große Bewegungen kommen ausschließlich über Karten
      let r = .02 * gauss(); if (Math.random() < .3) r *= .1; r = Math.max(-.05, Math.min(.05, r));
      if (card && card.pct && (card.all || card.co === id)) r += card.pct / 100 * (card.all ? 1.5 : rr(.35, 1.1)); // Marktkarten wirken verstärkt, Startup-Karten unterschiedlich stark (nie genau vorhersehbar)
      st.prices[id] = clampPrice(st, id, st.prices[id] * Math.max(.02, 1 + r)); continue;
    }
    const P = st.params[id], ratio = st.prices[id] / st.base[id];
    if (Math.random() < .12 || (ratio > 3 && P.mode === 'bull' && Math.random() < .3) || (ratio < .4 && P.mode === 'bear' && Math.random() < .3)) { // Phasenwechsel (überhitzte Kurse kippen eher)
      const x = Math.random(); P.mode = ratio > 3 ? (x < .6 ? 'bear' : 'flat') : ratio < .4 ? (x < .6 ? 'bull' : 'flat') : x < .35 ? 'bull' : x < .7 ? 'bear' : 'flat'; P.mag = rr(.015, .05);
    }
    const trend = P.mode === 'bull' ? P.mag : P.mode === 'bear' ? -P.mag : 0, scale = (P.mode === 'flat' ? .3 : 1) * (calm ? .25 : 1);
    let r = trend + .006 + P.vol * scale * gauss() + P.beta * mkt + .25 * P.last;
    if (!calm && Math.random() < .05) r += (Math.random() < .5 ? -1 : 1) * rr(.12, .4); // Ausreißer: Kurssprung oder Absturz
    if (Math.random() < .12) r *= .1; // Stillstand
    if (card && card.pct && (card.all || card.co === id)) r += card.pct / 100; // die Karte wirkt immer zusätzlich
    r = Math.max(-.45, Math.min(.8, r)); P.last = Math.max(-.1, Math.min(.1, r));
    st.prices[id] = clampPrice(st, id, st.prices[id] * (1 + r));
  }
}
const heldOf = (g, pid, id) => ((g.hold || {})[pid] || {})[id] || 0;
function stocksOf(g) {
  if (!g.stocks) { g.stocks = newMarket(); g.hold ||= {}; }
  g.stocks.base ||= { ...BASE }; g.stocks.params ||= makeParams(g.stocks.base); // ältere Spielstände
  for (const [id, , , nom] of COMPANIES) if (g.stocks.prices[id] == null) { const b = Math.max(8, Math.round(nom * rr(.65, 1.5))); g.stocks.base[id] = g.stocks.prices[id] = b; g.stocks.prev[id] = b; g.stocks.params[id] = makeParams()[id]; (g.stocks.hist || []).forEach(h => { if (h.p && h.p[id] == null) h.p[id] = b; }); }
  g.stocks.hist ||= [{ p: { ...g.stocks.prices }, e: 'Börsenstart' }]; // Kursverlauf für die Statistik
  return g.stocks;
}
function view(g, pid) {
  const online = new Set([...(clients[g.code] || [])].map(c => c.pid));
  const me = g.players.find(p => p.id === pid), cd = g.status === 'running' && me && g.accounts && g.accounts[pid] ? cardOf(g, pid) : null;
  return {
    tiers: CARD_TIERS, wealth: cd ? cd.worth : null, card: cd ? cd.card : null,
    code: g.code, name: g.name, max: g.max, status: g.status, hostId: g.hostId, me: pid, round: g.round || 0,
    players: g.players.map(p => ({ id: p.id, name: p.name, role: p.role, bot: !!p.bot, tier: PUBLIC_TIERS && g.status === 'running' && g.accounts && g.accounts[p.id] ? (tierOf(worthOf(g, p.id).total) || {}).id || null : null, insolvent: (g.bankrupt || []).some(x => x.pid === p.id && x.status === 'bestätigt'), online: p.bot || online.has(p.id) })),
    bots: pid === g.hostId ? g.players.filter(p => p.bot).map(p => ({ name: p.name, token: p.token })) : [], // nur der Spielleiter darf zwischen Testspielern wechseln
    account: g.status === 'running' && me ? g.accounts[pid] : null, // Konten nur für den Besitzer sichtbar
    pending: g.status === 'running' ? (g.pending || []).filter(r => r.pid === pid || approverId(g, r.pid) === pid).map(r => ({ id: r.id, pid: r.pid, canApprove: approverId(g, r.pid) === pid })) : [],
    los: (g.los || {})[pid] || 0,
    loans: (g.loans || []).filter(l => l.pid === pid || (!l.secret && approverId(g, l.pid) === pid)).map(l => ({ id: l.id, pid: l.pid, principal: l.principal, repay: l.repay, status: l.status, canDecide: l.status === 'requested' && approverId(g, l.pid) === pid, deferred: !!l.deferred, defers: l.defers || (l.deferred ? 1 : 0), deferFee: Math.round(l.principal * DEFER_FEE), canDefer: l.status === 'active' && !l.secret && approverId(g, l.pid) === pid, secret: !!l.secret, dueIn: l.status === 'active' ? l.dueLos - ((g.los || {})[l.pid] || 0) : null })),
    stocks: g.status === 'running' ? (() => { const st = stocksOf(g); return { last: st.last, seq: st.seq || 0, tax: pid ? sellRate(g, pid) || SELL_FEE : SELL_FEE, hist: st.hist.slice(-150).map(h => ({ p: COMPANIES.map(c => h.p[c[0]]), e: h.e })), companies: COMPANIES.map(([id, name, sector]) => ({ id, name, sector, base: st.base[id], price: st.prices[id], prev: st.prev[id], held: heldOf(g, pid, id), avg: heldOf(g, pid, id) ? Math.round((((g.cost || {})[pid] || {})[id] ?? heldOf(g, pid, id) * st.base[id]) / heldOf(g, pid, id)) : 0 })) }; })() : null,
    rnd: rnd(g, pid), used: usedMap(g, pid), freeArmed: !!(g.freeSell || {})[pid], taxFree: !!(g.taxFree || {})[pid], secrets: (g.secrets || {})[pid] || [], news: (g.news || []).slice(-15).reverse(),
    laws: g.status === 'running' ? { library: LAWS, active: activeLaws(g), vote: g.vote ? { id: g.vote.id, lawId: g.vote.lawId, name: g.vote.lawId === 'fund' ? 'Förderprogramm' : LAWS.find(x => x.id === g.vote.lawId).name, desc: g.vote.lawId === 'fund' ? `Jeder Spieler erhält ${FUND_AMOUNT} G von der Bank.` : LAWS.find(x => x.id === g.vote.lawId).desc, voted: Object.keys(g.vote.votes).length, total: g.players.length, need: Math.floor(g.players.length / 2) + 1, mine: g.vote.votes[pid] } : null } : null,
    casino: g.status === 'running' && me && me.role === 'casino' ? { P: casinoOf(g).P, log: casinoOf(g).log.slice(-60).reverse(), limit: CASINO_LIMIT, big: CASINO_BIG } : null,
    race: g.status === 'running' && g.race ? (() => { const r = g.race, run = r.status !== 'open'; return { id: r.id, status: r.status, now: Date.now(), startAt: r.startAt || null, ms: RACE_MS, min: RACE_MIN, max: RACE_MAX, horses: r.horses.map(h => ({ n: h.n, c: h.c, odds: h.odds })), my: r.bets[pid] || null, count: Object.keys(r.bets).length, pot: Object.values(r.bets).reduce((a, x) => a + x.amt, 0), bets: me && me.role === 'casino' ? Object.entries(r.bets).map(([p, x]) => ({ name: pname(g, p), h: x.h, amt: x.amt })) : null, script: run ? { order: r.order, fin: r.fin, seg: r.seg } : null, paid: r.status === 'done' ? (r.paid || {})[pid] || 0 : null, done: r.status === 'done' }; })() : null,
    slot: g.status === 'running' ? { on: g.players.some(p => p.role === 'casino'), owner: me?.role === 'casino', stake: SLOT_STAKE, fruits: [...SLOT_FRUITS, SLOT_SPECIAL], last: (g.spins || {})[pid] || null } : null,
    casinoReq: g.status === 'running' ? (casinoOf(g).req || []).filter(r => me && (me.role === 'casino' || casinoApprover(g) === pid)).map(r => ({ id: r.id, to: r.to, amount: r.amount, note: r.note, canDecide: casinoApprover(g) === pid })) : [],
    ex: { fees: { casino: FEE_CASINO, bank: pid && g.accounts && g.accounts[pid] ? feeBankOf(g, pid) : FEE_BANK }, los: (g.los || {})[pid] || 0, dLeft: D_LIMIT - dEx(g, pid).used, dLimit: D_LIMIT }, rate: pid && g.accounts && g.accounts[pid] ? loanRate(g, pid) : hasLaw(g, 'nied') ? 0.05 : 0.10, loanExtra: pid && g.accounts && g.accounts[pid] ? LOAN_EXTRA[rankOf(g, pid)] || [] : [],
    decks: Object.entries(DECKS).filter(([k]) => k !== 'karriere').map(([k, v]) => ({ key: k, name: DECK_NAMES[k], left: (g.decks || {})[k]?.length ?? v.length, total: v.length, target: TARGET_DECKS.includes(k) })), lastDraw: g.lastDraw || null, choices: (g.choices || []).filter(c => c.pid === pid),
    drawTargets: g.players.filter(p => drawerFor(g, p.id) === pid).map(p => p.id), canDrawEvents: pid === g.hostId,
    salaryNext: g.status === 'running' && me ? losPay(g, pid, true) : null,
    career: me && ['normal1', 'normal2'].includes(me.role) ? (() => { const c = careerState(g, pid), base = ROLES[me.role][1]; return { done: !!g.careerDone, earned: c.earned, base, finalSalary: base + c.perm, used: !!usedMap(g, pid).career, last: (g.lastCareer || {})[pid] || null, perm: c.perm, temp: c.temp, next: c.next, mult: c.mult, nextCur: c.nextCur, delayed: c.delayed.map(d => ({ ...d, in: d.atLos - ((g.los || {})[pid] || 0) })), left: (g.decks || {}).karriere?.length ?? CAREER.length, total: CAREER.length }; })() : null,
    estate: me && me.role === 'makler' ? (() => { const e = estateOf(g); return { max: EST_MAX, rent: EST_RENT, vacant: EST_VACANT, cost: EST_COST, buyTax: EST_BUY_TAX, sellTax: EST_SELL_TAX, last: e.lastTick || null, extrasAll: Object.fromEntries(Object.entries(EST_EXTRAS).map(([k, x]) => [k, x.n])),
      open: e.open.map(p => ({ id: p.id, name: p.name, type: p.type, base: p.base, cond: p.cond, ask: p.ask, tax: Math.round(p.ask * EST_BUY_TAX) })),
      mine: e.mine.map(p => ({ id: p.id, name: p.name, type: p.type, base: p.base, cond: p.cond, loc: p.loc, value: estVal(p), net: estNet(p), rent: p.rent, build: p.build, extras: p.extras, paid: p.paid, reno: [10, 25, 50, 100].map(d => p.cond + d > 100 ? 100 : p.cond + d).filter((v, i, a) => v > p.cond && a.indexOf(v) === i).map(to => ({ to, cost: estRenoCost(p, to) })), opts: Object.entries(EST_EXTRAS).filter(([k, x]) => x.k.includes(p.kind) && !p.extras.includes(k)).map(([k, x]) => ({ k, n: x.n, cost: Math.round(p.base * x.c), gain: Math.round(x.v * p.base * p.loc), min: x.min, ok: p.cond >= x.min })) })) }; })() : null,
    fines: (g.fines || []).filter(f => f.target === pid || f.by === pid).slice(-10).reverse().map(f => ({ id: f.id, by: f.by, target: f.target, cat: f.cat, amt: f.amt, reason: f.reason, objected: f.objected, refunded: !!f.refunded })), policeMax: POLICE_MAX,
    meta: { contractTypes: CONTRACT_TYPES, cats: CASE_CATS, verdicts: VERDICTS },
    contracts: (g.contracts || []).filter(c => c.parties.includes(pid)).slice(-20).reverse().map(c => ({ id: c.id, type: c.type, title: c.title, text: c.text, parties: c.parties.map(p => ({ pid: p, ok: !!c.accepted[p] })), amount: c.amount, payer: c.payer, payee: c.payee, broker: c.broker, status: c.status, ended: Object.keys(c.ended).length, myEnd: !!c.ended[pid], myOk: !!c.accepted[pid] })),
    cases: (g.cases || []).filter(c => involved(g, c, pid)).slice(-15).reverse().map(c => ({ id: c.id, no: c.no, canDecide: deciderOf(g, c) === pid, plaintiff: c.plaintiff, defendant: c.defendant, category: c.category, desc: c.desc, amount: c.amount, status: c.status, fine: CASE_CATS[c.category], lawyers: c.lawyers, evidence: c.evidence, verdict: c.verdict, isJuror: voterList(c).some(v => v.pid === pid), myW: (voterList(c).find(v => v.pid === pid) || {}).w, voters: c.status === 'jury' ? voterList(c).map(v => ({ pid: v.pid, w: v.w, kind: v.kind, done: !!c.votes[v.pid] })) : undefined, myVote: c.votes[pid], jurors: pid === g.hostId ? c.jurors : undefined, fineId: c.fineId, note: c.note })),
    market: { closed: !!(g.market || {}).closed, boom: !!(g.market || {}).boom, offers: ((g.market || {}).offers || []).filter(o => o.status === 'offen' || o.seller === pid || o.buyer === pid).slice(-25).reverse().map(o => ({ id: o.id, seller: o.seller, title: o.title, price: (g.market || {}).boom ? Math.round(o.price * 0.75) : o.price, status: o.status, buyer: o.seller === pid || o.buyer === pid ? o.buyer : undefined })) },
    bankrupt: (g.bankrupt || []).filter(x => x.status !== 'abgelehnt'),
    final: g.status === 'ended' ? g.final : null, property: g.status === 'running' && pid === g.hostId ? (g.property || {}) : null,
    parking: g.status === 'running' ? (g.freepark || { G: 0 }).G : 0,
    bigPay: BIG_PAY, payouts: (g.payouts || []).filter(r => r.pid === pid || r.by === pid || apprOf(g, r) === pid).map(r => ({ id: r.id, pid: r.pid, by: r.by || null, cur: r.cur || 'G', source: r.source, amount: r.amount, note: r.note, canDecide: apprOf(g, r) === pid, apprName: (g.players.find(p => p.id === apprOf(g, r)) || {}).name })),
    bank: me?.role === 'bankdirektor' ? g.bank : null,
    log: g.status === 'running' && me ? g.log.filter(l => (me.role === 'bankdirektor' && !['aktienkauf', 'aktienverkauf', 'dividende', 'automat_einsatz', 'automat_gewinn', 'pferdewette', 'pferdewette_gewinn', 'casino_auszahlung', 'casino_einzahlung', 'immobilien', 'immobilienkauf', 'immobilienverkauf'].includes(l.type)) || l.from === pid || l.to === pid).slice(-60).reverse().map(l => l.privNote && l.from !== pid && l.to !== pid ? { ...l, privNote: undefined } : l) : [],
    roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, { name: v[0], salary: v[1] }])),
  };
}
setInterval(() => { for (const g of Object.values(games)) if (g && g.race && g.race.status === 'running' && raceSettle(g)) broadcast(g); }, 4000); // falls der Server mitten im Rennen neu startet
function broadcast(g) { g.touched = Date.now(); checkTiers(g); for (const c of clients[g.code] || []) c.res.write(`data: ${JSON.stringify(view(g, c.pid))}\n\n`); save(); }

class Err extends Error { constructor(m, s = 400) { super(m); this.status = s; } }
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1);[a[i], a[j]] = [a[j], a[i]]; } return a; };
function auth(g, token) { const p = g.players.find(x => x.token === token && token); if (!p) throw new Err('Nicht angemeldet', 401); return p; }
function getGame(code) { const g = games[String(code).toUpperCase()]; if (!g) throw new Err('Spielcode nicht gefunden', 404); return g; }
function addPlayer(g, name) {
  name = clean(name);
  if (!name) throw new Err('Bitte einen Namen eingeben');
  if (g.players.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Err('Name ist schon vergeben');
  const p = { id: rid(4), token: rid(16), name, role: null };
  g.players.push(p); return p;
}

// ---- Spielautomat „Fortuna Fruits“: Einsatz 50 P; Ergebnis wird auf dem Server ausgewürfelt ----
// ---- Pferderennen: der Casino-Besitzer öffnet und startet, alle anderen wetten in P; der Sieger wird erst beim Start nach den echten Chancen gelost (Casino-Vorteil ca. 10 %) ----
const RACE_NAMES = ['Blitz', 'Goldmähne', 'Sturmwind', 'Schwarze Perle', 'Donnerhuf', 'Silberpfeil', 'Sternschnuppe', 'Wüstenkönig', 'Nachtfalke', 'Kaiserin', 'Feuerteufel', 'Glückspilz', 'Rote Rakete', 'Morgenstern'];
const RACE_COLORS = ['#e23b3b', '#f0b429', '#2f80ed', '#27ae60', '#9b51e0', '#f2f2f2'], RACE_MIN = 10, RACE_MAX = 5000, RACE_MS = 13500, RACE_LEAD = 3500, RACE_EDGE = 0.9;
function raceNew() {
  const w = shuffle([34, 24, 16, 12, 8, 6].map(x => x * rr(.8, 1.25))), sum = w.reduce((a, b) => a + b, 0), names = shuffle(RACE_NAMES.slice()).slice(0, 6);
  return { id: rid(3), status: 'open', bets: {}, t: Date.now(), horses: w.map((x, i) => ({ n: names[i], c: RACE_COLORS[i], p: x / sum, odds: Math.max(1.2, Math.round(RACE_EDGE * sum / x * 10) / 10) })) };
}
function raceScript(r) { // Sieger nach Wahrscheinlichkeit, Rest gewichtet; je Pferd 12 Teilstrecken mit wechselndem Tempo (Führungswechsel), Zielzeiten nach Platz
  let x = Math.random(), win = 5; for (let i = 0; i < 6; i++) { if (x < r.horses[i].p) { win = i; break; } x -= r.horses[i].p; }
  const rest = [0, 1, 2, 3, 4, 5].filter(i => i !== win), order = [win]; while (rest.length) { const tot = rest.reduce((a, i) => a + r.horses[i].p, 0); let y = Math.random() * tot, k = 0; for (; k < rest.length - 1; k++) { if (y < r.horses[rest[k]].p) break; y -= r.horses[rest[k]].p; } order.push(rest.splice(k, 1)[0]); }
  let T = 10.2 + Math.random() * .5; const fin = []; order.forEach((h, pl) => { fin[h] = Math.min(T, 12.6 + pl * .05); T += pl === 0 ? (Math.random() < .35 ? rr(.03, .12) : rr(.15, .6)) : rr(.1, .6); });
  const seg = r.horses.map(() => { const v = Array.from({ length: 12 }, () => rr(.6, 1.4)), tot = v.reduce((a, b) => a + b, 0); let c = 0; return v.map(z => Math.round((c += z / tot) * 1000) / 1000); });
  r.winner = win; r.order = order; r.fin = fin.map(t => Math.round(t * 100) / 100); r.seg = seg;
}
function raceSettle(g) { // nach dem Rennen: Gewinne vom Casino-Konto auszahlen (darf ins Minus)
  const r = g.race; if (!r || r.status !== 'running' || Date.now() < r.startAt + RACE_MS) return false; const c = casinoOf(g), h = r.horses[r.winner]; r.status = 'done'; r.paid = {};
  for (const [pid, bt] of Object.entries(r.bets)) if (bt.h === r.winner && g.accounts[pid]) { const win = Math.round(bt.amt * h.odds); g.accounts[pid].P += win; c.P -= win; r.paid[pid] = win;
    g.log.push({ t: Date.now(), type: 'pferdewette_gewinn', from: null, to: pid, cur: 'P', amt: win, note: `Pferderennen · ${h.n} (Quote ${h.odds})` }); c.log.push({ t: Date.now(), type: 'auszahlung', amt: win, note: `Pferderennen: ${pname(g, pid)} gewinnt ${win} P auf ${h.n}` }); }
  c.log = c.log.slice(-200); const big = Object.entries(r.paid).filter(([, v]) => v >= CASINO_BIG);
  news(g, `🏇 Pferderennen: ${h.n} gewinnt (Quote ${h.odds})!${big.length ? ' ' + big.map(([p, v]) => `${pname(g, p)} kassiert ${fmtN(v)} P!`).join(' ') : ''}`, big.length > 0); return true;
}
const fmtN = n => n.toLocaleString('de-DE');
const SLOT_STAKE = 50, SLOT_FRUITS = ['🍒', '🍋', '🍊', '🍇', '🍉', '🍓'], SLOT_SPECIAL = '🍍'; // 🍍 = Goldene Ananas (Spezialfrucht)
const SLOT_TABLE = [ // Wahrscheinlichkeit (kumuliert geprüft), Treffer, Gewinn, Spezialfrucht
  { p: .02 / 3, n: 5, win: 2000, special: true }, { p: .02 * 2 / 3, n: 5, win: 1000 }, { p: .05, n: 4, win: 200 }, { p: .20, n: 3, win: 50 }];
function slotRoll() {
  let u = crypto.randomInt(1e6) / 1e6, hit = null; for (const t of SLOT_TABLE) { if (u < t.p) { hit = t; break; } u -= t.p; }
  const all = [...SLOT_FRUITS, SLOT_SPECIAL], cnt = a => a.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {});
  let reels;
  if (hit) { const F = hit.special ? SLOT_SPECIAL : pickOne(SLOT_FRUITS), others = all.filter(x => x !== F); // genau n gleiche Früchte, der Rest ohne weiteren Gewinn
    do { reels = Array.from({ length: 5 }, () => pickOne(others)); const pos = shuffle([0, 1, 2, 3, 4]).slice(0, hit.n); pos.forEach(i => reels[i] = F); } while (Math.max(...Object.values(cnt(reels.filter(x => x !== F)))) >= 3 && reels.filter(x => x !== F).length >= 3);
    return { reels, n: hit.n, win: hit.win, special: !!hit.special, fruit: F };
  }
  do { reels = Array.from({ length: 5 }, () => pickOne(all)); } while (Math.max(...Object.values(cnt(reels))) >= 3); // 0–2 gleiche: kein Gewinn
  return { reels, n: Math.max(...Object.values(cnt(reels))), win: 0, special: false, fruit: null };
}
function casinoPay(g, c, p, amt, note, by) {
  c.P -= amt; g.accounts[p.id].P += amt; c.log.push({ t: Date.now(), type: 'auszahlung', amt, note: `an ${p.name}${note ? ' · ' + note : ''}${by ? ' · freigegeben' : ''}` }); c.log = c.log.slice(-200);
  g.log.push({ t: Date.now(), type: 'casino_auszahlung', from: null, to: p.id, cur: 'P', amt, note: 'Casino' + (note ? ' · ' + note : '') });
  if (amt > CASINO_BIG) news(g, `🎰 CASINO-AUSZAHLUNG: ${amt} P an ${p.name}!`, true);
}
function casinoPlayerDeposit(g, me, b) { // jeder Spieler darf P aufs Casino-Konto einzahlen (z. B. um am Tisch echte Chips zu bekommen)
  if (g.status !== 'running') throw new Err('Spiel läuft nicht'); if (!g.players.some(p => p.role === 'casino')) throw new Err('Es gibt keinen Casino-Besitzer');
  const amt = Number(b.amount); if (!Number.isInteger(amt) || amt < 1 || amt > 1e7) throw new Err('Ungültiger Betrag'); if (g.accounts[me.id].P < amt) throw new Err('Nicht genug P auf deinem Konto');
  const c = casinoOf(g); g.accounts[me.id].P -= amt; c.P += amt; c.log.push({ t: Date.now(), type: 'einzahlung', amt, note: `Einzahlung von ${me.name}` }); c.log = c.log.slice(-200);
  g.log.push({ t: Date.now(), type: 'casino_einzahlung', from: me.id, to: null, cur: 'P', amt, note: 'ans Casino' });
}
function approverId(g, reqPid) { // Bankdirektor bestätigt; seine eigenen Angelegenheiten bestätigt der Polizeichef
  const bank = g.players.find(p => p.role === 'bankdirektor');
  if (!bank || bank.id !== reqPid) return bank?.id;
  return g.players.find(p => p.role === 'polizeichef')?.id || (g.hostId !== reqPid ? g.hostId : undefined); // Polizeichef; ohne Polizeichef: Spielleiter
}
const parkOf = g => (g.freepark ||= { G: 0 });
const BIG_PAY = 1000; // ab dieser Summe (je Empfänger zwischen zwei seiner LOS) braucht eine Auszahlung des Bankdirektors die Freigabe des Polizeichefs
function bigPayAppr(g, recip) { // Freigabe: Polizeichef; ist er selbst Empfänger: Spielleiter (wenn nicht Bankdirektor), sonst ein unbeteiligter Spieler
  const bank = g.players.find(p => p.role === 'bankdirektor'), pol = g.players.find(p => p.role === 'polizeichef');
  if (pol && pol.id !== recip) return pol.id; if (g.hostId !== recip && g.hostId !== bank?.id) return g.hostId;
  return g.players.find(p => p.id !== recip && p.id !== bank?.id)?.id;
}
function paidSoFar(g, recip) { const n = (g.los || {})[recip] || 0, r = ((g.bankPaid ||= {})[recip] ||= { los: n, sum: 0 }); if (r.los !== n) { r.los = n; r.sum = 0; } return r; }
const apprOf = (g, r) => r.appr || approverId(g, r.pid);
function trade(g, me, b, buy) { // Investor-„Gebührenfrei“ wird nur verbraucht, wenn es bei diesem Handel Steuer spart, sonst bleibt es für den nächsten
  if (g.status !== 'running') throw new Err('Spiel läuft nicht');
  const st = stocksOf(g), co = COMPANIES.find(c => c[0] === b.co), q = Number(b.qty);
  if (!co) throw new Err('Unbekanntes Unternehmen'); if (!Number.isInteger(q) || q < 1 || q > 1000000) throw new Err('Ungültige Stückzahl (bitte eine ganze Zahl ab 1)');
  const id = co[0], h = ((g.hold ||= {})[me.id] ||= {}), cb = ((g.cost ||= {})[me.id] ||= {}), price = st.prices[id], total = price * q, acc = g.accounts[me.id], free = (g.freeSell ||= {})[me.id], fts = !free && hasLaw(g, 'fts') ? FTS : 0;
  if (cb[id] == null) cb[id] = (h[id] || 0) * st.base[id]; // Einstandswert (ältere Bestände: Startkurs)
  const logFts = () => fts && g.log.push({ t: Date.now(), type: 'transaktionssteuer', from: me.id, to: null, cur: 'G', amt: fts, note: 'Finanztransaktionssteuer' });
  if (buy) { if (acc.G < total + fts) throw new Err('Nicht genug G'); if (free && hasLaw(g, 'fts')) delete g.freeSell[me.id]; acc.G -= total + fts; (g.mkt ||= { G: 0 }).G += total; g.bank.G += fts; h[id] = (h[id] || 0) + q; cb[id] += total;
    g.log.push({ t: Date.now(), type: 'aktienkauf', from: me.id, to: null, cur: 'G', amt: total, note: `${q} × ${co[1]} à ${price} G` }); logFts();
    const inv = lawRec(g, 'invest'); if (inv && !inv.paid[me.id]) { inv.paid[me.id] = true; bankMove(g, me.id, 'G', INVEST_BONUS, 'gesetz', 'Investitionsförderung'); }
    if (hasLaw(g, 'aufsicht')) news(g, `📋 Börsenaufsicht: ${me.name} kauft ${q} × ${co[1]} à ${price} G`); return; }
  const held = h[id] || 0; if (held < q) throw new Err('So viele Aktien besitzt du nicht'); const loop = !free && (g.taxFree || {})[me.id] && total > Math.round(cb[id] * q / held); if (loop) delete g.taxFree[me.id]; if (free && (total > Math.round(cb[id] * q / held) || hasLaw(g, 'fts'))) delete g.freeSell[me.id]; // loop = Steuerschlupfloch aus dem Schwarzmarkt
  const basis = Math.round(cb[id] * q / held), profit = total - basis, rate = free || loop ? 0 : sellRate(g, me.id), fee = profit > 0 ? Math.round(profit * rate) : 0, feeBank = Math.round(fee / 3); // Gewinnsteuer 30 %: ein Drittel (10 % des Gewinns) an die Bank, zwei Drittel (20 %) an Frei Parken
  h[id] -= q; cb[id] = h[id] ? cb[id] - basis : 0; acc.G += total - fee - fts; (g.mkt ||= { G: 0 }).G -= total; g.bank.G += fts + feeBank; parkOf(g).G += fee - feeBank; // Verstecktes Marktkonto (g.mkt): nimmt Käufe auf, zahlt Verkäufe voll aus (darf ins Minus) – die Bankreserve bleibt unberührt, nur die Transaktionssteuer geht an die Bank
  g.log.push({ t: Date.now(), type: 'aktienverkauf', from: null, to: me.id, cur: 'G', amt: total - fee, note: `${q} × ${co[1]} à ${price} G (${profit >= 0 ? 'Gewinn' : 'Verlust'} ${Math.abs(profit)} G)${free ? ' · gebührenfrei' : loop ? ' · steuerfrei (Schlupfloch)' : ''}` }); logFts();
  if (fee) g.log.push({ t: Date.now(), type: 'aktiengebühr', from: me.id, to: null, cur: 'G', amt: fee, note: `${Math.round(rate * 100)} % Gewinn: ${feeBank} G → Bank, ${fee - feeBank} G → Frei Parken` });
  if (hasLaw(g, 'aufsicht')) news(g, `📋 Börsenaufsicht: ${me.name} verkauft ${q} × ${co[1]} à ${price} G`);
}
const actions = {
  kick(g, me, b) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    if (b.playerId === g.hostId) throw new Err('Spielleiter kann nicht entfernt werden');
    g.players = g.players.filter(p => p.id !== b.playerId);
    for (const c of clients[g.code] || []) if (c.pid === b.playerId) { c.res.write('event: kicked\ndata: {}\n\n'); }
  },
  addBot(g, me) { // Testmodus: Spielleiter legt Testspieler an, um allein alles ausprobieren zu können
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    if (g.players.length >= g.max) throw new Err('Die Lobby ist voll');
    let n = 1; while (g.players.some(p => p.name === 'Test ' + n)) n++;
    g.players.push({ id: rid(4), token: rid(16), name: 'Test ' + n, role: null, bot: true });
  },
  leave(g, me) {
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    if (me.id === g.hostId) throw new Err('Der Spielleiter kann nicht gehen');
    g.players = g.players.filter(p => p.id !== me.id);
  },
  assign(g, me, b) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    const p = g.players.find(x => x.id === b.playerId); if (!p) throw new Err('Spieler nicht gefunden');
    if (b.role) {
      if (!own(ROLES, b.role)) throw new Err('Ungültige Rolle');
      const other = g.players.find(x => x.role === b.role && x.id !== p.id);
      if (other) throw new Err(`${ROLES[b.role][0]} ist schon an ${other.name} vergeben`);
    }
    p.role = b.role || null;
  },
  randomize(g, me) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    const n = g.players.length; if (n < 1) return;
    // Pflichtrollen: Bankdirektor und Polizeichef sind immer dabei, übrige Rollen zufällig
    const must = ['bankdirektor', 'polizeichef'].slice(0, n), rest = shuffle(Object.keys(ROLES).filter(r => !must.includes(r))).slice(0, n - must.length);
    const pool = shuffle([...must, ...rest]);
    shuffle(g.players.slice()).forEach((p, i) => { p.role = pool[i]; });
  },
  start(g, me) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    if (g.players.length < 4) throw new Err('Mindestens 4 Spieler nötig');
    const miss = g.players.filter(p => !p.role); if (miss.length) throw new Err('Ohne Rolle: ' + miss.map(p => p.name).join(', '));
    const needR = ['bankdirektor', 'polizeichef'].filter(r => !g.players.some(p => p.role === r)); if (needR.length) throw new Err('Pflichtrolle fehlt: ' + needR.map(r => ROLES[r][0]).join(' und '));
    g.status = 'running'; g.round = 1; g.startedAt = Date.now(); g.bank = { G: BANK_G }; g.accounts = {}; g.log = [];
    g.pending = []; g.casino = null; casinoOf(g); kofferRefill(g);
    for (const p of g.players) { g.accounts[p.id] = { ...START }; g.log.push({ t: Date.now(), type: 'startkapital', from: null, to: p.id, cur: 'G', amt: START.G, note: `+ ${START.D} D, ${START.P} P` }); }
  },
  // ---- Phase 2: Konten & Bank ----
  los(g, me) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    if ((g.pending ||= []).some(r => r.pid === me.id)) throw new Err('Deine LOS-Meldung wartet schon auf Bestätigung');
    g.pending.push({ id: rid(3), pid: me.id, t: Date.now() });
  },
  losDecision(g, me, b) {
    const r = (g.pending || []).find(x => x.id === b.requestId); if (!r) throw new Err('Meldung nicht gefunden');
    if (approverId(g, r.pid) !== me.id) throw new Err('Du darfst diese Meldung nicht bestätigen', 403);
    g.pending = g.pending.filter(x => x !== r);
    if (!b.approve) { g.log.push({ t: Date.now(), type: 'los_abgelehnt', from: null, to: r.pid, cur: 'G', amt: 0, by: me.id }); return; }
    const pay = losPay(g, r.pid), sal = pay.G; // Grundgehalt + Karriere-Effekte
    g.bank.G -= sal; g.accounts[r.pid].G += sal; g.accounts[r.pid].D += pay.D; g.accounts[r.pid].P += pay.P; (g.los ||= {})[r.pid] = (g.los[r.pid] || 0) + 1;
    if (pay.D) g.log.push({ t: Date.now(), type: 'gehalt', from: null, to: r.pid, cur: 'D', amt: pay.D, note: 'Karriere-Bonus', by: me.id }); if (pay.P) g.log.push({ t: Date.now(), type: 'gehalt', from: null, to: r.pid, cur: 'P', amt: pay.P, note: 'Karriere-Bonus', by: me.id });
    if (roleOf(g, r.pid) === 'makler') estTick(g, r.pid);
    if (r.pid === g.hostId) kofferRefill(g); // neue Runde: 2 neue verdeckte Koffer
    const ent = lawRec(g, 'entlast'); if (ent && !ent.paid[r.pid]) { ent.paid[r.pid] = true; bankMove(g, r.pid, 'G', 50, 'gesetz', 'Steuerentlastung'); }
    for (const l of g.loans || []) if (l.pid === r.pid && l.status === 'active' && g.los[r.pid] > l.dueLos && !l.fee) { // Verzug: 50 G (VORSCHLAG), einmal pro Kredit
      l.fee = true; g.accounts[r.pid].G -= LATE_FEE; g.bank.G += LATE_FEE; g.log.push({ t: Date.now(), type: 'verzugsgebühr', from: r.pid, to: null, cur: 'G', amt: LATE_FEE, note: 'Kredit überfällig' });
    }
    g.log.push({ t: Date.now(), type: 'gehalt', from: null, to: r.pid, cur: 'G', amt: sal, note: pay.note, by: me.id });
  },
  transfer(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const to = g.players.find(p => p.id === b.to), amt = Number(b.amount);
    if (!to || to.id === me.id) throw new Err('Ungültiger Empfänger');
    if (!['G', 'D', 'P'].includes(b.cur)) throw new Err('Nur G, D und P können überwiesen werden');
    if (!Number.isInteger(amt) || amt <= 0 || amt > 1e7) throw new Err('Ungültiger Betrag');
    if (g.accounts[me.id][b.cur] < amt) throw new Err(`Nicht genug ${b.cur}`);
    const priv0 = !!b.private && b.cur === 'D'; if (priv0 && (g.market || {}).closed) throw new Err('Der Schwarzmarkt ist gerade geschlossen');
    g.accounts[me.id][b.cur] -= amt; g.accounts[to.id][b.cur] += amt;
    const priv = priv0;
    g.log.push({ t: Date.now(), type: priv ? 'schwarzmarkt' : 'überweisung', from: me.id, to: to.id, cur: b.cur, amt, note: priv ? '' : clean(b.note), privNote: priv ? clean(b.note) : undefined });
  },
  exchange(g, me, b) { // Währungsumtausch 1:1 ohne Gebühr in alle Richtungen (G, D, P)
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const from = b.from, to = b.to, amt = Number(b.amount), acc = g.accounts[me.id];
    if (!['G', 'D', 'P'].includes(from) || !['G', 'D', 'P'].includes(to) || from === to) throw new Err('Bitte zwei verschiedene Währungen wählen');
    if (!Number.isInteger(amt) || amt < 1 || amt > 1e7) throw new Err('Ungültiger Betrag');
    const n = (g.los || {})[me.id] || 0; if ((from === 'P' || to === 'P') && n < 3) throw new Err(`Umtauschsperre: Pokerchips erst nach 3 LOS-Gehältern (du hast ${n})`);
    if (acc[from] < amt) throw new Err(`Nicht genug ${from}`); if (acc[to] < 0) throw new Err('Auf einem negativen Konto ist kein Umtausch möglich');
    if (from === 'D' || to === 'D') { const e = dEx(g, me.id); if (e.used + amt > D_LIMIT) throw new Err(`D-Limit pro Runde: noch ${D_LIMIT - e.used} D möglich`); e.used += amt; }
    let cf = 0, bf = 0; if (from === 'P' && to !== 'P') { cf = Math.round(amt * FEE_CASINO); bf = Math.round(amt * feeBankOf(g, me.id)); }
    acc[from] -= amt; acc[to] += amt - cf - bf; g.log.push({ t: Date.now(), type: 'umtausch', from: me.id, to: me.id, cur: to, amt: amt - cf - bf, note: `${from} → ${to}${cf + bf ? ` (nach ${cf + bf} Gebühr: ${cf} Casino, ${bf} Bank)` : ''}` });
    if (cf) { const c = casinoOf(g); c.P += cf; c.log.push({ t: Date.now(), type: 'umtauschgebuehr', amt: cf, note: `2 % Umtauschgebühr von ${pname(g, me.id)} (${amt} P → ${to})` }); c.log = c.log.slice(-200); }
    if (bf) { g.bank.G += bf; g.log.push({ t: Date.now(), type: 'umtauschgebuehr', from: me.id, to: null, cur: to, amt: bf, note: `${Math.round(feeBankOf(g, me.id) * 100)} % Bank auf ${amt} P → ${to}` }); }
  },
  // ---- Casino-Konto (nur der Casino-Besitzer sieht und steuert es) ----
  casinoDeposit(g, me, b) {
    if (me.role !== 'casino') return casinoPlayerDeposit(g, me, b); const amt = Number(b.amount); if (!Number.isInteger(amt) || amt < 1 || amt > 1e7) throw new Err('Ungültiger Betrag');
    if (g.accounts[me.id].P < amt) throw new Err('Nicht genug P auf deinem Konto'); const c = casinoOf(g);
    g.accounts[me.id].P -= amt; c.P += amt; c.log.push({ t: Date.now(), type: 'einzahlung', amt, note: 'Einzahlung vom eigenen Konto' }); c.log = c.log.slice(-200);
  },
  casinoPayout(g, me, b) { // Auszahlung in P an einen Spieler; über 1.000 P und immer an den Besitzer selbst: Freigabe des Polizeichefs
    if (me.role !== 'casino') throw new Err('Nur der Casino-Besitzer', 403); const amt = Number(b.amount), p = g.players.find(x => x.id === b.playerId), note = clean(b.note), c = casinoOf(g);
    if (!p || !g.accounts[p.id]) throw new Err('Spieler nicht gefunden'); if (!Number.isInteger(amt) || amt < 1 || amt > 1e7) throw new Err('Ungültiger Betrag'); if (c.P < amt) throw new Err('Nicht genug P auf dem Casino-Konto');
    if (amt > CASINO_LIMIT || p.id === me.id) {
      if (!casinoApprover(g)) throw new Err('Kein Polizeichef/Spielleiter für die Freigabe vorhanden');
      (c.req ||= []).push({ id: rid(3), to: p.id, amount: amt, note, t: Date.now() }); c.log.push({ t: Date.now(), type: 'anfrage', amt, note: `Auszahlung an ${p.name} beantragt${note ? ' · ' + note : ''}` }); return;
    }
    casinoPay(g, c, p, amt, note, null);
  },
  slotSpin(g, me) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const owner = g.players.find(p => p.role === 'casino'); if (!owner) throw new Err('Es gibt keinen Casino-Besitzer');
    if (me.id === owner.id) throw new Err('Der Casino-Besitzer darf nicht am eigenen Automaten spielen', 403);
    const last = ((g.spins || {})[me.id] || {}).t || 0; if (Date.now() - last < 2500) throw new Err('Die Walzen drehen noch – kurz warten', 429); // gegen Mehrfach-Drehen durch schnelles Tippen
    const acc = g.accounts[me.id]; if (acc.P < SLOT_STAKE) throw new Err(`Du brauchst mindestens ${SLOT_STAKE} P`); const c = casinoOf(g), r = slotRoll();
    acc.P -= SLOT_STAKE; c.P += SLOT_STAKE; if (r.win) { acc.P += r.win; c.P -= r.win; } // Gewinne werden immer ausgezahlt, das Casino-Konto darf ins Minus
    g.log.push({ t: Date.now(), type: 'automat_einsatz', from: me.id, to: null, cur: 'P', amt: SLOT_STAKE, note: 'Fortuna Fruits' });
    if (r.win) g.log.push({ t: Date.now(), type: 'automat_gewinn', from: null, to: me.id, cur: 'P', amt: r.win, note: `Fortuna Fruits · ${r.n}× ${r.fruit}` });
    c.log.push({ t: Date.now(), type: 'spiel', amt: SLOT_STAKE, win: r.win, note: `${me.name}: ${r.reels.join(' ')}${r.win ? ` · ${r.n}× → ${r.win} P Gewinn` : ''}` }); c.log = c.log.slice(-200);
    (g.spins ||= {})[me.id] = { id: rid(3), reels: r.reels, n: r.n, win: r.win, special: r.special, fruit: r.fruit, stake: SLOT_STAKE, t: Date.now() };
    if (r.n === 5) news(g, `🎰 JACKPOT! ${me.name} gewinnt ${r.win} P am Automaten „Fortuna Fruits“ (5× ${r.fruit})!`, true);
  },
  raceOpen(g, me) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); if (me.role !== 'casino') throw new Err('Nur der Casino-Besitzer öffnet Pferderennen', 403); raceSettle(g);
    if (g.race && g.race.status !== 'done') throw new Err('Es läuft schon ein Rennen'); if (casinoOf(g).P < 0) throw new Err('Das Casino-Konto ist im Minus – erst wieder P einzahlen, dann kann ein neues Rennen starten'); g.race = raceNew(); news(g, '🏇 Das Casino öffnet ein Pferderennen – jetzt im Casino-Reiter wetten!');
  },
  raceBet(g, me, b) {
    const r = g.race; if (!r || r.status !== 'open') throw new Err('Gerade ist kein Rennen offen für Wetten'); if (me.role === 'casino') throw new Err('Der Casino-Besitzer darf nicht mitwetten', 403);
    if (r.bets[me.id]) throw new Err('Du hast schon gewettet'); const h = Number(b.horse), amt = Number(b.amount); if (!Number.isInteger(h) || h < 0 || h > 5) throw new Err('Bitte ein Pferd wählen');
    if (!Number.isInteger(amt) || amt < RACE_MIN || amt > RACE_MAX) throw new Err(`Einsatz: ${RACE_MIN} bis ${fmtN(RACE_MAX)} P`); const acc = g.accounts[me.id]; if (acc.P < amt) throw new Err('Nicht genug P');
    const c = casinoOf(g); acc.P -= amt; c.P += amt; r.bets[me.id] = { h, amt, t: Date.now() };
    g.log.push({ t: Date.now(), type: 'pferdewette', from: me.id, to: null, cur: 'P', amt, note: `${r.horses[h].n} · Quote ${r.horses[h].odds}` }); c.log.push({ t: Date.now(), type: 'einzahlung', amt, note: `Pferdewette von ${me.name} (${r.horses[h].n})` }); c.log = c.log.slice(-200);
  },
  raceStart(g, me) {
    const r = g.race; if (me.role !== 'casino') throw new Err('Nur der Casino-Besitzer startet das Rennen', 403); if (!r || r.status !== 'open') throw new Err('Kein offenes Rennen');
    if (!Object.keys(r.bets).length) throw new Err('Noch hat niemand gewettet'); raceScript(r); r.status = 'running'; r.startAt = Date.now() + RACE_LEAD;
    const code = g.code; setTimeout(() => { const gg = games[code]; if (gg && raceSettle(gg)) broadcast(gg); }, RACE_LEAD + RACE_MS + 200);
  },
  casinoDecision(g, me, b) {
    const c = casinoOf(g), r = (c.req || []).find(x => x.id === b.requestId); if (!r) throw new Err('Anfrage nicht gefunden');
    if (casinoApprover(g) !== me.id) throw new Err('Du darfst das nicht freigeben', 403); c.req = c.req.filter(x => x !== r);
    const p = g.players.find(x => x.id === r.to);
    if (!b.approve) { c.log.push({ t: Date.now(), type: 'abgelehnt', amt: r.amount, note: `Auszahlung an ${p?.name} abgelehnt` }); return; }
    if (c.P < r.amount) throw new Err('Nicht genug P auf dem Casino-Konto'); casinoPay(g, c, p, r.amount, r.note, me.id);
  },
  // ---- Kredite ----
  loanRequest(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const amt = Number(b.amount), extra = LOAN_EXTRA[rankOf(g, me.id)] || []; if (!TIERS[amt] && !extra.includes(amt)) throw new Err(LOAN_EXTRA[3].includes(amt) ? 'Diese Kreditstufe gibt es erst mit einer höheren Karte' : 'Ungültige Kreditstufe');
    const mine = (g.loans ||= []).filter(l => l.pid === me.id && ['requested', 'active'].includes(l.status));
    const lim = hasLaw(g, 'kredit') ? 1 : 2; if (mine.length >= lim) throw new Err(`Maximal ${lim} Kredit${lim > 1 ? 'e' : ''} gleichzeitig`);
    if (mine.some(l => l.status === 'active' && (g.los || {})[me.id] > l.dueLos)) throw new Err('Du hast überfällige Schulden – erst zurückzahlen');
    if (!approverId(g, me.id)) throw new Err('Kein Bankdirektor vorhanden');
    g.loans.push({ id: rid(3), pid: me.id, principal: amt, repay: TIERS[amt] || Math.round(amt * 1.1), status: 'requested', t: Date.now() });
  },
  loanDecision(g, me, b) {
    const l = (g.loans || []).find(x => x.id === b.loanId && x.status === 'requested'); if (!l) throw new Err('Antrag nicht gefunden');
    if (approverId(g, l.pid) !== me.id) throw new Err('Du darfst diesen Kredit nicht entscheiden', 403);
    if (!b.approve) { l.status = 'rejected'; return; }
    if (g.bank.G < l.principal) throw new Err('Bankreserve reicht nicht');
    l.status = 'active'; l.dueLos = ((g.los || {})[l.pid] || 0) + 2;
    l.repay = Math.round(l.principal * (1 + loanRate(g, l.pid))); g.bank.G -= l.principal; g.accounts[l.pid].G += l.principal;
    g.log.push({ t: Date.now(), type: 'kredit_auszahlung', from: null, to: l.pid, cur: 'G', amt: l.principal, by: me.id });
  },
  loanRepay(g, me, b) {
    const l = (g.loans || []).find(x => x.id === b.loanId && x.pid === me.id && x.status === 'active'); if (!l) throw new Err('Kredit nicht gefunden');
    if (g.accounts[me.id].G < l.repay) throw new Err('Nicht genug G für die Rückzahlung');
    g.accounts[me.id].G -= l.repay; if (l.secret) (g.mkt ||= { G: 0 }).G += l.repay; else g.bank.G += l.repay; l.status = 'repaid';
    g.log.push({ t: Date.now(), type: 'kredit_rückzahlung', from: me.id, to: null, cur: 'G', amt: l.repay });
  },
  // ---- Aktienmarkt ----
  stockBuy(g, me, b) { trade(g, me, b, true); },
  stockSell(g, me, b) { trade(g, me, b, false); },
  stockDraw(g, me) { // Spielleiter zieht die nächste Aktien-Ereigniskarte (Mischen ohne Zurücklegen)
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const st = stocksOf(g); prepDeck(st);
    const c = CARDS[st.deck.pop()]; marketTick(st, c); let extra = '';
    if (c.div) { // Dividenden kommen aus dem imaginären Markt, nicht aus der Bankreserve
      let paid = 0; for (const [pid, h] of Object.entries(g.hold || {})) { const n = h[c.co] || 0; if (n && g.accounts[pid]) { const per = Math.max(1, Math.round(st.prices[c.co] * c.div / 100)), a = n * per; g.accounts[pid].G += a; (g.mkt ||= { G: 0 }).G -= a; paid += a; g.log.push({ t: Date.now(), type: 'dividende', from: null, to: pid, cur: 'G', amt: a, note: `${n} × ${per} G` }); } }
      extra = ` = ${Math.max(1, Math.round(st.prices[c.co] * c.div / 100))} G pro Aktie (insgesamt ${paid} G ausgezahlt)`;
    }
    const mv = COMPANIES.map(x => ({ n: x[1], p: st.prev[x[0]] ? (st.prices[x[0]] / st.prev[x[0]] - 1) * 100 : 0 })).sort((x, y) => Math.abs(y.p) - Math.abs(x.p)).slice(0, 3);
    const moved = mv.map(m => `${m.n} ${m.p >= 0 ? '+' : '−'}${Math.abs(m.p).toFixed(1).replace('.', ',')} %`).join(', '), desc = `${describe(c)}${extra}. Größte Bewegungen: ${moved}`;
    st.last = { title: c.t, desc, t: Date.now() }; st.hist.push({ p: { ...st.prices }, e: `${c.t} – ${describe(c)}` }); st.hist = st.hist.slice(-300); st.seq = (st.seq || 0) + 1;
  },
  // ---- Kredit-Zahlungsaufschub ----
  loanDeferral(g, me, b) {
    const l = (g.loans || []).find(x => x.id === b.loanId && x.status === 'active'); if (!l) throw new Err('Kredit nicht gefunden');
    if (approverId(g, l.pid) !== me.id) throw new Err('Nur der Bankdirektor darf Aufschub gewähren', 403);
    // erster Aufschub kostenlos, jeder weitere kostet 10 % der Kreditsumme zusätzlich an Zinsen
    const n = l.defers || (l.deferred ? 1 : 0), extra = n >= 1 ? Math.round(l.principal * DEFER_FEE) : 0;
    l.deferred = true; l.defers = n + 1; l.repay += extra; l.dueLos = Math.max(l.dueLos, (g.los || {})[l.pid] || 0) + 1;
    g.log.push({ t: Date.now(), type: 'zahlungsaufschub', from: null, to: l.pid, cur: 'G', amt: extra, note: `+1 LOS Frist (${l.defers}. Aufschub)${extra ? ` · +${extra} G Zinsen, neu ${l.repay} G` : ''}`, by: me.id });
  },
  // ---- Frei-Parken-Kasse ----
  parkingDeposit(g, me, b) { // jeder Spieler darf einzahlen; der Bankdirektor zusätzlich aus der Bankreserve
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const amt = Number(b.amount); if (!Number.isInteger(amt) || amt <= 0 || amt > 1e7) throw new Err('Ungültiger Betrag');
    if (b.from === 'bank') {
      if (me.role !== 'bankdirektor') throw new Err('Nur der Bankdirektor', 403); if (g.bank.G < amt) throw new Err('Bankreserve reicht nicht');
      g.bank.G -= amt; parkOf(g).G += amt; g.log.push({ t: Date.now(), type: 'freiparken_einzahlung', from: null, to: null, cur: 'G', amt, note: 'Bankreserve → Frei Parken', by: me.id }); return;
    }
    if (g.accounts[me.id].G < amt) throw new Err('Nicht genug G');
    g.accounts[me.id].G -= amt; parkOf(g).G += amt; g.log.push({ t: Date.now(), type: 'freiparken_einzahlung', from: me.id, to: null, cur: 'G', amt, note: clean(b.note) });
  },
  parkingPayout(g, me, b) { // nur der Bankdirektor; an sich selbst nur mit Freigabe des Polizeichefs
    if (me.role !== 'bankdirektor') throw new Err('Nur der Bankdirektor darf aus Frei Parken auszahlen', 403);
    const p = g.players.find(x => x.id === b.playerId), amt = Number(b.amount), note = clean(b.note);
    if (!p) throw new Err('Spieler nicht gefunden'); if (!Number.isInteger(amt) || amt <= 0) throw new Err('Ungültiger Betrag'); if (!note) throw new Err('Begründung ist Pflicht');
    if (parkOf(g).G < amt) throw new Err('Nicht genug in der Frei-Parken-Kasse');
    if (p.id === me.id) { if (!approverId(g, me.id)) throw new Err('Kein Polizeichef/Spielleiter für die Freigabe vorhanden'); (g.payouts ||= []).push({ id: rid(3), pid: me.id, source: 'parking', amount: amt, note, t: Date.now() }); return; }
    const ps = paidSoFar(g, p.id), ap = bigPayAppr(g, p.id); if (ap && ps.sum + amt >= BIG_PAY) { (g.payouts ||= []).push({ id: rid(3), pid: p.id, by: me.id, appr: ap, source: 'parking', cur: 'G', amount: amt, note, t: Date.now() }); return; }
    ps.sum += amt; parkOf(g).G -= amt; g.accounts[p.id].G += amt; g.log.push({ t: Date.now(), type: 'freiparken_auszahlung', from: null, to: p.id, cur: 'G', amt, note, by: me.id });
  },
  payoutDecision(g, me, b) {
    const r = (g.payouts || []).find(x => x.id === b.requestId); if (!r) throw new Err('Freigabe-Anfrage nicht gefunden');
    if (apprOf(g, r) !== me.id) throw new Err('Du darfst das nicht freigeben', 403);
    g.payouts = g.payouts.filter(x => x !== r);
    if (!b.approve) { g.log.push({ t: Date.now(), type: 'freigabe_abgelehnt', from: null, to: r.pid, cur: 'G', amt: r.amount, note: r.note, by: me.id }); return; }
    const park = r.source === 'parking', pool = park ? parkOf(g) : g.bank;
    const cur = r.cur || 'G'; if (cur === 'G' && pool.G < r.amount) throw new Err(park ? 'Nicht genug in der Frei-Parken-Kasse' : 'Bankreserve reicht nicht');
    if (cur === 'G') pool.G -= r.amount; g.accounts[r.pid][cur] += r.amount; if (r.by) paidSoFar(g, r.pid).sum += r.amount;
    g.log.push({ t: Date.now(), type: park ? 'freiparken_auszahlung' : 'bank_auszahlung', from: null, to: r.pid, cur, amt: r.amount, note: r.note + ' · freigegeben', by: me.id });
  },
  // ---- Rollenfähigkeiten (einmal pro eigener Runde / pro Spiel) ----
  investorPeek(g, me) {
    if (me.role !== 'investor') throw new Err('Nur der Investor', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); useAbility(g, me, 'peek');
    const c = prepDeck(stocksOf(g)); if (!readable(c) || Math.random() < 0.3) return addSecret(g, me.id, 'Nächste Aktien-Ereigniskarte: Die Lage ist unklar – kein belastbarer Hinweis (Startups lassen sich ohnehin nicht einsehen).');
    addSecret(g, me.id, `Nächste Aktien-Ereigniskarte: ${c.t} – ${describe(c)}`);
  },
  investorFree(g, me) {
    if (me.role !== 'investor') throw new Err('Nur der Investor', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); useAbility(g, me, 'free'); (g.freeSell ||= {})[me.id] = true;
  },
  investorInfo(g, me, b) {
    if (me.role !== 'investor') throw new Err('Nur der Investor', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    if (b.co === 'market') { useAbility(g, me, 'info', true); const st0 = stocksOf(g); prepDeck(st0); const rest = st0.deck.map(i => CARDS[i]).filter(readable);
      addSecret(g, me.id, `Marktstimmung: noch ${rest.length} Karten im Stapel – ${rest.filter(c => c.pct > 0 || c.div).length} positive, ${rest.filter(c => c.pct < 0).length} negative. Gesamtmarkt: ${rest.filter(c => c.all).map(describe).join('; ') || 'keine Karte'}`); return; }
    if (!COMPANIES.some(c => c[0] === b.co)) throw new Err('Unbekanntes Unternehmen'); if (isStartup(b.co)) throw new Err('Startups lassen sich nicht analysieren – zu unberechenbar'); useAbility(g, me, 'info', true);
    const st = stocksOf(g); prepDeck(st); const rest = st.deck.map(i => CARDS[i]).filter(c => c.all || c.co === b.co);
    addSecret(g, me.id, `Firmeninfo ${coName(b.co)}: Kurs ${st.prices[b.co]} G. Noch im Kartenstapel (${st.deck.length} Karten): ${rest.length ? rest.map(c => `${c.t} (${describe(c)})`).join('; ') : 'nichts'}`);
  },
  journalistHint(g, me) {
    if (me.role !== 'journalist') throw new Err('Nur der Journalist', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); useAbility(g, me, 'hint');
    const c = prepDeck(stocksOf(g)); if (!readable(c)) return addSecret(g, me.id, 'Hinweis: Zur nächsten Aktien-Ereigniskarte ist nichts Verlässliches zu erfahren.'); addSecret(g, me.id, `Hinweis: Die nächste Aktien-Ereigniskarte betrifft ${c.all ? 'den Gesamtmarkt' : coName(c.co)} (${c.div ? 'Dividende' : 'Kursänderung'}).`);
  },
  journalistResearch(g, me, b) { // Recherche: drei zufällige, überprüfbare Fakten über einen Spieler (nichts Privates wie Kontostand oder Schwarzmarkt)
    if (me.role !== 'journalist') throw new Err('Nur der Journalist', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const t = g.players.find(p => p.id === b.targetId); if (!t || t.id === me.id) throw new Err('Ungültiges Ziel');
    useAbility(g, me, 'research'); const F = [], cs = (g.cases || []).filter(c => c.plaintiff === t.id || c.defendant === t.id), ks = (g.contracts || []).filter(c => c.parties.includes(t.id) && c.status !== 'abgelehnt');
    if (cs.length) F.push(`Gerichtsakten: ${cs.filter(c => c.plaintiff === t.id).length}× Kläger, ${cs.filter(c => c.defendant === t.id).length}× Beklagter, ${cs.filter(c => c.defendant === t.id && c.verdict && c.verdict.type !== 'Freispruch').length}× verurteilt`);
    if (ks.length) F.push(`Verträge: ${ks.length} (Partner: ${[...new Set(ks.flatMap(k => k.parties).filter(p => p !== t.id).map(p => pname(g, p)))].join(', ') || '–'})`);
    const hs = Object.entries((g.hold || {})[t.id] || {}).filter(([, n]) => n > 0).sort((a, b2) => b2[1] - a[1]); if (hs.length) F.push(`Größte Aktienposition: ${hs[0][1]}× ${coName(hs[0][0])}`); else F.push('Hält derzeit keine Aktien');
    const pf = (g.fines || []).filter(f => f.target === t.id).length; F.push(pf ? `Polizeistrafen: ${pf}` : 'Keine Polizeistrafen');
    addSecret(g, me.id, `Recherche ${t.name}: ${shuffle(F).slice(0, 3).join(' · ')}`);
  },
  journalistPublish(g, me, b) {
    if (me.role !== 'journalist') throw new Err('Nur der Journalist', 403);
    const sec = ((g.secrets || {})[me.id] || []).find(x => x.id === b.secretId); if (!sec) throw new Err('Information nicht gefunden');
    useAbility(g, me, 'publish'); news(g, `📰 Exklusiv vom Journalisten: ${sec.text}`);
  },
  // ---- Bürgermeister: Gesetze & Abstimmung ----
  lawPropose(g, me, b) {
    if (me.role !== 'buergermeister') throw new Err('Nur der Bürgermeister', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    if (g.vote) throw new Err('Es läuft bereits eine Abstimmung'); const fund = b.lawId === 'fund';
    if (!fund && !LAWS.some(l => l.id === b.lawId)) throw new Err('Unbekanntes Gesetz'); if (!fund && hasLaw(g, b.lawId)) throw new Err('Dieses Gesetz gilt bereits');
    if (fund && g.bank.G < FUND_AMOUNT * g.players.length) throw new Err('Bankreserve reicht nicht');
    useAbility(g, me, fund ? 'fund' : 'law', fund); g.vote = { id: rid(3), lawId: b.lawId, by: me.id, votes: {} };
  },
  lawVote(g, me, b) {
    if (!g.vote) throw new Err('Keine Abstimmung offen'); if (me.id in g.vote.votes) throw new Err('Du hast schon abgestimmt');
    g.vote.votes[me.id] = !!b.yes; if (Object.keys(g.vote.votes).length >= g.players.length) resolveVote(g);
  },
  lawClose(g, me) { // vorzeitig beenden nur, wenn mehr als die Hälfte aller Spieler abgestimmt hat – sonst könnte der Bürgermeister sein Gesetz allein durchdrücken
    if (!g.vote) throw new Err('Keine Abstimmung offen'); if (me.role !== 'buergermeister' && me.id !== g.hostId) throw new Err('Nur Bürgermeister oder Spielleiter', 403);
    const cast = Object.keys(g.vote.votes).length, need = Math.floor(g.players.length / 2) + 1;
    if (cast < need) throw new Err(`Zu wenige Stimmen: ${cast} von ${g.players.length}. Mehr als die Hälfte (mindestens ${need}) muss abgestimmt haben, bevor die Abstimmung beendet werden kann.`); resolveVote(g);
  },
  lawCancel(g, me) { // Notausgang für den Spielleiter, falls jemand nicht abstimmt: Abstimmung ohne Ergebnis abbrechen
    if (!g.vote) throw new Err('Keine Abstimmung offen'); if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    news(g, `🏛️ Abstimmung zu „${g.vote.lawId === 'fund' ? 'Förderprogramm' : LAWS.find(x => x.id === g.vote.lawId).name}“ vom Spielleiter abgebrochen – es ändert sich nichts.`); g.vote = null;
  },
  // ---- Verträge ----
  contractCreate(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const type = CONTRACT_TYPES.includes(b.ctype) ? b.ctype : null; if (!type) throw new Err('Bitte einen Vertragstyp wählen');
    const title = clean(b.title), text = txt(b.text); if (!title || !text) throw new Err('Titel und Vertragsinhalt sind Pflicht');
    const others = [...new Set((Array.isArray(b.parties) ? b.parties : []).filter(id => id !== me.id && g.players.some(p => p.id === id)))]; if (!others.length || others.length > 4) throw new Err('Wähle 1 bis 4 weitere Vertragspartner');
    const amount = Number(b.amount) || 0; if (!Number.isInteger(amount) || amount < 0 || amount > 1e7) throw new Err('Ungültiger Betrag');
    const parties = [me.id, ...others]; let payer = null, payee = null, broker = null;
    if (amount > 0) { payer = b.payer; payee = b.payee; if (!parties.includes(payer) || !parties.includes(payee) || payer === payee) throw new Err('Zahler und Empfänger müssen verschiedene Vertragspartner sein'); }
    if (b.broker) { const m = g.players.find(p => p.id === b.broker && p.role === 'makler'); if (!m || parties.includes(m.id)) throw new Err('Provision nur für einen Makler, der nicht selbst Vertragspartner ist'); if (!amount) throw new Err('Provision braucht einen Betrag'); broker = m.id; }
    if (hasLaw(g, 'makler') && type === 'Kaufvertrag' && !broker) throw new Err('Maklerpflicht: Kaufverträge müssen über den Makler laufen (5 % Provision)');
    (g.contracts ||= []).push({ id: rid(3), type, title, text, parties, accepted: { [me.id]: true }, amount, payer, payee, broker, status: 'offen', ended: {}, t: Date.now() });
  },
  contractAccept(g, me, b) { // gilt erst nach Zustimmung ALLER Beteiligten
    const c = (g.contracts || []).find(x => x.id === b.contractId && x.status === 'offen' && x.parties.includes(me.id)); if (!c) throw new Err('Vertrag nicht gefunden'); if (c.accepted[me.id]) throw new Err('Du hast schon zugestimmt');
    if (c.parties.every(p => p === me.id || c.accepted[p])) {
      if (c.amount > 0 && g.accounts[c.payer].G < c.amount) throw new Err(`${pname(g, c.payer)} hat nicht genug G für die vereinbarte Zahlung`);
      if (c.amount > 0) { g.accounts[c.payer].G -= c.amount; g.accounts[c.payee].G += c.amount; g.log.push({ t: Date.now(), type: 'vertrag_zahlung', from: c.payer, to: c.payee, cur: 'G', amt: c.amount, note: c.title });
        if (c.broker) { const fee = Math.round(c.amount * BROKER_RATE); g.accounts[c.payee].G -= fee; g.accounts[c.broker].G += fee; g.log.push({ t: Date.now(), type: 'maklerprovision', from: c.payee, to: c.broker, cur: 'G', amt: fee, note: `5 % · ${c.title}` }); } }
      c.status = 'gültig';
    }
    c.accepted[me.id] = true;
  },
  contractDecline(g, me, b) { const c = (g.contracts || []).find(x => x.id === b.contractId && x.status === 'offen' && x.parties.includes(me.id)); if (!c) throw new Err('Vertrag nicht gefunden'); c.status = 'abgelehnt'; },
  contractEnd(g, me, b) { // einvernehmliche Kündigung: alle müssen zustimmen
    const c = (g.contracts || []).find(x => x.id === b.contractId && x.status === 'gültig' && x.parties.includes(me.id)); if (!c) throw new Err('Vertrag nicht gefunden'); c.ended[me.id] = true; if (c.parties.every(p => c.ended[p])) c.status = 'beendet';
  },
  // ---- Gericht ----
  courtFile(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const def = g.players.find(p => p.id === b.defendantId); if (!def || def.id === me.id) throw new Err('Ungültiger Beklagter');
    if (!own(CASE_CATS, b.category)) throw new Err('Bitte eine Kategorie wählen'); const desc = txt(b.desc); if (!desc) throw new Err('Bitte den Vorwurf beschreiben'); const amount = Number(b.amount) || 0; if (!Number.isInteger(amount) || amount < 0 || amount > 1e7) throw new Err('Ungültiger Betrag');
    if (b.contractId && !(g.contracts || []).some(c => c.id === b.contractId && c.parties.includes(me.id) && c.parties.includes(def.id))) throw new Err('Der Vertrag muss euch beide betreffen');
    if ((g.cases || []).filter(c => c.plaintiff === me.id && ['eingereicht', 'verhandlung', 'jury', 'entscheidung'].includes(c.status)).length >= 3) throw new Err('Maximal 3 offene Fälle');
    (g.cases ||= []).push({ id: rid(3), no: (g.caseNo = (g.caseNo || 0) + 1), plaintiff: me.id, defendant: def.id, category: b.category, desc, amount, contractId: b.contractId || null, status: 'eingereicht', lawyers: [], evidence: [], jurors: [], votes: {}, t: Date.now() });
  },
  courtAdmit(g, me, b) { // Beschwerde bei der Spielleitung: nur sie lässt ein Verfahren zu
    const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'eingereicht'); if (!c) throw new Err('Fall nicht gefunden'); if (me.id !== deciderOf(g, c)) throw new Err(me.id === g.hostId ? 'Du bist selbst an diesem Fall beteiligt – hier entscheidet ein Unbeteiligter (Polizeichef)' : 'Nur die Spielleitung', 403);
    if (!b.approve) { c.status = 'abgewiesen'; c.note = txt(b.note, 100) || 'Kein Gerichtsfall (z. B. schlechter Handel oder Meinungsverschiedenheit)'; return; }
    c.status = 'verhandlung'; const k = (g.contracts || []).find(x => x.id === c.contractId);
    if (k) c.evidence.push({ id: rid(3), by: null, kind: 'vertrag', text: `Vertrag „${k.title}“ (${k.type}): ${k.text}${k.amount ? ` · ${k.amount} G von ${pname(g, k.payer)} an ${pname(g, k.payee)}` : ''} · Partner: ${k.parties.map(p => pname(g, p)).join(', ')}`, t: Date.now() });
  },
  courtEvidence(g, me, b) {
    const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'verhandlung'); if (!c) throw new Err('Kein laufendes Verfahren'); let text = txt(b.text), kind = b.kind, who;
    if (me.role === 'polizeichef' && me.id !== c.plaintiff && me.id !== c.defendant) { kind = 'ermittlung'; who = 'Polizeichef'; const sec = ((g.secrets || {})[me.id] || []).find(x => x.id === b.secretId); if (sec) text = sec.text; }
    else { const ly = c.lawyers.find(l => l.pid === me.id && l.accepted), side = me.id === c.plaintiff ? 'plaintiff' : me.id === c.defendant ? 'defendant' : ly?.side; if (!side) throw new Err('Du bist an diesem Fall nicht beteiligt', 403);
      if (!['beweis', 'aussage', 'antrag'].includes(kind)) throw new Err('Ungültige Art'); who = `${ly ? 'Anwalt ' : ''}${side === 'plaintiff' ? 'Kläger' : 'Beklagter'}`; }
    if (!text) throw new Err('Bitte Text eingeben'); c.evidence.push({ id: rid(3), by: me.id, who, kind, text, t: Date.now() });
  },
  lawyerHire(g, me, b) {
    const c = (g.cases || []).find(x => x.id === b.caseId && ['eingereicht', 'verhandlung'].includes(x.status)); if (!c || (me.id !== c.plaintiff && me.id !== c.defendant)) throw new Err('Fall nicht gefunden');
    const ly = g.players.find(p => p.id === b.lawyerId && p.role === 'anwalt'); if (!ly || ly.id === c.plaintiff || ly.id === c.defendant) throw new Err('Bitte den Rechtsanwalt wählen (kein Beteiligter)');
    const fee = Number(b.fee); if (!Number.isInteger(fee) || fee < 0 || fee > 1e6) throw new Err('Ungültige Gebühr'); const side = me.id === c.plaintiff ? 'plaintiff' : 'defendant';
    if (c.lawyers.some(l => l.pid === ly.id && l.side !== side)) throw new Err('Der Anwalt vertritt schon die Gegenseite'); if (c.lawyers.some(l => l.side === side)) throw new Err('Deine Seite hat schon einen Anwalt');
    c.lawyers.push({ pid: ly.id, side, fee, client: me.id, accepted: false });
  },
  lawyerAnswer(g, me, b) {
    const c = (g.cases || []).find(x => x.id === b.caseId), l = c && c.lawyers.find(x => x.pid === me.id && !x.accepted); if (!l) throw new Err('Keine offene Mandatsanfrage');
    if (!b.accept) { c.lawyers = c.lawyers.filter(x => x !== l); return; }
    if (g.accounts[l.client].G < l.fee) throw new Err('Der Mandant hat nicht genug G für die Gebühr');
    g.accounts[l.client].G -= l.fee; g.accounts[me.id].G += l.fee; l.accepted = true; g.log.push({ t: Date.now(), type: 'anwaltsgebühr', from: l.client, to: me.id, cur: 'G', amt: l.fee, note: `Fall ${c.no}` });
  },
  courtClose(g, me, b) { // Anhörung beenden → Jury aus zwei unbeteiligten Spielern (VORSCHLAG); zu wenige → Spielleitung entscheidet
    const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'verhandlung'); if (!c) throw new Err('Kein laufendes Verfahren'); if (me.id !== deciderOf(g, c)) throw new Err(me.id === g.hostId ? 'Du bist selbst an diesem Fall beteiligt – die Anhörung beendet ein Unbeteiligter (Polizeichef)' : 'Nur die Spielleitung', 403);
    const dec = deciderOf(g, c), el = shuffle(g.players.filter(p => ![c.plaintiff, c.defendant, g.hostId, dec].includes(p.id) && p.role !== 'polizeichef' && !c.lawyers.some(l => l.pid === p.id)).map(p => p.id));
    if (el.length >= 2) { c.jurors = el.slice(0, 2); c.pool = el.slice(2); c.status = 'jury'; c.votes = {}; c.voters = [...c.jurors.map(p => ({ pid: p, w: 1, kind: 'Geschworener' })), ...([c.plaintiff, c.defendant].includes(g.hostId) ? [] : [{ pid: g.hostId, w: HOST_W, kind: 'Spielleitung' }]), ...c.lawyers.filter(l => l.accepted).map(l => ({ pid: l.pid, w: LAWYER_W, kind: 'Anwalt', side: l.side }))]; } else c.status = 'entscheidung';
  },
  courtVote(g, me, b) { // gewichtete Abstimmung: Geschworene 1, Spielleitung und Anwälte je 1,5 (ein Anwalt „erkauft“ sich also Gewicht)
    const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'jury' && voterList(x).some(v => v.pid === me.id)); if (!c) throw new Err('Du stimmst in diesem Fall nicht mit ab', 403);
    if (c.votes[me.id]) throw new Err('Du hast schon abgestimmt'); if (!validVerdict(c, b.verdict)) throw new Err('Ungültiges Urteil'); c.votes[me.id] = b.verdict; if ((g.joker || {})[me.id]) { delete g.joker[me.id]; (c.jokers ||= {})[me.id] = true; news(g, `🃏 Ein Gerichts-Joker wurde eingesetzt – eine Stimme zählt doppelt.`); }
    const vs = voterList(c); if (!vs.every(v => c.votes[v.pid])) return; const tally = {}; vs.forEach(v => tally[c.votes[v.pid]] = (tally[c.votes[v.pid]] || 0) + v.w * ((c.jokers || {})[v.pid] ? 2 : 1));
    const top = Object.entries(tally).sort((a, b2) => b2[1] - a[1]); if (top.length === 1 || top[0][1] > top[1][1]) return execVerdict(g, c, top[0][0]);
    if (c.pool.length) { const j = c.pool.shift(); c.jurors.push(j); vs.push({ pid: j, w: 1, kind: 'Geschworener' }); return; } c.status = 'entscheidung'; // Gleichstand ohne weitere Geschworene → Spielleitung entscheidet
  },
  courtDecide(g, me, b) {
    const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'entscheidung'); if (!c) throw new Err('Fall wartet nicht auf die Spielleitung'); if (me.id !== deciderOf(g, c)) throw new Err(me.id === g.hostId ? 'Du bist selbst an diesem Fall beteiligt – das Urteil fällt ein Unbeteiligter' : 'Nur die Spielleitung', 403);
    if (!validVerdict(c, b.verdict)) throw new Err('Ungültiges Urteil'); execVerdict(g, c, b.verdict);
  },
  policeInvestigate(g, me, b) { // eine Untersuchung pro Runde; Ergebnis nur für den Polizeichef, er legt es dem Gericht vor
    if (me.role !== 'polizeichef') throw new Err('Nur der Polizeichef', 403); const t = g.players.find(p => p.id === b.targetId); if (!t || t.id === me.id) throw new Err('Ungültiges Ziel');
    const reason = txt(b.reason, 100); if (!reason) throw new Err('Begründung ist Pflicht (keine willkürlichen Untersuchungen)'); useAbility(g, me, 'investigate');
    const rows = g.log.filter(l => l.from === t.id || l.to === t.id).slice(-12).map(l => `${l.type} ${l.amt} ${l.cur} (${pname(g, l.from)} → ${pname(g, l.to)})`);
    addSecret(g, me.id, `Ermittlung gegen ${t.name} (${reason}): ${rows.join(' | ') || 'keine Buchungen'}`, { target: t.id });
  },
  policeFine(g, me, b) { // Strafen bis 200 G darf der Polizeichef selbst verhängen – nur nach Katalog und mit Ermittlungsergebnis (keine Willkür)
    if (me.role !== 'polizeichef') throw new Err('Nur der Polizeichef', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const t = g.players.find(p => p.id === b.targetId); if (!t || t.id === me.id) throw new Err('Ungültiges Ziel'); if (!own(CASE_CATS, b.category)) throw new Err('Bitte eine Kategorie wählen');
    let amt = CASE_CATS[b.category]; if (amt > POLICE_MAX) throw new Err(`Strafen über ${POLICE_MAX} G muss das Gericht verhängen – bitte dort einreichen`);
    const sec = ((g.secrets || {})[me.id] || []).find(x => x.id === b.secretId && x.target === t.id); if (!sec) throw new Err('Eine Strafe braucht ein Ermittlungsergebnis zu genau diesem Spieler'); if (sec.fined) throw new Err('Zu diesem Ermittlungsergebnis gibt es schon eine Strafe');
    const reason = txt(b.reason, 120); if (!reason) throw new Err('Begründung ist Pflicht'); useAbility(g, me, 'fine'); sec.fined = true; if ((g.papers || {})[t.id]) { delete g.papers[t.id]; news(g, `🚔 Die Polizeistrafe gegen ${t.name} ist geplatzt – die Papiere waren scheinbar in Ordnung.`); return; } amt = blackShield(g, t.id, amt, 'Polizeistrafe');
    g.accounts[t.id].G -= amt; parkOf(g).G += amt; (g.fines ||= []).push({ id: rid(3), by: me.id, target: t.id, cat: b.category, amt, reason, t: Date.now(), secret: sec.text, objected: false });
    g.log.push({ t: Date.now(), type: 'polizeistrafe', from: t.id, to: null, cur: 'G', amt, note: `${b.category} · ${reason}` });
    news(g, `🚔 Polizeistrafe: ${t.name} zahlt ${amt} G (${b.category}) – ${reason}`);
  },
  fineObject(g, me, b) { // Einspruch → Gericht prüft; bei Freispruch wird die Strafe zurückgebucht
    const f = (g.fines || []).find(x => x.id === b.fineId && x.target === me.id); if (!f) throw new Err('Strafe nicht gefunden'); if (f.objected) throw new Err('Einspruch schon eingelegt');
    f.objected = true; const no = (g.caseNo = (g.caseNo || 0) + 1);
    (g.cases ||= []).push({ id: rid(3), no, plaintiff: f.by, defendant: me.id, category: f.cat, desc: `Einspruch gegen Polizeistrafe (${f.amt} G): ${f.reason}`, amount: 0, contractId: null, status: 'eingereicht', lawyers: [], evidence: [{ id: rid(3), by: f.by, who: 'Polizeichef', kind: 'ermittlung', text: f.secret, t: Date.now() }], jurors: [], votes: {}, t: Date.now(), fineId: f.id });
  },
  // ---- Immobilien (Makler) ----
  estateBuy(g, me, b) {
    if (me.role !== 'makler') throw new Err('Nur der Makler', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const e = estateOf(g), p = e.open.find(x => x.id === b.id); if (!p) throw new Err('Angebot nicht mehr verfügbar');
    if (e.mine.length >= EST_MAX) throw new Err(`Du kannst höchstens ${EST_MAX} Immobilien besitzen`); const tax = Math.round(p.ask * EST_BUY_TAX), tot = p.ask + tax; if (g.accounts[me.id].G < tot) throw new Err(`Nicht genug G (${tot} G inkl. ${tax} G Grunderwerbsteuer)`);
    g.accounts[me.id].G -= tot; parkOf(g).G += tax; e.open = e.open.filter(x => x !== p); Object.assign(p, { rent: false, build: null, paid: tot }); e.mine.push(p);
    g.log.push({ t: Date.now(), type: 'immobilienkauf', from: me.id, to: null, cur: 'G', amt: tot, note: p.name });
  },
  estateRent(g, me, b) {
    if (me.role !== 'makler') throw new Err('Nur der Makler', 403); const p = estateOf(g).mine.find(x => x.id === b.id); if (!p) throw new Err('Immobilie nicht gefunden'); if (p.build) throw new Err('Es wird gerade umgebaut');
    if (b.on && p.cond < 30) throw new Err('Unter 30 % Zustand ist die Immobilie nicht vermietbar'); p.rent = !!b.on;
  },
  estateRenovate(g, me, b) {
    if (me.role !== 'makler') throw new Err('Nur der Makler', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const p = estateOf(g).mine.find(x => x.id === b.id); if (!p) throw new Err('Immobilie nicht gefunden'); if (p.build) throw new Err('Es wird schon umgebaut');
    const to = Number(b.to); if (!Number.isInteger(to) || to <= p.cond || to > 100) throw new Err('Ungültiger Zielzustand'); const c = estRenoCost(p, to); if (g.accounts[me.id].G < c) throw new Err('Nicht genug G');
    g.accounts[me.id].G -= c; p.build = { to, cost: c }; p.rent = false; g.log.push({ t: Date.now(), type: 'immobilien', from: me.id, to: null, cur: 'G', amt: c, note: `Renovierung ${p.name}` });
  },
  estateExtra(g, me, b) {
    if (me.role !== 'makler') throw new Err('Nur der Makler', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const p = estateOf(g).mine.find(x => x.id === b.id), x = own(EST_EXTRAS, b.extra) ? EST_EXTRAS[b.extra] : null; if (!p || !x) throw new Err('Ungültig'); if (p.build) throw new Err('Es wird schon umgebaut');
    if (!x.k.includes(p.kind)) throw new Err('Das passt nicht zu dieser Immobilie'); if (p.extras.includes(b.extra)) throw new Err('Gibt es hier schon'); if (p.cond < x.min) throw new Err(`Dafür muss der Zustand mindestens ${x.min} % sein`);
    const c = Math.round(p.base * x.c); if (g.accounts[me.id].G < c) throw new Err('Nicht genug G'); g.accounts[me.id].G -= c; p.build = { extra: b.extra, cost: c }; p.rent = false; g.log.push({ t: Date.now(), type: 'immobilien', from: me.id, to: null, cur: 'G', amt: c, note: `${x.n} · ${p.name}` });
  },
  estateSell(g, me, b) { // Käuferangebot: Marktwert ±, minus 5 % Steuer
    if (me.role !== 'makler') throw new Err('Nur der Makler', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const e = estateOf(g), p = e.mine.find(x => x.id === b.id); if (!p) throw new Err('Immobilie nicht gefunden'); if (p.build) throw new Err('Es wird gerade umgebaut');
    const price = Math.round(estVal(p) * rr(.94, 1.04)), tax = Math.round(price * EST_SELL_TAX); g.accounts[me.id].G += price - tax; parkOf(g).G += tax; e.mine = e.mine.filter(x => x !== p);
    g.log.push({ t: Date.now(), type: 'immobilienverkauf', from: null, to: me.id, cur: 'G', amt: price - tax, note: `${p.name} · Verkauf ${price} G, Steuer ${tax} G` }); news(g, `🏠 Ein Makler hat eine Immobilie verkauft (${p.type}).`);
  },
  // ---- Schwarzmarkt (Inhalte privat, Transaktionen dokumentiert) ----
  bmOffer(g, me, b) {
    const m = (g.market ||= { closed: false, offers: [] }); if (m.closed) throw new Err('Der Schwarzmarkt ist geschlossen'); const title = clean(b.title), secret = txt(b.secret, 200), price = Number(b.price);
    if (!title || !secret) throw new Err('Titel und geheimer Inhalt sind Pflicht'); if (!Number.isInteger(price) || price < 1 || price > 5000) throw new Err('Preis: 1 bis 5000 D'); if (m.offers.filter(o => o.seller === me.id && o.status === 'offen').length >= 5) throw new Err('Maximal 5 offene Angebote');
    m.offers.push({ id: rid(3), seller: me.id, title, price, secret, status: 'offen', t: Date.now() });
  },
  bmBuy(g, me, b) {
    const m = (g.market ||= { closed: false, offers: [] }), o = m.offers.find(x => x.id === b.offerId && x.status === 'offen'); if (!o) throw new Err('Angebot nicht gefunden'); if (m.closed) throw new Err('Der Schwarzmarkt ist geschlossen');
    if (o.seller === me.id) throw new Err('Das ist dein eigenes Angebot');
    const price = m.boom ? Math.round(o.price * 0.75) : o.price; if (g.accounts[me.id].D < price) throw new Err('Nicht genug D'); g.accounts[me.id].D -= price; if (o.seller) g.accounts[o.seller].D += price; o.status = 'verkauft'; o.buyer = me.id; addSecret(g, me.id, `Schwarzmarkt „${o.title}“ (von ${o.seller ? pname(g, o.seller) : 'Schwarzmarkt'}): ${o.koffer ? kofferOpen(g, me, o, price) : o.secret || offerSecret(g, o.card)}`);
    g.log.push({ t: Date.now(), type: 'schwarzmarkt', from: me.id, to: o.seller, cur: 'D', amt: price, note: '', privNote: o.title });
  },
  bmWithdraw(g, me, b) { const o = ((g.market || {}).offers || []).find(x => x.id === b.offerId && x.status === 'offen' && x.seller === me.id); if (!o) throw new Err('Angebot nicht gefunden'); o.status = 'zurückgezogen'; },
  bmClose(g, me, b) { if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const m = (g.market ||= { closed: false, offers: [] }); if (b.boom === false) { m.boom = false; news(g, '🕶️ Der Schwarzmarkt-Boom ist vorbei – wieder Normalpreise.'); return; } m.closed = !!b.closed; news(g, m.closed ? '🚨 Razzia: Der Schwarzmarkt ist vorübergehend geschlossen.' : '🕶️ Der Schwarzmarkt ist wieder geöffnet.'); },
  // ---- Insolvenz (nur dokumentieren – die Seite erklärt niemanden automatisch für insolvent und beendet nichts) ----
  bankruptDeclare(g, me) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); if ((g.bankrupt || []).some(x => x.pid === me.id && x.status !== 'abgelehnt')) throw new Err('Für dich gibt es schon einen Insolvenz-Eintrag');
    (g.bankrupt ||= []).push({ pid: me.id, status: 'erklärt', creditor: null, note: '', t: Date.now() }); news(g, `⚠️ ${me.name} hat Insolvenz erklärt. Die Spielleitung prüft und bestätigt.`);
  },
  bankruptDecide(g, me, b) { // Spielleitung bestätigt (oder dokumentiert den Zustand selbst)
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const p = g.players.find(x => x.id === b.playerId); if (!p) throw new Err('Spieler nicht gefunden');
    let r = (g.bankrupt ||= []).find(x => x.pid === p.id && x.status !== 'abgelehnt'); if (!r) { r = { pid: p.id, status: 'erklärt', creditor: null, note: '', t: Date.now() }; g.bankrupt.push(r); }
    if (!b.approve) { r.status = 'abgelehnt'; news(g, `Insolvenz von ${p.name} nicht bestätigt – das Spiel geht normal weiter.`); return; }
    const cred = b.creditorId === 'bank' ? 'bank' : g.players.some(x => x.id === b.creditorId && x.id !== p.id) ? b.creditorId : null; r.status = 'bestätigt'; r.creditor = cred; r.note = txt(b.note, 100);
    news(g, `⚠️ Insolvenz von ${p.name} bestätigt. Gläubiger: ${cred ? pname(g, cred === 'bank' ? null : cred) : 'noch offen'}. Grundstücke gehen laut Regel an den Gläubiger – bitte am Tisch übertragen. Das Spiel läuft weiter.`);
  },
  // ---- Endabrechnung ----
  // ---- Karten & Spielleiter-Werkzeuge ----
  careerDraw(g, me) { // Karrierekarte: nur normale Spieler, höchstens eine pro eigener Runde, zufällig
    if (!['normal1', 'normal2'].includes(me.role)) throw new Err('Karrierekarten ziehen nur normale Spieler (ohne Rollenfähigkeit)', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    if (g.careerDone) throw new Err('Alle Karrierekarten sind gezogen – die Karriere ist beendet'); useAbility(g, me, 'career'); const card = drawCard(g, 'karriere'), c = careerState(g, me.id), f = card.fx[0]; let extra = '';
    if (f.k === 'once') c.next.push({ amt: f.amt, title: card.t });
    if (f.k === 'temp') c.temp.push({ amt: f.amt, left: f.n, title: card.t });
    if (f.k === 'perm') c.perm += f.amt;
    if (f.k === 'loyal') { bankMove(g, me.id, 'G', f.amt, 'treuebonus', card.t); c.earned.shortG += f.amt; }
    if (f.k === 'delayed') c.delayed.push({ atLos: ((g.los || {})[me.id] || 0) + f.n, amt: f.amt, title: card.t });
    if (f.k === 'mult') c.mult.push({ pct: f.pct, title: card.t });
    if (f.k === 'cur') c.nextCur.push({ cur: f.cur, amt: f.amt, title: card.t });
    g.log.push({ t: Date.now(), type: 'karriere', from: null, to: me.id, cur: 'G', amt: 0, note: `${card.t}: ${card.d}${extra}` });
    (g.lastCareer ||= {})[me.id] = { title: card.t, desc: card.d + extra, t: Date.now() }; news(g, `🎓 ${me.name} zieht eine Karrierekarte: ${card.t} – ${card.d}${extra}`);
    if (!g.decks.karriere.length) { g.careerDone = true; news(g, '🏁 Karriere Ende: Alle Karrierekarten sind gezogen. Die Bilanz steht im Karriere-Tab.'); }
  },
  cardDraw(g, me, b) { // Karte wird ZUFÄLLIG gezogen und sofort angewendet – nichts wird ausgewählt
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const key = b.deck; if (!own(DECK_NAMES, key) || !own(DECKS, key)) throw new Err('Unbekannter Stapel');
    const needs = TARGET_DECKS.includes(key), target = needs ? g.players.find(p => p.id === b.targetId) : null; if (needs && !target) throw new Err('Bitte wähle den Spieler, für den gezogen wird');
    const drawer = needs ? drawerFor(g, target.id) : g.hostId;
    if (me.id !== drawer) throw new Err(needs && target.id === g.hostId ? 'Karten für den Spielleiter zieht der Bankdirektor (ersatzweise der Polizeichef)' : 'Nur der Spielleiter zieht Karten', 403);
    const card = drawCard(g, key); applyCard(g, card, key, { target }); g.lastDraw = { deck: DECK_NAMES[key] + (card.cat ? ' · ' + card.cat : ''), title: card.t, desc: card.d, target: needs ? target.name : null, manual: !card.fx.length, t: Date.now() };
  },
  cardChoose(g, me, b) { // „Freie Wahl“: der betroffene Spieler entscheidet selbst
    const c = (g.choices || []).find(x => x.id === b.choiceId && x.pid === me.id); if (!c) throw new Err('Keine offene Auswahl'); const o = ['a', 'b'].includes(b.pick) ? c[b.pick] : null; if (!o) throw new Err('Bitte A oder B wählen');
    g.choices = g.choices.filter(x => x !== c); bankMove(g, me.id, o.cur, o.amt, 'karte', c.title); news(g, `🎴 ${me.name} wählt bei „${c.title}“: ${o.amt} ${o.cur}`);
  },
  setProperty(g, me, b) { // Wert der Grundstücke/Häuser je Spieler (Bewertungsmethode noch offen → vom Spielleiter eingetragen)
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const v = Number(b.value);
    if (!g.players.some(p => p.id === b.playerId) || !Number.isInteger(v) || v < 0 || v > 1e8) throw new Err('Ungültige Eingabe'); (g.property ||= {})[b.playerId] = v;
  },
  endGame(g, me) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    g.final = standings(g); g.status = 'ended'; g.endedAt = Date.now();
  },
  bankbook(g, me, b) { // Ein-/Auszahlung durch den Bankdirektor, immer mit Begründung
    if (me.role !== 'bankdirektor') throw new Err('Nur der Bankdirektor', 403);
    const p = g.players.find(x => x.id === b.playerId), amt = Number(b.amount), note = clean(b.note);
    if (!p) throw new Err('Spieler nicht gefunden');
    if (!['G', 'D'].includes(b.cur) || !Number.isInteger(amt) || amt <= 0) throw new Err('Ungültige Eingabe');
    if (!note) throw new Err('Begründung ist Pflicht');
    if (p.id === me.id) { // Auszahlung an sich selbst: nur mit Freigabe des Polizeichefs
      if (b.dir !== 'pay' || b.cur !== 'G') throw new Err('Für dich selbst ist nur eine Auszahlung in G (mit Freigabe) möglich');
      if (!approverId(g, me.id)) throw new Err('Kein Polizeichef/Spielleiter für die Freigabe vorhanden');
      (g.payouts ||= []).push({ id: rid(3), pid: me.id, source: 'bank', amount: amt, note, t: Date.now() }); return;
    }
    const pay = b.dir === 'pay';
    if (pay && b.cur === 'G' && g.bank.G < amt) throw new Err('Bankreserve reicht nicht');
    if (pay) { const ps = paidSoFar(g, p.id), ap = bigPayAppr(g, p.id); if (ap && ps.sum + amt >= BIG_PAY) { (g.payouts ||= []).push({ id: rid(3), pid: p.id, by: me.id, appr: ap, source: 'bank', cur: b.cur, amount: amt, note, t: Date.now() }); return; } ps.sum += amt; }
    if (!pay && g.accounts[p.id][b.cur] < amt) throw new Err('Spieler hat nicht genug');
    g.accounts[p.id][b.cur] += pay ? amt : -amt; if (b.cur === 'G') g.bank.G += pay ? -amt : amt;
    g.log.push({ t: Date.now(), type: pay ? 'bank_auszahlung' : 'bank_einzug', from: pay ? null : p.id, to: pay ? p.id : null, cur: b.cur, amt, note, by: me.id });
  },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const json = (res, s, o) => { res.writeHead(s, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const body = req => new Promise((ok, no) => { let d = ''; req.on('data', c => { d += c; if (d.length > 10000) { no(new Err('Zu groß')); req.destroy(); } }); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { no(new Err('Ungültige Anfrage')); } }); });

// ---- Schutz vor Missbrauch: Anfragen-Limits pro IP, Obergrenze für Spiele, Sicherheits-Header ----
const hits = new Map(), sseCount = new Map(), MAX_GAMES = 200, IDLE_MS = 30 * 864e5;
function pruneGames() { // nur wenn die Obergrenze erreicht ist: Spiele löschen, die seit 30 Tagen niemand mehr benutzt hat (ältestes zuerst)
  const idle = Object.values(games).filter(g => g && !(clients[g.code] || new Set()).size && Date.now() - (g.touched || g.created || Date.now()) > IDLE_MS).sort((a, b) => (a.touched || a.created) - (b.touched || b.created));
  while (Object.keys(games).length >= MAX_GAMES && idle.length) delete games[idle.shift().code];
}
const clientIp = req => String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '?'; // hinter einem Proxy zählt der letzte Eintrag
function limited(ip, key, max, windowMs) { // einfaches Fenster-Limit; true = zu viele Anfragen
  const k = ip + '|' + key, now = Date.now(), h = hits.get(k); if (!h || now - h.t > windowMs) { hits.set(k, { t: now, n: 1 }); return false; } return ++h.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.t > 3600e3) hits.delete(k); }, 600e3).unref();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), parts = url.pathname.split('/').filter(Boolean), ip = clientIp(req);
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  try {
    if (parts[0] === 'api') {
      const isEvents = parts[3] === 'events', isAction = parts[3] === 'action', isCreate = req.method === 'POST' && parts[1] === 'games' && parts.length === 2, isJoin = parts[3] === 'join' || parts[3] === 'preview';
      if (isCreate && Object.keys(games).length >= MAX_GAMES) pruneGames();
      if (isCreate && (limited(ip, 'create', 10, 3600e3) || Object.keys(games).length >= MAX_GAMES)) throw new Err('Zu viele neue Spiele – bitte später nochmal versuchen', 429);
      if (isJoin && limited(ip, 'join', 120, 60e3)) throw new Err('Zu viele Versuche – bitte kurz warten', 429); // bremst das Durchprobieren von Codes und Namen
      if (isAction && limited(ip, 'act', 600, 60e3)) throw new Err('Zu viele Aktionen – bitte kurz warten', 429);
      if (isEvents) { const n = sseCount.get(ip) || 0; if (n >= 40) throw new Err('Zu viele offene Verbindungen', 429); sseCount.set(ip, n + 1); res.on('close', () => sseCount.set(ip, Math.max(0, (sseCount.get(ip) || 1) - 1))); }
    }
    if (parts[0] === 'api') {
      if (req.method === 'POST' && parts[1] === 'games' && parts.length === 2) {
        const b = await body(req), name = clean(b.name), host = clean(b.hostName), max = parseInt(b.max, 10);
        if (!name) throw new Err('Bitte einen Spielnamen eingeben');
        if (!(max >= 4 && max <= 10)) throw new Err('Spielerzahl muss zwischen 4 und 10 liegen');
        let code; do { code = Array.from({ length: 6 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join(''); } while (games[code]);
        const g = { code, name, max, status: 'lobby', hostId: null, players: [], round: 0, created: Date.now() };
        const p = addPlayer(g, host); g.hostId = p.id; games[code] = g; save();
        return json(res, 200, { code, token: p.token });
      }
      if (parts[1] === 'games' && parts[2]) {
        const g = getGame(parts[2]);
        if (req.method === 'GET' && parts[3] === 'preview') return json(res, 200, { name: g.name, status: g.status, count: g.players.length, max: g.max });
        if (req.method === 'POST' && parts[3] === 'join') {
          const b = await body(req);
          if (g.status !== 'lobby') { // laufendes Spiel: mit dem bisherigen Namen wieder beitreten und denselben Charakter zurückbekommen
            const nm = clean(b.name).toLowerCase(), p = g.players.find(x => !x.bot && x.name.toLowerCase() === nm);
            if (!p) throw new Err(`Das Spiel läuft schon. Zum Wiedereinstieg bitte deinen bisherigen Namen eingeben (${g.players.filter(x => !x.bot).map(x => x.name).join(', ')}).`);
            if ([...(clients[g.code] || [])].some(c => c.pid === p.id)) throw new Err(`${p.name} ist gerade noch verbunden. Schließe das alte Fenster oder warte kurz und versuche es nochmal.`);
            return json(res, 200, { code: g.code, token: p.token });
          }
          if (g.players.length >= g.max) throw new Err('Die Lobby ist voll');
          const p = addPlayer(g, b.name); broadcast(g); return json(res, 200, { code: g.code, token: p.token });
        }
        if (req.method === 'GET' && parts[3] === 'events') {
          const me = auth(g, url.searchParams.get('token'));
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
          const c = { res, pid: me.id }; (clients[g.code] ||= new Set()).add(c);
          const hb = setInterval(() => res.write(': hb\n\n'), 25000);
          req.on('close', () => { clearInterval(hb); clients[g.code].delete(c); if (games[g.code]) broadcast(g); });
          return broadcast(g);
        }
        if (req.method === 'POST' && parts[3] === 'action') {
          const b = await body(req), me = auth(g, b.token); if (g.status === 'ended') throw new Err('Das Spiel ist beendet');
          if (!own(actions, b.type)) throw new Err('Unbekannte Aktion');
          actions[b.type](g, me, b); broadcast(g); return json(res, 200, { ok: true });
        }
      }
      throw new Err('Nicht gefunden', 404);
    }
    // Statische Dateien (alle anderen Pfade → index.html, damit /join/CODE funktioniert)
    const dir = fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : __dirname; // auch ohne Ordner 'public' lauffähig
    let f = parts.length === 1 && /^[\w-]+\.(html|js|css|svg)$/.test(parts[0]) && parts[0] !== 'server.js' ? path.join(dir, parts[0]) : path.join(dir, 'index.html');
    if (!fs.existsSync(f)) f = path.join(dir, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { json(res, e.status || 500, { error: e.status ? e.message : 'Serverfehler' }); if (!e.status) console.error(e); }
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nWIRTSCHAFTSWUNDER DLC läuft auf http://localhost:${PORT}`);
  for (const u of Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal)) console.log(`Für Handys im selben WLAN: http://${u.address}:${PORT}`);
});
process.on('SIGTERM', () => { try { fs.writeFileSync(DATA, JSON.stringify(games)); } catch { } process.exit(0); });
