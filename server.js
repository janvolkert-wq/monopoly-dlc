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
    players: g.players.map(p => ({ id: p.id, name: p.name, role: p.role, bot: !!p.bot, online: p.bot || online.has(p.id) })),
    bots: pid === g.hostId ? g.players.filter(p => p.bot).map(p => ({ name: p.name, token: p.token })) : [], // nur der Spielleiter darf zwischen Testspielern wechseln
    account: g.status === 'running' && me ? g.accounts[pid] : null, // Konten nur für den Besitzer sichtbar
    pending: g.status === 'running' ? (g.pending || []).filter(r => r.pid === pid || approverId(g, r.pid) === pid).map(r => ({ id: r.id, pid: r.pid, canApprove: approverId(g, r.pid) === pid })) : [],
    los: (g.los || {})[pid] || 0,
    loans: (g.loans || []).filter(l => l.pid === pid || approverId(g, l.pid) === pid).map(l => ({ id: l.id, pid: l.pid, principal: l.principal, repay: l.repay, status: l.status, canDecide: l.status === 'requested' && approverId(g, l.pid) === pid, deferred: !!l.deferred, canDefer: l.status === 'active' && !l.deferred && approverId(g, l.pid) === pid, dueIn: l.status === 'active' ? l.dueLos - ((g.los || {})[l.pid] || 0) : null })),
    stocks: g.status === 'running' ? (() => { const st = stocksOf(g); return { last: st.last, companies: COMPANIES.map(([id, name, sector]) => ({ id, name, sector, price: st.prices[id], prev: st.prev[id], held: heldOf(g, pid, id), avg: heldOf(g, pid, id) ? Math.round((((g.cost || {})[pid] || {})[id] ?? heldOf(g, pid, id) * 100) / heldOf(g, pid, id)) : 0 })) }; })() : null,
    parking: g.status === 'running' ? (g.freepark || { G: 0 }).G : 0,
    payouts: (g.payouts || []).filter(r => r.pid === pid || approverId(g, r.pid) === pid).map(r => ({ id: r.id, pid: r.pid, source: r.source, amount: r.amount, note: r.note, canDecide: approverId(g, r.pid) === pid })),
    bank: me?.role === 'bankdirektor' ? g.bank : null,
    log: g.status === 'running' && me ? g.log.filter(l => me.role === 'bankdirektor' || l.from === pid || l.to === pid).slice(-60).reverse() : [],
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
  const id = co[0], h = ((g.hold ||= {})[me.id] ||= {}), cb = ((g.cost ||= {})[me.id] ||= {}), price = st.prices[id], total = price * q, acc = g.accounts[me.id];
  if (cb[id] == null) cb[id] = (h[id] || 0) * 100; // Einstandswert (ältere Bestände: 100 G)
  if (buy) { if (acc.G < total) throw new Err('Nicht genug G'); acc.G -= total; g.bank.G += total; h[id] = (h[id] || 0) + q; cb[id] += total;
    g.log.push({ t: Date.now(), type: 'aktienkauf', from: me.id, to: null, cur: 'G', amt: total, note: `${q} × ${co[1]} à ${price} G` }); return; }
  const held = h[id] || 0; if (held < q) throw new Err('So viele Aktien besitzt du nicht');
  const basis = Math.round(cb[id] * q / held), profit = total - basis, fee = profit > 0 ? Math.round(profit * SELL_FEE) : 0;
  h[id] -= q; cb[id] = h[id] ? cb[id] - basis : 0; acc.G += total - fee; g.bank.G -= total; parkOf(g).G += fee;
  g.log.push({ t: Date.now(), type: 'aktienverkauf', from: null, to: me.id, cur: 'G', amt: total - fee, note: `${q} × ${co[1]} à ${price} G (Gewinn ${profit} G)` });
  if (fee) g.log.push({ t: Date.now(), type: 'aktiengebühr', from: me.id, to: null, cur: 'G', amt: fee, note: '5 % Gewinn → Frei Parken' });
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
    g.accounts[me.id][b.cur] -= amt; g.accounts[to.id][b.cur] += amt;
    g.log.push({ t: Date.now(), type: 'überweisung', from: me.id, to: to.id, cur: b.cur, amt, note: clean(b.note) });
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
    if (mine.length >= 2) throw new Err('Maximal 2 Kredite gleichzeitig');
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
    const st = stocksOf(g); st.deck = st.deck.filter(i => i < CARDS.length); if (!st.deck.length) st.deck = shuffle(CARDS.map((_, i) => i));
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
          const b = await body(req), me = auth(g, b.token);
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
