// MONOPOLY DLC – Server (Lobby, Konten, Kredite). Keine externen Pakete nötig, nur Node 18+.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data.json');

// Rollen & Gehälter laut Projektübergabe (Kap. 4/5)
const ROLES = {
  bankdirektor: ['Bankdirektor', 400], polizeichef: ['Polizeichef', 300], buergermeister: ['Bürgermeister', 300],
  journalist: ['Journalist', 250], makler: ['Immobilienmakler', 250], casino: ['Casino-Besitzer', 250],
  anwalt: ['Rechtsanwalt', 250], investor: ['Investor', 250], normal1: ['Normalspieler 1', 200], normal2: ['Normalspieler 2', 200],
};
const TIERS = { 500: 550, 1000: 1100, 1500: 1650 }, LATE_FEE = 50, BONUS = 100;
// Aktienmarkt (Kap. 9): 6 Firmen à 100 G. Ereigniskarten sind ein ENTWURF (Beispiele aus der Übergabe + wenige Ergänzungen)
const COMPANIES = [['mt', 'MonopolTech', 'Technologie'], ['re', 'Royal Estates', 'Immobilien'], ['ge', 'Global Energy', 'Energie'], ['ff', 'FastFood Group', 'Gastronomie'], ['tx', 'TransportX', 'Transport'], ['gs', 'Gold & Silver', 'Rohstoffe']];
const CARDS = [ // jede Firma hat Plus- UND Minus-Karten (sonst laufen Kurse unbegrenzt weg)
  { t: 'Technologie-Durchbruch', co: 'mt', pct: 20 }, { t: 'Sicherheitslücke', co: 'mt', pct: -20 },
  { t: 'Immobilienboom', co: 're', pct: 20 }, { t: 'Immobilienflaute', co: 're', pct: -15 },
  { t: 'Energiequelle entdeckt', co: 'ge', pct: 25 }, { t: 'Energiekrise', co: 'ge', pct: -20 },
  { t: 'Gastro-Hype', co: 'ff', pct: 15 }, { t: 'Gastro-Skandal', co: 'ff', pct: -15 },
  { t: 'Neue Verkehrsachse', co: 'tx', pct: 15 }, { t: 'Verkehrsstreik', co: 'tx', pct: -15 },
  { t: 'Goldrausch', co: 'gs', pct: 20 }, { t: 'Rohstoffeinbruch', co: 'gs', pct: -15 },
  { t: 'Börsenpanik', all: true, pct: -10 }, { t: 'Marktoptimismus', all: true, pct: 5 }, { t: 'Konjunkturaufschwung', all: true, pct: 5 },
  { t: 'Dividende MonopolTech', co: 'mt', div: 5 }, { t: 'Dividende Royal Estates', co: 're', div: 5 }, { t: 'Dividende Global Energy', co: 'ge', div: 5 },
];
const REVERT = 0.06, PRICE_MAX = 300, SELL_FEE = 0.05; // nach jeder Karte: 6 % Rückweg Richtung 100 G, Obergrenze 300 G, 5 % Gewinnsteuer beim Verkauf
const LAWS = [ // ENTWURF: 3 Gesetze wirken digital, die übrigen sind Tischregeln (werden angezeigt, aber nicht automatisch durchgesetzt)
  { id: 'trans', name: 'Transaktionssteuer', desc: 'Gewinnsteuer beim Aktienverkauf steigt auf 10 %.', digital: true },
  { id: 'boerse', name: 'Börsenförderung', desc: 'Keine Gewinnsteuer beim Aktienverkauf.', digital: true },
  { id: 'kredit', name: 'Kreditlimit', desc: 'Höchstens 1 Kredit pro Spieler gleichzeitig.', digital: true },
  { id: 'luxus', name: 'Luxussteuer', desc: 'Tischregel: Das Luxussteuer-Feld kostet doppelt (an die Bank).' },
  { id: 'grund', name: 'Grundsteuer', desc: 'Tischregel: Bei jedem LOS zahlt jeder 10 G pro eigener Straße an die Bank.' },
  { id: 'entlast', name: 'Steuerentlastung', desc: 'Tischregel: Das Einkommensteuer-Feld kostet nur die Hälfte.' },
  { id: 'wohnen', name: 'Wohnungsförderung', desc: 'Tischregel: Das erste Haus je Straße kostet 20 % weniger.' },
  { id: 'miet', name: 'Mietbegrenzung', desc: 'Tischregel: Keine Miete über 500 G pro Feld.' },
  { id: 'handel', name: 'Handelsförderung', desc: 'Tischregel: Tauschgeschäfte zwischen Spielern sind gebührenfrei.' },
];
const LAW_ROUNDS = 3, FUND_AMOUNT = 100; // Gesetzesdauer: 3 Runden des Bürgermeisters (Vorschlag); Förderprogramm: 100 G pro Spieler aus der Bank (Entwurf)
// Verträge / Gericht (ENTWURF: Geldstrafen-Tabelle und Ablauf sind Vorschläge laut Übergabe Kap. 12/14)
const CONTRACT_TYPES = ['Grundstückskauf', 'Vermietung/Leasing', 'Kaufoption', 'Vorkaufsrecht', 'Privater Kredit', 'Ratenzahlung', 'Schuldenerlass', 'Garantie', 'Tausch', 'Handelsvereinbarung', 'Gewinnbeteiligung', 'Kooperation', 'Exklusivvereinbarung', 'Geheimhaltungsvereinbarung', 'Sonstiges'];
const CASE_CATS = { 'Vertragsbruch': 150, 'Betrug': 300, 'Verweigerte Zahlung': 100, 'Regelverletzung': 100, 'Polizeiverdacht': 200 }; // feste Geldstrafen je Kategorie (an Frei Parken)
const VERDICTS = ['Freispruch', 'Rückzahlung', 'Schadensersatz', 'Vertragserfüllung', 'Geldstrafe', 'Verwarnung'], BROKER_RATE = 0.05;
const txt = (v, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const START = { G: 2500, D: 300, P: 3000 }, BANK_G = 100000;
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
const news = (g, text) => { (g.news ||= []).push({ t: Date.now(), text }); g.news = g.news.slice(-30); };
const addSecret = (g, pid, text) => { ((g.secrets ||= {})[pid] ||= []).push({ id: rid(3), text, t: Date.now() }); };
function prepDeck(st) { st.deck = st.deck.filter(i => i < CARDS.length); if (!st.deck.length) st.deck = shuffle(CARDS.map((_, i) => i)); return CARDS[st.deck[st.deck.length - 1]]; }
const coName = id => COMPANIES.find(x => x[0] === id)[1];
const describe = c => c.pct ? `${c.all ? 'Alle Aktien' : coName(c.co)} ${c.pct > 0 ? '+' : ''}${c.pct} %` : `${coName(c.co)}: ${c.div} G Dividende pro Aktie`;
function activeLaws(g) {
  const m = g.players.find(p => p.role === 'buergermeister'), now = m ? (g.los || {})[m.id] || 0 : 0;
  return (g.laws || []).filter(l => now < l.until).map(l => ({ ...LAWS.find(x => x.id === l.id), left: l.until - now }));
}
const hasLaw = (g, id) => activeLaws(g).some(l => l.id === id);
const sellRate = g => hasLaw(g, 'boerse') ? 0 : hasLaw(g, 'trans') ? 0.10 : SELL_FEE;
function standings(g) {
  const st = stocksOf(g);
  return g.players.map(p => { const a = g.accounts[p.id], stocks = COMPANIES.reduce((n, c) => n + heldOf(g, p.id, c[0]) * st.prices[c[0]], 0), property = (g.property || {})[p.id] || 0,
    debt = (g.loans || []).filter(l => l.pid === p.id && l.status === 'active').reduce((n, l) => n + l.repay, 0);
    return { pid: p.id, name: p.name, role: p.role, G: a.G, D: a.D, P: a.P, stocks, property, debt, total: a.G + a.D + a.P + stocks + property - debt }; }).sort((x, y) => y.total - x.total);
}
function resolveVote(g) {
  const v = g.vote, yes = Object.values(v.votes).filter(Boolean).length, no = Object.values(v.votes).length - yes, passed = yes > no; // Gleichstand = abgelehnt
  const law = v.lawId === 'fund' ? { name: 'Förderprogramm', id: 'fund' } : LAWS.find(x => x.id === v.lawId), m = g.players.find(p => p.role === 'buergermeister');
  if (passed && v.lawId === 'fund') { for (const p of g.players) { g.accounts[p.id].G += FUND_AMOUNT; g.bank.G -= FUND_AMOUNT; g.log.push({ t: Date.now(), type: 'förderprogramm', from: null, to: p.id, cur: 'G', amt: FUND_AMOUNT }); } }
  else if (passed) (g.laws ||= []).push({ id: law.id, until: ((g.los || {})[m.id] || 0) + LAW_ROUNDS });
  news(g, `🏛️ ${law.name} ${passed ? 'angenommen' : 'abgelehnt'} (Ja ${yes} · Nein ${no})`); g.vote = null;
}
const pname = (g, id) => id ? (g.players.find(p => p.id === id)?.name || '?') : 'Bank';
const roleOf = (g, pid) => g.players.find(p => p.id === pid)?.role;
const involved = (g, c, pid) => pid === c.plaintiff || pid === c.defendant || pid === g.hostId || roleOf(g, pid) === 'polizeichef' || c.jurors.includes(pid) || c.lawyers.some(l => l.pid === pid && l.accepted);
const validVerdict = (c, v) => VERDICTS.includes(v) && !((v === 'Rückzahlung' || v === 'Schadensersatz') && !c.amount);
function execVerdict(g, c, v) {
  const amt = v === 'Geldstrafe' ? CASE_CATS[c.category] : (v === 'Rückzahlung' || v === 'Schadensersatz') ? c.amount : 0; // negative Kontostände sind laut Regeln erlaubt
  if (amt) { g.accounts[c.defendant].G -= amt; if (v === 'Geldstrafe') parkOf(g).G += amt; else g.accounts[c.plaintiff].G += amt;
    g.log.push({ t: Date.now(), type: 'gerichtsurteil', from: c.defendant, to: v === 'Geldstrafe' ? null : c.plaintiff, cur: 'G', amt, note: `${v} · ${c.category}` }); }
  c.verdict = { type: v, amount: amt }; c.status = 'abgeschlossen';
  news(g, `⚖️ Urteil ${pname(g, c.plaintiff)} ./. ${pname(g, c.defendant)} (${c.category}): ${v}${amt ? ` – ${amt} G` : ''}`);
}
const heldOf = (g, pid, id) => ((g.hold || {})[pid] || {})[id] || 0;
function stocksOf(g) {
  if (!g.stocks) { const p = {}; COMPANIES.forEach(c => p[c[0]] = 100); g.stocks = { prices: { ...p }, prev: { ...p }, deck: [], last: null }; g.hold ||= {}; }
  return g.stocks;
}
function view(g, pid) {
  const online = new Set([...(clients[g.code] || [])].map(c => c.pid));
  const me = g.players.find(p => p.id === pid);
  return {
    code: g.code, name: g.name, max: g.max, status: g.status, hostId: g.hostId, me: pid, round: g.round || 0,
    players: g.players.map(p => ({ id: p.id, name: p.name, role: p.role, bot: !!p.bot, insolvent: (g.bankrupt || []).some(x => x.pid === p.id && x.status === 'bestätigt'), online: p.bot || online.has(p.id) })),
    bots: pid === g.hostId ? g.players.filter(p => p.bot).map(p => ({ name: p.name, token: p.token })) : [], // nur der Spielleiter darf zwischen Testspielern wechseln
    account: g.status === 'running' && me ? g.accounts[pid] : null, // Konten nur für den Besitzer sichtbar
    pending: g.status === 'running' ? (g.pending || []).filter(r => r.pid === pid || approverId(g, r.pid) === pid).map(r => ({ id: r.id, pid: r.pid, canApprove: approverId(g, r.pid) === pid })) : [],
    los: (g.los || {})[pid] || 0,
    loans: (g.loans || []).filter(l => l.pid === pid || approverId(g, l.pid) === pid).map(l => ({ id: l.id, pid: l.pid, principal: l.principal, repay: l.repay, status: l.status, canDecide: l.status === 'requested' && approverId(g, l.pid) === pid, deferred: !!l.deferred, canDefer: l.status === 'active' && !l.deferred && approverId(g, l.pid) === pid, dueIn: l.status === 'active' ? l.dueLos - ((g.los || {})[l.pid] || 0) : null })),
    stocks: g.status === 'running' ? (() => { const st = stocksOf(g); return { last: st.last, companies: COMPANIES.map(([id, name, sector]) => ({ id, name, sector, price: st.prices[id], prev: st.prev[id], held: heldOf(g, pid, id), avg: heldOf(g, pid, id) ? Math.round((((g.cost || {})[pid] || {})[id] ?? heldOf(g, pid, id) * 100) / heldOf(g, pid, id)) : 0 })) }; })() : null,
    rnd: rnd(g, pid), used: usedMap(g, pid), freeArmed: !!(g.freeSell || {})[pid], secrets: (g.secrets || {})[pid] || [], news: (g.news || []).slice(-15).reverse(),
    laws: g.status === 'running' ? { library: LAWS, active: activeLaws(g), vote: g.vote ? { id: g.vote.id, lawId: g.vote.lawId, name: g.vote.lawId === 'fund' ? 'Förderprogramm' : LAWS.find(x => x.id === g.vote.lawId).name, desc: g.vote.lawId === 'fund' ? `Jeder Spieler erhält ${FUND_AMOUNT} G von der Bank.` : LAWS.find(x => x.id === g.vote.lawId).desc, voted: Object.keys(g.vote.votes).length, total: g.players.length, mine: g.vote.votes[pid] } : null } : null,
    meta: { contractTypes: CONTRACT_TYPES, cats: CASE_CATS, verdicts: VERDICTS },
    contracts: (g.contracts || []).filter(c => c.parties.includes(pid)).slice(-20).reverse().map(c => ({ id: c.id, type: c.type, title: c.title, text: c.text, parties: c.parties.map(p => ({ pid: p, ok: !!c.accepted[p] })), amount: c.amount, payer: c.payer, payee: c.payee, broker: c.broker, status: c.status, ended: Object.keys(c.ended).length, myEnd: !!c.ended[pid], myOk: !!c.accepted[pid] })),
    cases: (g.cases || []).filter(c => involved(g, c, pid)).slice(-15).reverse().map(c => ({ id: c.id, no: c.no, plaintiff: c.plaintiff, defendant: c.defendant, category: c.category, desc: c.desc, amount: c.amount, status: c.status, fine: CASE_CATS[c.category], lawyers: c.lawyers, evidence: c.evidence, verdict: c.verdict, isJuror: c.jurors.includes(pid), myVote: c.votes[pid], jurors: pid === g.hostId ? c.jurors : undefined, note: c.note })),
    market: { closed: !!(g.market || {}).closed, offers: ((g.market || {}).offers || []).filter(o => o.status === 'offen' || o.seller === pid || o.buyer === pid).slice(-25).reverse().map(o => ({ id: o.id, seller: o.seller, title: o.title, price: o.price, status: o.status, buyer: o.seller === pid || o.buyer === pid ? o.buyer : undefined })) },
    poker: (g.poker || []).slice(-8).reverse().map(t => ({ id: t.id, by: t.by, official: t.official, title: t.title, players: Object.entries(t.stakes).map(([p, a]) => ({ pid: p, stake: a })), pot: Object.values(t.stakes).reduce((x, y) => x + y, 0), status: t.status, winners: t.winners, canClose: t.status === 'open' && (t.by === pid || pid === g.hostId || (t.official && roleOf(g, pid) === 'casino')) })),
    bankrupt: (g.bankrupt || []).filter(x => x.status !== 'abgelehnt'),
    final: g.status === 'ended' ? g.final : null, property: g.status === 'running' && pid === g.hostId ? (g.property || {}) : null,
    parking: g.status === 'running' ? (g.freepark || { G: 0 }).G : 0,
    payouts: (g.payouts || []).filter(r => r.pid === pid || approverId(g, r.pid) === pid).map(r => ({ id: r.id, pid: r.pid, source: r.source, amount: r.amount, note: r.note, canDecide: approverId(g, r.pid) === pid })),
    bank: me?.role === 'bankdirektor' ? g.bank : null,
    log: g.status === 'running' && me ? g.log.filter(l => me.role === 'bankdirektor' || l.from === pid || l.to === pid).slice(-60).reverse().map(l => l.privNote && l.from !== pid && l.to !== pid ? { ...l, privNote: undefined } : l) : [],
    roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, { name: v[0], salary: v[1] }])),
  };
}
function broadcast(g) { for (const c of clients[g.code] || []) c.res.write(`data: ${JSON.stringify(view(g, c.pid))}\n\n`); save(); }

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

function approverId(g, reqPid) { // Bankdirektor bestätigt; seine eigenen Angelegenheiten bestätigt der Polizeichef
  const bank = g.players.find(p => p.role === 'bankdirektor');
  if (!bank || bank.id !== reqPid) return bank?.id;
  return g.players.find(p => p.role === 'polizeichef')?.id || (g.hostId !== reqPid ? g.hostId : undefined); // Polizeichef; ohne Polizeichef: Spielleiter
}
const parkOf = g => (g.freepark ||= { G: 0 });
function trade(g, me, b, buy) {
  if (g.status !== 'running') throw new Err('Spiel läuft nicht');
  const st = stocksOf(g), co = COMPANIES.find(c => c[0] === b.co), q = Number(b.qty);
  if (!co) throw new Err('Unbekanntes Unternehmen'); if (!Number.isInteger(q) || q < 1 || q > 1000) throw new Err('Ungültige Stückzahl');
  const id = co[0], h = ((g.hold ||= {})[me.id] ||= {}), cb = ((g.cost ||= {})[me.id] ||= {}), price = st.prices[id], total = price * q, acc = g.accounts[me.id], free = (g.freeSell ||= {})[me.id];
  if (cb[id] == null) cb[id] = (h[id] || 0) * 100; // Einstandswert (ältere Bestände: 100 G)
  if (buy) { if (acc.G < total) throw new Err('Nicht genug G'); if (free) delete g.freeSell[me.id]; acc.G -= total; g.bank.G += total; h[id] = (h[id] || 0) + q; cb[id] += total;
    g.log.push({ t: Date.now(), type: 'aktienkauf', from: me.id, to: null, cur: 'G', amt: total, note: `${q} × ${co[1]} à ${price} G` }); return; }
  const held = h[id] || 0; if (held < q) throw new Err('So viele Aktien besitzt du nicht'); if (free) delete g.freeSell[me.id];
  const basis = Math.round(cb[id] * q / held), profit = total - basis, rate = free ? 0 : sellRate(g), fee = profit > 0 ? Math.round(profit * rate) : 0;
  h[id] -= q; cb[id] = h[id] ? cb[id] - basis : 0; acc.G += total - fee; g.bank.G -= total; parkOf(g).G += fee;
  g.log.push({ t: Date.now(), type: 'aktienverkauf', from: null, to: me.id, cur: 'G', amt: total - fee, note: `${q} × ${co[1]} à ${price} G (Gewinn ${profit} G)${free ? ' · gebührenfrei' : ''}` });
  if (fee) g.log.push({ t: Date.now(), type: 'aktiengebühr', from: me.id, to: null, cur: 'G', amt: fee, note: `${Math.round(rate * 100)} % Gewinn → Frei Parken` });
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
      if (!ROLES[b.role]) throw new Err('Ungültige Rolle');
      const other = g.players.find(x => x.role === b.role && x.id !== p.id);
      if (other) throw new Err(`${ROLES[b.role][0]} ist schon an ${other.name} vergeben`);
    }
    p.role = b.role || null;
  },
  randomize(g, me) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    const n = g.players.length; if (n < 1) return;
    // VORSCHLAG (noch nicht bestätigt): Bankdirektor ist immer dabei, übrige Rollen zufällig
    const rest = shuffle(Object.keys(ROLES).filter(r => r !== 'bankdirektor')).slice(0, n - 1);
    const pool = shuffle(['bankdirektor', ...rest]);
    shuffle(g.players.slice()).forEach((p, i) => { p.role = pool[i]; });
  },
  start(g, me) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'lobby') throw new Err('Spiel läuft bereits');
    if (g.players.length < 4) throw new Err('Mindestens 4 Spieler nötig');
    const miss = g.players.filter(p => !p.role); if (miss.length) throw new Err('Ohne Rolle: ' + miss.map(p => p.name).join(', '));
    g.status = 'running'; g.round = 1; g.startedAt = Date.now(); g.bank = { G: BANK_G }; g.accounts = {}; g.log = [];
    g.pending = [];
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
    const sal = ROLES[g.players.find(p => p.id === r.pid).role][1];
    g.bank.G -= sal; g.accounts[r.pid].G += sal; (g.los ||= {})[r.pid] = (g.los[r.pid] || 0) + 1;
    for (const l of g.loans || []) if (l.pid === r.pid && l.status === 'active' && g.los[r.pid] > l.dueLos && !l.fee) { // Verzug: 50 G (VORSCHLAG), einmal pro Kredit
      l.fee = true; g.accounts[r.pid].G -= LATE_FEE; g.bank.G += LATE_FEE; g.log.push({ t: Date.now(), type: 'verzugsgebühr', from: r.pid, to: null, cur: 'G', amt: LATE_FEE, note: 'Kredit überfällig' });
    }
    g.log.push({ t: Date.now(), type: 'gehalt', from: null, to: r.pid, cur: 'G', amt: sal, by: me.id });
  },
  transfer(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const to = g.players.find(p => p.id === b.to), amt = Number(b.amount);
    if (!to || to.id === me.id) throw new Err('Ungültiger Empfänger');
    if (!['G', 'D'].includes(b.cur)) throw new Err('Nur G und D können überwiesen werden');
    if (!Number.isInteger(amt) || amt <= 0 || amt > 1e7) throw new Err('Ungültiger Betrag');
    if (g.accounts[me.id][b.cur] < amt) throw new Err(`Nicht genug ${b.cur}`);
    const priv0 = !!b.private && b.cur === 'D'; if (priv0 && (g.market || {}).closed) throw new Err('Der Schwarzmarkt ist gerade geschlossen');
    g.accounts[me.id][b.cur] -= amt; g.accounts[to.id][b.cur] += amt;
    const priv = priv0;
    g.log.push({ t: Date.now(), type: priv ? 'schwarzmarkt' : 'überweisung', from: me.id, to: to.id, cur: b.cur, amt, note: priv ? '' : clean(b.note), privNote: priv ? clean(b.note) : undefined });
  },
  convert(g, me, b) { // G oder D -> P (1:1), erst nach 3 eigenen LOS-Gehältern, nie zurück
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const n = (g.los || {})[me.id] || 0, amt = Number(b.amount);
    if (n < 3) throw new Err(`Poker-Sperre: erst nach 3 LOS-Gehältern (du hast ${n})`);
    if (!['G', 'D'].includes(b.cur) || !Number.isInteger(amt) || amt <= 0) throw new Err('Ungültige Eingabe');
    if (g.accounts[me.id][b.cur] < amt) throw new Err(`Nicht genug ${b.cur}`);
    g.accounts[me.id][b.cur] -= amt; g.accounts[me.id].P += amt; if (b.cur === 'G') g.bank.G += amt; // G fließt an die Bank (VORSCHLAG)
    g.log.push({ t: Date.now(), type: 'umwandlung', from: me.id, to: me.id, cur: 'P', amt, note: b.cur + ' → P' });
  },
  // ---- Kredite ----
  loanRequest(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const amt = Number(b.amount); if (!TIERS[amt]) throw new Err('Ungültige Kreditstufe');
    const mine = (g.loans ||= []).filter(l => l.pid === me.id && ['requested', 'active'].includes(l.status));
    const lim = hasLaw(g, 'kredit') ? 1 : 2; if (mine.length >= lim) throw new Err(`Maximal ${lim} Kredit${lim > 1 ? 'e' : ''} gleichzeitig`);
    if (mine.some(l => l.status === 'active' && (g.los || {})[me.id] > l.dueLos)) throw new Err('Du hast überfällige Schulden – erst zurückzahlen');
    if (!approverId(g, me.id)) throw new Err('Kein Bankdirektor vorhanden');
    g.loans.push({ id: rid(3), pid: me.id, principal: amt, repay: TIERS[amt], status: 'requested', t: Date.now() });
  },
  loanDecision(g, me, b) {
    const l = (g.loans || []).find(x => x.id === b.loanId && x.status === 'requested'); if (!l) throw new Err('Antrag nicht gefunden');
    if (approverId(g, l.pid) !== me.id) throw new Err('Du darfst diesen Kredit nicht entscheiden', 403);
    if (!b.approve) { l.status = 'rejected'; return; }
    if (g.bank.G < l.principal) throw new Err('Bankreserve reicht nicht');
    l.status = 'active'; l.dueLos = ((g.los || {})[l.pid] || 0) + 2;
    g.bank.G -= l.principal; g.accounts[l.pid].G += l.principal;
    g.log.push({ t: Date.now(), type: 'kredit_auszahlung', from: null, to: l.pid, cur: 'G', amt: l.principal, by: me.id });
  },
  loanRepay(g, me, b) {
    const l = (g.loans || []).find(x => x.id === b.loanId && x.pid === me.id && x.status === 'active'); if (!l) throw new Err('Kredit nicht gefunden');
    if (g.accounts[me.id].G < l.repay) throw new Err('Nicht genug G für die Rückzahlung');
    g.accounts[me.id].G -= l.repay; g.bank.G += l.repay; l.status = 'repaid';
    g.log.push({ t: Date.now(), type: 'kredit_rückzahlung', from: me.id, to: null, cur: 'G', amt: l.repay });
    const done = g.loans.filter(x => x.pid === me.id && x.status === 'repaid').length; (g.bonus ||= {});
    if (done >= 2 && !g.bonus[me.id]) { g.bonus[me.id] = true; g.bank.G -= BONUS; g.accounts[me.id].G += BONUS; g.log.push({ t: Date.now(), type: 'kredit_bonus', from: null, to: me.id, cur: 'G', amt: BONUS, note: '2 Kredite zurückgezahlt' }); }
  },
  // ---- Aktienmarkt ----
  stockBuy(g, me, b) { trade(g, me, b, true); },
  stockSell(g, me, b) { trade(g, me, b, false); },
  stockDraw(g, me) { // Spielleiter zieht die nächste Aktien-Ereigniskarte (Mischen ohne Zurücklegen)
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403);
    if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    const st = stocksOf(g); prepDeck(st);
    const c = CARDS[st.deck.pop()], cos = c.all ? COMPANIES.map(x => x[0]) : [c.co]; st.prev = { ...st.prices }; let desc = '';
    if (c.pct) { for (const id of cos) st.prices[id] = Math.max(10, Math.round(st.prices[id] * (1 + c.pct / 100))); desc = `${c.all ? 'Alle Aktien' : COMPANIES.find(x => x[0] === c.co)[1]} ${c.pct > 0 ? '+' : ''}${c.pct} %`; }
    if (c.div) {
      let paid = 0; for (const [pid, h] of Object.entries(g.hold || {})) { const n = h[c.co] || 0; if (n && g.accounts[pid]) { const a = n * c.div; g.accounts[pid].G += a; g.bank.G -= a; paid += a; g.log.push({ t: Date.now(), type: 'dividende', from: null, to: pid, cur: 'G', amt: a, note: `${n} × ${c.div} G` }); } }
      desc = `${COMPANIES.find(x => x[0] === c.co)[1]}: ${c.div} G pro Aktie (insgesamt ${paid} G ausgezahlt)`;
    }
    for (const id of Object.keys(st.prices)) st.prices[id] = Math.min(PRICE_MAX, Math.max(10, st.prices[id] + Math.round((100 - st.prices[id]) * REVERT)));
    st.last = { title: c.t, desc, t: Date.now() };
  },
  // ---- Kredit-Zahlungsaufschub ----
  loanDeferral(g, me, b) {
    const l = (g.loans || []).find(x => x.id === b.loanId && x.status === 'active'); if (!l) throw new Err('Kredit nicht gefunden');
    if (approverId(g, l.pid) !== me.id) throw new Err('Nur der Bankdirektor darf Aufschub gewähren', 403);
    if (l.deferred) throw new Err('Für diesen Kredit wurde schon Aufschub gewährt');
    l.deferred = true; l.dueLos += 1;
    g.log.push({ t: Date.now(), type: 'zahlungsaufschub', from: null, to: l.pid, cur: 'G', amt: 0, note: '+1 LOS Frist', by: me.id });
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
    parkOf(g).G -= amt; g.accounts[p.id].G += amt; g.log.push({ t: Date.now(), type: 'freiparken_auszahlung', from: null, to: p.id, cur: 'G', amt, note, by: me.id });
  },
  payoutDecision(g, me, b) {
    const r = (g.payouts || []).find(x => x.id === b.requestId); if (!r) throw new Err('Freigabe-Anfrage nicht gefunden');
    if (approverId(g, r.pid) !== me.id) throw new Err('Du darfst das nicht freigeben', 403);
    g.payouts = g.payouts.filter(x => x !== r);
    if (!b.approve) { g.log.push({ t: Date.now(), type: 'freigabe_abgelehnt', from: null, to: r.pid, cur: 'G', amt: r.amount, note: r.note, by: me.id }); return; }
    const park = r.source === 'parking', pool = park ? parkOf(g) : g.bank;
    if (pool.G < r.amount) throw new Err(park ? 'Nicht genug in der Frei-Parken-Kasse' : 'Bankreserve reicht nicht');
    pool.G -= r.amount; g.accounts[r.pid].G += r.amount;
    g.log.push({ t: Date.now(), type: park ? 'freiparken_auszahlung' : 'bank_auszahlung', from: null, to: r.pid, cur: 'G', amt: r.amount, note: r.note + ' · freigegeben', by: me.id });
  },
  // ---- Rollenfähigkeiten (einmal pro eigener Runde / pro Spiel) ----
  investorPeek(g, me) {
    if (me.role !== 'investor') throw new Err('Nur der Investor', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); useAbility(g, me, 'peek');
    const c = prepDeck(stocksOf(g)); addSecret(g, me.id, `Nächste Aktien-Ereigniskarte: ${c.t} – ${describe(c)}`);
  },
  investorFree(g, me) {
    if (me.role !== 'investor') throw new Err('Nur der Investor', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); useAbility(g, me, 'free'); (g.freeSell ||= {})[me.id] = true;
  },
  investorInfo(g, me, b) {
    if (me.role !== 'investor') throw new Err('Nur der Investor', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht');
    if (!COMPANIES.some(c => c[0] === b.co)) throw new Err('Unbekanntes Unternehmen'); useAbility(g, me, 'info', true);
    const st = stocksOf(g); prepDeck(st); const rest = st.deck.map(i => CARDS[i]).filter(c => c.all || c.co === b.co);
    addSecret(g, me.id, `Firmeninfo ${coName(b.co)}: Kurs ${st.prices[b.co]} G. Noch im Kartenstapel (${st.deck.length} Karten): ${rest.length ? rest.map(c => `${c.t} (${describe(c)})`).join('; ') : 'nichts'}`);
  },
  journalistHint(g, me) {
    if (me.role !== 'journalist') throw new Err('Nur der Journalist', 403); if (g.status !== 'running') throw new Err('Spiel läuft nicht'); useAbility(g, me, 'hint');
    const c = prepDeck(stocksOf(g)); addSecret(g, me.id, `Hinweis: Die nächste Aktien-Ereigniskarte betrifft ${c.all ? 'den Gesamtmarkt' : coName(c.co)} (${c.div ? 'Dividende' : 'Kursänderung'}).`);
  },
  journalistPublish(g, me, b) {
    if (me.role !== 'journalist') throw new Err('Nur der Journalist', 403);
    const sec = ((g.secrets || {})[me.id] || []).find(x => x.id === b.secretId); if (!sec) throw new Err('Information nicht gefunden');
    useAbility(g, me, 'publish', true); news(g, `📰 Exklusiv vom Journalisten: ${sec.text}`);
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
  lawClose(g, me) {
    if (!g.vote) throw new Err('Keine Abstimmung offen'); if (me.role !== 'buergermeister' && me.id !== g.hostId) throw new Err('Nur Bürgermeister oder Spielleiter', 403); resolveVote(g);
  },
  // ---- Verträge ----
  contractCreate(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const type = CONTRACT_TYPES.includes(b.ctype) ? b.ctype : null; if (!type) throw new Err('Bitte einen Vertragstyp wählen');
    const title = clean(b.title), text = txt(b.text); if (!title || !text) throw new Err('Titel und Vertragsinhalt sind Pflicht');
    const others = [...new Set((b.parties || []).filter(id => id !== me.id && g.players.some(p => p.id === id)))]; if (!others.length || others.length > 4) throw new Err('Wähle 1 bis 4 weitere Vertragspartner');
    const amount = Number(b.amount) || 0; if (!Number.isInteger(amount) || amount < 0 || amount > 1e7) throw new Err('Ungültiger Betrag');
    const parties = [me.id, ...others]; let payer = null, payee = null, broker = null;
    if (amount > 0) { payer = b.payer; payee = b.payee; if (!parties.includes(payer) || !parties.includes(payee) || payer === payee) throw new Err('Zahler und Empfänger müssen verschiedene Vertragspartner sein'); }
    if (b.broker) { const m = g.players.find(p => p.id === b.broker && p.role === 'makler'); if (!m || parties.includes(m.id)) throw new Err('Provision nur für einen Makler, der nicht selbst Vertragspartner ist'); if (!amount) throw new Err('Provision braucht einen Betrag'); broker = m.id; }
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
    if (!(b.category in CASE_CATS)) throw new Err('Bitte eine Kategorie wählen'); const desc = txt(b.desc); if (!desc) throw new Err('Bitte den Vorwurf beschreiben'); const amount = Number(b.amount) || 0; if (!Number.isInteger(amount) || amount < 0 || amount > 1e7) throw new Err('Ungültiger Betrag');
    if (b.contractId && !(g.contracts || []).some(c => c.id === b.contractId && c.parties.includes(me.id) && c.parties.includes(def.id))) throw new Err('Der Vertrag muss euch beide betreffen');
    if ((g.cases || []).filter(c => c.plaintiff === me.id && ['eingereicht', 'verhandlung', 'jury', 'entscheidung'].includes(c.status)).length >= 3) throw new Err('Maximal 3 offene Fälle');
    (g.cases ||= []).push({ id: rid(3), no: (g.caseNo = (g.caseNo || 0) + 1), plaintiff: me.id, defendant: def.id, category: b.category, desc, amount, contractId: b.contractId || null, status: 'eingereicht', lawyers: [], evidence: [], jurors: [], votes: {}, t: Date.now() });
  },
  courtAdmit(g, me, b) { // Beschwerde bei der Spielleitung: nur sie lässt ein Verfahren zu
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'eingereicht'); if (!c) throw new Err('Fall nicht gefunden');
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
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'verhandlung'); if (!c) throw new Err('Kein laufendes Verfahren');
    const el = shuffle(g.players.filter(p => ![c.plaintiff, c.defendant, g.hostId].includes(p.id) && p.role !== 'polizeichef' && !c.lawyers.some(l => l.accepted && l.pid === p.id)).map(p => p.id));
    if (el.length >= 2) { c.jurors = el.slice(0, 2); c.pool = el.slice(2); c.status = 'jury'; } else c.status = 'entscheidung';
  },
  courtVote(g, me, b) {
    const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'jury' && x.jurors.includes(me.id)); if (!c) throw new Err('Du bist kein Geschworener in diesem Fall', 403);
    if (c.votes[me.id]) throw new Err('Du hast schon abgestimmt'); if (!validVerdict(c, b.verdict)) throw new Err('Ungültiges Urteil'); c.votes[me.id] = b.verdict;
    if (!c.jurors.every(j => c.votes[j])) return; const tally = {}; Object.values(c.votes).forEach(v => tally[v] = (tally[v] || 0) + 1); const win = Object.keys(tally).find(v => tally[v] >= 2);
    if (win) return execVerdict(g, c, win); if (c.jurors.length === 2 && c.pool.length) { c.jurors.push(c.pool[0]); return; } c.status = 'entscheidung';
  },
  courtDecide(g, me, b) {
    if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const c = (g.cases || []).find(x => x.id === b.caseId && x.status === 'entscheidung'); if (!c) throw new Err('Fall wartet nicht auf die Spielleitung');
    if (!validVerdict(c, b.verdict)) throw new Err('Ungültiges Urteil'); execVerdict(g, c, b.verdict);
  },
  policeInvestigate(g, me, b) { // eine Untersuchung pro Runde; Ergebnis nur für den Polizeichef, er legt es dem Gericht vor
    if (me.role !== 'polizeichef') throw new Err('Nur der Polizeichef', 403); const t = g.players.find(p => p.id === b.targetId); if (!t || t.id === me.id) throw new Err('Ungültiges Ziel');
    const reason = txt(b.reason, 100); if (!reason) throw new Err('Begründung ist Pflicht (keine willkürlichen Untersuchungen)'); useAbility(g, me, 'investigate');
    const rows = g.log.filter(l => l.from === t.id || l.to === t.id).slice(-12).map(l => `${l.type} ${l.amt} ${l.cur} (${pname(g, l.from)} → ${pname(g, l.to)})`);
    addSecret(g, me.id, `Ermittlung gegen ${t.name} (${reason}): ${rows.join(' | ') || 'keine Buchungen'}`);
  },
  // ---- Schwarzmarkt (Inhalte privat, Transaktionen dokumentiert) ----
  bmOffer(g, me, b) {
    const m = (g.market ||= { closed: false, offers: [] }); if (m.closed) throw new Err('Der Schwarzmarkt ist geschlossen'); const title = clean(b.title), secret = txt(b.secret, 200), price = Number(b.price);
    if (!title || !secret) throw new Err('Titel und geheimer Inhalt sind Pflicht'); if (!Number.isInteger(price) || price < 1 || price > 5000) throw new Err('Preis: 1 bis 5000 D'); if (m.offers.filter(o => o.seller === me.id && o.status === 'offen').length >= 5) throw new Err('Maximal 5 offene Angebote');
    m.offers.push({ id: rid(3), seller: me.id, title, price, secret, status: 'offen', t: Date.now() });
  },
  bmBuy(g, me, b) {
    const m = (g.market ||= { closed: false, offers: [] }), o = m.offers.find(x => x.id === b.offerId && x.status === 'offen'); if (!o) throw new Err('Angebot nicht gefunden'); if (m.closed) throw new Err('Der Schwarzmarkt ist geschlossen');
    if (o.seller === me.id) throw new Err('Das ist dein eigenes Angebot'); if (g.accounts[me.id].D < o.price) throw new Err('Nicht genug D');
    g.accounts[me.id].D -= o.price; g.accounts[o.seller].D += o.price; o.status = 'verkauft'; o.buyer = me.id; addSecret(g, me.id, `Schwarzmarkt „${o.title}“ (von ${pname(g, o.seller)}): ${o.secret}`);
    g.log.push({ t: Date.now(), type: 'schwarzmarkt', from: me.id, to: o.seller, cur: 'D', amt: o.price, note: '', privNote: o.title });
  },
  bmWithdraw(g, me, b) { const o = ((g.market || {}).offers || []).find(x => x.id === b.offerId && x.status === 'offen' && x.seller === me.id); if (!o) throw new Err('Angebot nicht gefunden'); o.status = 'zurückgezogen'; },
  bmClose(g, me, b) { if (me.id !== g.hostId) throw new Err('Nur der Spielleiter', 403); const m = (g.market ||= { closed: false, offers: [] }); m.closed = !!b.closed; news(g, m.closed ? '🚨 Razzia: Der Schwarzmarkt ist vorübergehend geschlossen.' : '🕶️ Der Schwarzmarkt ist wieder geöffnet.'); },
  // ---- Poker & Casino (Chips physisch; die Seite führt Einsätze und Chipstände) ----
  pokerOpen(g, me, b) {
    if (g.status !== 'running') throw new Err('Spiel läuft nicht'); const official = !!b.official; if (official && me.role !== 'casino') throw new Err('Offizielle Casino-Ereignisse organisiert nur der Casino-Besitzer', 403);
    if ((g.poker || []).filter(t => t.status === 'open').length >= 3) throw new Err('Maximal 3 offene Tische'); (g.poker ||= []).push({ id: rid(3), by: me.id, official, title: clean(b.title) || (official ? 'Casino-Ereignis' : 'Pokerrunde'), stakes: {}, status: 'open', t: Date.now() });
  },
  pokerJoin(g, me, b) {
    const t = (g.poker || []).find(x => x.id === b.tableId && x.status === 'open'); if (!t) throw new Err('Tisch nicht gefunden'); const amt = Number(b.stake);
    if (!Number.isInteger(amt) || amt < 1) throw new Err('Ungültiger Einsatz'); if (g.accounts[me.id].P < amt) throw new Err('Nicht genug P');
    g.accounts[me.id].P -= amt; t.stakes[me.id] = (t.stakes[me.id] || 0) + amt; g.log.push({ t: Date.now(), type: 'poker_einsatz', from: me.id, to: null, cur: 'P', amt, note: t.title });
  },
  pokerPayout(g, me, b) {
    const t = (g.poker || []).find(x => x.id === b.tableId && x.status === 'open'); if (!t) throw new Err('Tisch nicht gefunden');
    if (!(t.by === me.id || me.id === g.hostId || (t.official && me.role === 'casino'))) throw new Err('Nur Tischleiter oder Spielleiter', 403);
    const w = [...new Set(b.winnerIds || [])]; if (!w.length || !w.every(id => id in t.stakes)) throw new Err('Gewinner müssen Mitspieler am Tisch sein'); const pot = Object.values(t.stakes).reduce((x, y) => x + y, 0), share = Math.floor(pot / w.length);
    w.forEach((id, i) => { const a = share + (i === 0 ? pot - share * w.length : 0); g.accounts[id].P += a; g.log.push({ t: Date.now(), type: 'poker_gewinn', from: null, to: id, cur: 'P', amt: a, note: t.title }); });
    t.status = 'closed'; t.winners = w; news(g, `🃏 ${t.title}: ${w.map(id => pname(g, id)).join(', ')} gewinnt${w.length > 1 ? 'n' : ''} ${pot} P`);
  },
  pokerCancel(g, me, b) {
    const t = (g.poker || []).find(x => x.id === b.tableId && x.status === 'open'); if (!t) throw new Err('Tisch nicht gefunden'); if (!(t.by === me.id || me.id === g.hostId)) throw new Err('Nur Tischleiter oder Spielleiter', 403);
    for (const [id, a] of Object.entries(t.stakes)) { g.accounts[id].P += a; g.log.push({ t: Date.now(), type: 'poker_rückgabe', from: null, to: id, cur: 'P', amt: a, note: t.title }); } t.status = 'closed'; t.winners = [];
  },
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
    if (!pay && g.accounts[p.id][b.cur] < amt) throw new Err('Spieler hat nicht genug');
    g.accounts[p.id][b.cur] += pay ? amt : -amt; if (b.cur === 'G') g.bank.G += pay ? -amt : amt;
    g.log.push({ t: Date.now(), type: pay ? 'bank_auszahlung' : 'bank_einzug', from: pay ? null : p.id, to: pay ? p.id : null, cur: b.cur, amt, note, by: me.id });
  },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const json = (res, s, o) => { res.writeHead(s, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const body = req => new Promise((ok, no) => { let d = ''; req.on('data', c => { d += c; if (d.length > 10000) { no(new Err('Zu groß')); req.destroy(); } }); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { no(new Err('Ungültige Anfrage')); } }); });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), parts = url.pathname.split('/').filter(Boolean);
  try {
    if (parts[0] === 'api') {
      if (req.method === 'GET' && parts[1] === 'info') {
        const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${PORT}`);
        return json(res, 200, { urls: ips });
      }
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
          if (g.status !== 'lobby') throw new Err('Das Spiel hat schon begonnen');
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
          if (!actions[b.type]) throw new Err('Unbekannte Aktion');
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
  console.log(`\nMONOPOLY DLC läuft auf http://localhost:${PORT}`);
  for (const u of Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal)) console.log(`Für Handys im selben WLAN: http://${u.address}:${PORT}`);
});
process.on('SIGTERM', () => { try { fs.writeFileSync(DATA, JSON.stringify(games)); } catch { } process.exit(0); });
