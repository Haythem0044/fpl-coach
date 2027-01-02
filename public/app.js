import { loadLeague, loadTeam, teamFromUrl } from './js/data.js';
import { projectAll } from './js/projection.js';
import { bestLineup, bestSquad, cannotAdd, listTransfers, manySquads, planTotal } from './js/optimizer.js';
import { say, startChat } from './js/chat.js';
import { findPlayer, makeTools } from './js/coach-tools.js';
import { CHIPS, openChips, planTeam } from './js/planner.js';

const $ = (id) => document.getElementById(id);
// textContent partout : aucun texte venu de l'API n'est lu comme du HTML
function el(tag, className = '', ...children) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children.filter((c) => c != null));
  return e;
}
const one = (v) => v.toFixed(1);
const money = (v) => `£${(v / 10).toFixed(1)}m`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let league = null;   // joueurs, clubs, matchs
let myTeam = null;   // équipe chargée avec un Team ID
let view = null;     // ce qui est affiché
let plan = {};       // chips choisis : { "bboost-20": 0 } (0 = la meilleure semaine)
let chosen = [];     // joueurs choisis dans « Build around my picks »
let run = 0;         // évite qu'un vieux calcul remplace un plus récent

const mode = () => document.querySelector('[name=mode]:checked').value;
const weekCount = () => Number(document.querySelector('[name=weeks]:checked').value);

function status(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

const opponent = (g) => `${league.teams[g.opponent].short} (${g.home ? 'H' : 'A'})`;
const nextMatch = (p) => p.games.filter((g) => g.fixture.week === view.week).map(opponent).join(', ') || 'No match';

// ---------------- Terrain ----------------
const SHIRT = '<svg viewBox="0 0 66 58" aria-hidden="true"><path d="M22 2 1 13l6 15 7-3v31h38V25l7 3 6-15L44 2c-3 7-19 7-22 0z"/></svg>';
const LINES = '<svg class="lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g vector-effect="non-scaling-stroke"><path vector-effect="non-scaling-stroke" d="M0 0H100V100H0ZM0 50H100M24 0V15H76V0M38 0V6H62V0M24 100V85H76V100M38 100V94H62V100"/><ellipse vector-effect="non-scaling-stroke" cx="50" cy="50" rx="13" ry="9.500"/></g></svg>';

function playerButton(p) {
  const b = el('button', 'player');
  b.type = 'button';
  b.dataset.id = p.id;
  const shirt = el('span', 'shirt');
  shirt.innerHTML = SHIRT;
  shirt.append(el('b', '', one(p.next)));
  b.append(shirt, el('span', 'name', p.name), el('span', 'match', nextMatch(p)), el('span', 'price', money(p.cost)));
  const role = p === view.lineup.captain ? 'C' : p === view.lineup.vice ? 'V' : null;
  if (role) b.append(el('span', 'badge', role));
  if (role === 'C') b.classList.add('captain');
  if (view.transfers.some((t) => t.in.id === p.id) && view.chip !== 'freehit') b.append(el('span', 'badge new', 'New'));
  if (view.mode === 'build' && chosen.some((c) => c.id === p.id)) b.append(el('span', 'badge new', 'Pick'));
  if (p.available < 1) b.classList.add('doubt');
  b.setAttribute('aria-label', `${p.name}, ${one(p.next)} expected points, ${money(p.cost)}, ${nextMatch(p)}${role === 'C' ? ', captain' : role === 'V' ? ', vice-captain' : ''}`);
  b.addEventListener('click', () => { showPlayer(p); $('detail').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  return b;
}

function draw() {
  const { lineup, squad, budget } = view;
  const extra = { bboost: 'bench included', '3xc': 'captain tripled' }[view.chip] || 'captain doubled';
  const cost = squad.reduce((s, p) => s + p.cost, 0);
  const fact = (value, text) => el('span', '', el('b', '', value), text);
  $('facts').replaceChildren(
    fact(one(lineup.total), `expected points, ${extra}`), fact(lineup.formation, 'formation'),
    fact(money(cost), 'squad'), fact(money(budget - cost), 'left'),
    fact(one(lineup.eleven.reduce((s, p) => s + p.danger, 0)), 'danger'));
  drawTeams();
  drawWeeks();
  drawChipPlan();
  $('bench').classList.toggle('counts', view.chip === 'bboost');
  $('pitch').innerHTML = LINES;
  for (const pos of [1, 2, 3, 4]) $('pitch').append(el('div', 'row', ...lineup.eleven.filter((p) => p.pos === pos).map(playerButton)));
  $('bench').replaceChildren(...lineup.bench.map(playerButton));
  drawMoves();
  drawForm();
  const options = [...lineup.eleven].sort((a, b) => b.next - a.next).slice(0, 5);
  $('captains').replaceChildren(el('h2', '', 'Captain options'), ...options.map((p) => {
    const b = el('button', 'pick', el('strong', '', p.name), el('span', '', nextMatch(p)), el('b', '', one(p.next * 2)));
    b.type = 'button';
    b.addEventListener('click', () => showPlayer(p));
    return b;
  }));
  showPlayer(lineup.captain);
  $('result').hidden = false;
}

const names = (list) => list.map((p) => p.name).join(', ');

// Le plan complet : pour chaque journée, les transferts, le banc et le capitaine
function drawMoves() {
  const box = $('moves');
  box.hidden = view.mode !== 'mine';
  if (box.hidden) return;
  const n = view.views.length;
  const count = view.views.reduce((s, v) => s + v.transfers.length, 0);
  const gain = view.views.reduce((s, v) => s + v.lineup.total, 0) - view.without;
  box.replaceChildren(el('h2', '', n === 1 ? 'Your plan' : `Your ${n}-week plan`), el('p', '', count
    ? `${plural(count, 'transfer')}, about ${one(gain)} more points than with your team today. No points lost for extra transfers.`
    : 'No transfer is worth it in these weeks. Your team is already well placed.'));
  view.views.forEach((v, i) => {
    const step = el('div', v.week === view.week ? 'step now' : 'step', el('h3', '', `Gameweek ${v.week}`, el('small', '', v.chip ? CHIPS[v.chip].name : plural(v.free, 'free transfer'))));
    for (const t of v.transfers) {
      step.append(el('div', 'swap', el('strong', '', `${t.out.name} → ${t.in.name}`),
        el('span', 'gain', `${t.gain >= 0 ? '+' : '−'}${one(Math.abs(t.gain))}`), el('small', '', reason(t))));
    }
    if (!v.transfers.length && v.chip !== 'freehit') step.append(el('p', '', v.free ? `No transfer. ${v.free < 5 ? 'Save it for later.' : 'You have the maximum of 5.'}` : 'No free transfer this week.'));
    if (v.fromBench.length) step.append(el('p', '', `From the bench: ${names(v.fromBench)}.`));
    if (v.toBench.length) step.append(el('p', '', `To the bench: ${names(v.toBench)}.`));
    if (!i) step.append(el('p', '', `Bench: ${names(v.lineup.bench)}.`));
    step.append(el('p', '', `Captain: ${v.lineup.captain.name}.`));
    box.append(step);
  });
  box.append(el('p', 'help', 'Do only this week\'s moves now. Come back before each deadline: injuries and results change the plan.'));
}

// Points attendus à partir de la semaine affichée
const ahead = (p) => p.games.reduce((s, g) => s + (g.fixture.week >= view.week ? g.total : 0), 0);
const moneyLeft = () => view.budget - view.squad.reduce((s, p) => s + p.cost, 0);
const fits = (into, out) => into.pos === out.pos && into.cost <= out.cost + moneyLeft()
  && view.squad.filter((p) => p.id !== out.id && p.team === into.team).length < 3;
const buyable = () => view.pool.filter((p) => p.selectable && p.available >= 0.75 && !view.squad.some((q) => q.id === p.id));

// Les joueurs en forme que l'équipe n'a pas, et ce qu'ils rapporteraient vraiment
function drawForm() {
  const box = $('inForm');
  box.hidden = view.mode !== 'mine' || view.chip === 'freehit';
  if (box.hidden) return;
  const list = buyable().filter((x) => x.form >= 3).sort((a, b) => b.form - a.form).slice(0, 5);
  box.replaceChildren(el('h2', '', 'Players in form'), el('p', '', list.length ? 'Best average over the last 30 days, not in your team.' : 'Nobody outside your team is in great form now.'));
  for (const p of list) {
    const swap = view.squad.filter((q) => fits(p, q)).sort((a, b) => ahead(a) - ahead(b))[0];
    const gain = swap ? ahead(p) - ahead(swap) : null;
    box.append(el('div', 'swap', el('strong', '', p.name), el('span', gain > 0 ? 'gain' : '', gain == null ? '' : `${gain >= 0 ? '+' : '−'}${one(Math.abs(gain))}`),
      el('small', '', `${league.teams[p.team].short}, ${money(p.cost)}, ${one(p.form)} points per match lately. ${!swap ? 'Too expensive for your team now.' : gain > 0 ? `In for ${swap.name}.` : `${swap.name} should still score more.`}`)));
  }
}

// Une semaine = un onglet, avec le chip prévu
function drawWeeks() {
  const box = $('weekTabs');
  box.hidden = view.mode !== 'mine';
  if (box.hidden) return;
  box.replaceChildren(...view.views.map((v) => {
    const b = el('button', '', el('strong', '', `GW${v.week}`), el('b', '', one(v.lineup.total)), el('span', '', v.chip ? CHIPS[v.chip].name : 'No chip'));
    b.type = 'button';
    b.setAttribute('aria-pressed', v.week === view.week);
    if (v.chip) b.classList.add('chip-week');
    b.addEventListener('click', () => { view = { ...view, ...v }; draw(); });
    return b;
  }));
}

function drawChipPlan() {
  const box = $('chipPlan');
  box.hidden = view.mode !== 'mine';
  if (box.hidden) return;
  const played = myTeam.used.filter((u) => CHIPS[u.name]).map((u) => `${CHIPS[u.name].name} (gameweek ${u.week})`);
  box.replaceChildren(el('h2', '', 'Chips'), el('p', '', played.length ? `Already played: ${played.join(', ')}.` : 'No chip played yet.'));
  const last = view.views.at(-1).week;
  for (const c of view.advice) {
    const on = c.planned != null;
    const when = c.weeks.length === 1 ? `Only in gameweek ${c.weeks[0]}` : `Best in gameweek ${c.best?.week}`;
    const expires = c.stop <= last ? ` Use it by gameweek ${c.stop} or lose it.` : '';
    const text = on ? `Planned for gameweek ${c.planned}.` : !c.best ? 'No free gameweek left in this plan.'
      : c.best.gain == null ? `${CHIPS[c.name].about}` : `${when}: +${one(c.best.gain)} points.`;
    const b = el('button', on ? 'plain on' : 'plain', on ? 'Remove' : 'Plan it');
    b.type = 'button';
    b.disabled = !on && !c.best;
    b.setAttribute('aria-label', `${on ? 'Remove' : 'Plan'} ${CHIPS[c.name].name}`);
    b.addEventListener('click', () => { if (on) delete plan[c.key]; else plan[c.key] = 0; savePlan(); compute(); });
    box.append(el('div', 'chip-row', el('div', '', el('strong', '', CHIPS[c.name].name), el('p', '', `${text}${expires}`)), b));
  }
}
function savePlan() { try { localStorage.setItem('plan', JSON.stringify(plan)); } catch {} }

// ---------------- Pourquoi ce joueur ? ----------------
const PARTS = { minutes: 'Playing', goals: 'Goals', assists: 'Assists', cleanSheet: 'Clean sheet', defending: 'Defensive actions', saves: 'Saves', bonus: 'Bonus', against: 'Goals against, cards' };
const average = (p) => {
  const n = Math.max(1, p.games.length);
  return Object.fromEntries(Object.keys(PARTS).map((k) => [k, p.games.reduce((s, g) => s + g.parts[k], 0) / n]));
};

function reason({ out, in: into }) {
  if (out.available === 0) return `${out.name} is not available${out.news ? `: ${out.news}` : ''}.`;
  if (out.games.length < into.games.length) return `${into.name} plays ${plural(into.games.length, 'match').replace('matchs', 'matches')}, ${out.name} only ${out.games.length}.`;
  const a = average(out), b = average(into);
  const [key] = Object.keys(PARTS).filter((k) => k !== 'against').sort((x, y) => (b[y] - a[y]) - (b[x] - a[x]));
  const words = { minutes: 'plays more often', goals: 'is more likely to score', assists: 'is more likely to assist', cleanSheet: 'has a better chance of a clean sheet', defending: 'earns more from defensive actions', saves: 'makes more saves', bonus: 'collects more bonus points' };
  return `${into.name} ${words[key]}. Price: ${money(out.cost)} to ${money(into.cost)}.`;
}

function showPlayer(p) {
  document.querySelectorAll('.player').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.id) === p.id));
  const box = $('detail');
  const club = league.teams[p.team].name;
  box.replaceChildren(el('h2', '', p.name), el('p', '', `${club}, ${money(p.cost)}, picked by ${p.selected}% of managers`));
  if (p.news) box.append(el('p', 'news', p.news));
  if (view.mode === 'build') {
    const kept = chosen.some((c) => c.id === p.id);
    const b = el('button', 'plain', kept ? 'Remove from my picks' : 'Add to my picks');
    b.type = 'button';
    b.addEventListener('click', () => { if (kept) removePick(p.id); else addPick(p.id); showPlayer(p); });
    box.append(b);
  }
  if (view.mode === 'mine' && view.chip !== 'freehit' && view.squad.some((q) => q.id === p.id)) {
    const others = buyable().filter((q) => fits(q, p)).sort((a, b) => ahead(b) - ahead(a)).slice(0, 3);
    box.append(el('p', '', others.length ? `If you lose ${p.name}, best replacements for your money:` : `No replacement fits your money.`));
    for (const q of others) {
      box.append(el('div', 'swap', el('strong', '', q.name), el('span', '', one(ahead(q))), el('small', '', `${league.teams[q.team].short}, ${money(q.cost)}. ${p.name}: ${one(ahead(p))} points, ${money(p.cost)}.`)));
    }
  }
  const parts = average(p);
  const max = Math.max(1, ...Object.values(parts).map(Math.abs));
  const bars = el('div', 'bars');
  for (const [k, label] of Object.entries(PARTS)) {
    if (Math.abs(parts[k]) < 0.05) continue;
    const bar = el('i', parts[k] < 0 ? 'minus' : '');
    bar.style.width = `${(Math.abs(parts[k]) / max) * 100}%`;
    bars.append(el('span', '', label), bar, el('span', '', one(parts[k]).replace('-', '−')));
  }
  const danger = p.games.reduce((s, g) => s + g.danger, 0) / Math.max(1, p.games.length);
  box.append(el('p', '', `Danger: ${danger.toFixed(2)} goals or assists expected per match.`), el('p', '', 'Where the points come from, per match:'), bars);
  const body = el('tbody');
  for (const g of p.games) body.append(el('tr', '', el('td', '', `Gameweek ${g.fixture.week}`), el('td', '', opponent(g)), el('td', '', one(g.total))));
  if (p.games.length) box.append(el('table', 'games', body));
}

// ---------------- Build around my picks ----------------
const POSITIONS = { 1: 'goalkeepers', 2: 'defenders', 3: 'midfielders', 4: 'forwards' };
const SHORT = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/gi, 'o').toLowerCase();
const budget = () => Math.round(Number($('budget').value) * 10);

function savePicks() {
  try { localStorage.setItem('picks', JSON.stringify(chosen.map((p) => p.id))); } catch {}
  drawChips();
}
function addPick(id) {
  const p = league.players.find((x) => x.id === id);
  const problem = cannotAdd(p, chosen, { positions: POSITIONS, clubs: league.teams });
  if (problem) return status(problem, true);
  chosen.push(p);
  savePicks();
  status(chosen.length === 15 ? 'Your squad is full. Click Find 20 teams to see its best lineup.' : `${p.name} added. Add another player, or click Find 20 teams.`);
}
function removePick(id) { chosen = chosen.filter((p) => p.id !== id); savePicks(); }

function drawChips() {
  const cost = chosen.reduce((s, p) => s + p.cost, 0), left = 15 - chosen.length;
  const text = !chosen.length ? 'No picks yet: the app chooses all 15 players.'
    : `${plural(chosen.length, 'pick')}, ${money(cost)}.${left ? ` ${money(budget() - cost)} left for ${plural(left, 'player')}.` : ''}`;
  $('chips').replaceChildren(...chosen.map((p) => {
    const b = el('button', 'chip', `${p.name} ${SHORT[p.pos]}`, el('span', '', '×'));
    b.type = 'button';
    b.setAttribute('aria-label', `Remove ${p.name}`);
    b.addEventListener('click', () => removePick(p.id));
    return b;
  }), el('p', 'help', text));
}

function search() {
  const words = plain($('search').value).split(/\s+/).filter(Boolean);
  const list = !words.length ? [] : league.players
    .filter((p) => p.selectable && words.every((w) => plain(`${p.fullName} ${p.name} ${league.teams[p.team].name} ${league.teams[p.team].short}`).includes(w)))
    .sort((a, b) => b.total - a.total).slice(0, 8);
  $('found').hidden = !words.length;
  $('found').replaceChildren(...(list.length ? list.map((p) => {
    const b = el('button', '', el('strong', '', p.name), el('span', '', `${league.teams[p.team].short} ${SHORT[p.pos]}`), el('span', 'right', money(p.cost)));
    b.type = 'button';
    b.addEventListener('click', () => { addPick(p.id); $('search').value = ''; search(); $('search').focus(); });
    return b;
  }) : [el('p', '', 'No player found.')]));
}
$('search').addEventListener('input', search);
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('found').querySelector('button')?.click(); }
  if (e.key === 'Escape') { $('search').value = ''; search(); }
});
$('budget').addEventListener('input', drawChips);
$('find').addEventListener('click', () => compute(true));

// Les meilleurs titulaires que l'équipe 1 n'a pas
const stars = (lineup, first) => [...lineup.eleven].filter((p) => !first.eleven.some((q) => q.id === p.id))
  .sort((a, b) => b.next - a.next).slice(0, 4).map((p) => p.name).join(', ') || 'another bench';

function drawTeams() {
  const box = $('teams');
  box.hidden = view.mode !== 'build';
  if (box.hidden) return;
  const first = bestLineup(view.teams[0].squad);
  box.replaceChildren(...view.teams.map((t, i) => {
    const lineup = bestLineup(t.squad);
    const b = el('button', '', el('strong', '', `Team ${i + 1}`), el('b', '', one(t.total)),
      el('span', '', `${money(t.squad.reduce((s, p) => s + p.cost, 0))}, danger ${one(lineup.eleven.reduce((s, p) => s + p.danger, 0))}`),
      el('span', '', i ? `With ${stars(lineup, first)}` : 'Highest expected points'));
    b.type = 'button';
    b.setAttribute('aria-pressed', i === view.index);
    b.addEventListener('click', () => { view = { ...view, index: i, squad: t.squad, lineup }; draw(); });
    return b;
  }));
}

// ---------------- Transferts faits dans le jeu, que FPL ne montre pas avant la date limite ----------------
// Gardés dans le navigateur pour cette équipe et cette journée seulement
const editKey = () => `edits-${myTeam.id || 'link'}-${league.next.week}`;
let edits = [];      // [[sorti, entré]]
let loaded = null;   // l'équipe telle que FPL la donne

function applyEdits() {
  const byId = new Map(league.players.map((p) => [p.id, p]));
  let squad = [...loaded.squad], bank = loaded.bank;
  for (const [out, into] of edits) {
    if (!squad.includes(out) || squad.includes(into) || !byId.has(into)) continue;
    squad = squad.map((id) => (id === out ? into : id));
    // Prix du jour : FPL peut payer un peu moins à la vente
    bank = Math.max(0, bank + byId.get(out).cost - byId.get(into).cost);
  }
  myTeam = { ...loaded, squad, bank };
  drawEdit();
}

// Après le chargement d'une équipe : on remet les changements déjà notés
function useTeam(team) {
  loaded = team;
  myTeam = team;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(editKey())); } catch {}
  edits = saved?.edits || [];
  if (saved) $('transfers').value = saved.transfers;
  applyEdits();
}

function drawEdit() {
  const byId = new Map(league.players.map((p) => [p.id, p]));
  $('edit').hidden = false;
  const own = myTeam.squad.map((id) => byId.get(id)).filter(Boolean).sort((a, b) => a.pos - b.pos || b.cost - a.cost);
  $('editOut').replaceChildren(...own.map((p) => { const o = el('option', '', `${p.name} (${SHORT[p.pos]})`); o.value = p.id; return o; }));
  const undo = el('button', 'plain', 'Undo my changes');
  undo.type = 'button';
  undo.addEventListener('click', () => {
    $('transfers').value = Math.min(5, Number($('transfers').value) + edits.length);
    edits = [];
    changed();
  });
  $('editDone').replaceChildren(...(edits.length ? [
    el('p', 'help', `${edits.map(([o, i]) => `${byId.get(o)?.name} → ${byId.get(i)?.name}`).join(', ')}. Check the number of free transfers you have left.`), undo] : []));
}

async function changed() {
  try { localStorage.setItem(editKey(), JSON.stringify({ edits, transfers: $('transfers').value })); } catch {}
  applyEdits();
  await compute();
  checkUrgent();
}

function replacePlayer(into) {
  const byId = new Map(league.players.map((p) => [p.id, p]));
  const out = byId.get(Number($('editOut').value));
  if (into.pos !== out.pos) return status(`Pick one of the ${POSITIONS[out.pos]}: ${out.name} is one.`, true);
  const rest = myTeam.squad.filter((id) => id !== out.id).map((id) => byId.get(id)).filter(Boolean);
  const problem = cannotAdd(into, rest, { positions: POSITIONS, clubs: league.teams });
  if (problem) return status(problem, true);
  edits.push([out.id, into.id]);
  $('transfers').value = Math.max(0, Number($('transfers').value) - 1);
  $('editIn').value = '';
  searchIn();
  changed();
}

function searchIn() {
  const words = plain($('editIn').value).split(/\s+/).filter(Boolean);
  const pos = league.players.find((p) => p.id === Number($('editOut').value))?.pos;
  const list = !words.length ? [] : league.players
    .filter((p) => p.selectable && p.pos === pos && !myTeam.squad.includes(p.id)
      && words.every((w) => plain(`${p.fullName} ${p.name} ${league.teams[p.team].name} ${league.teams[p.team].short}`).includes(w)))
    .sort((a, b) => b.total - a.total).slice(0, 8);
  $('editFound').hidden = !words.length;
  $('editFound').replaceChildren(...(list.length ? list.map((p) => {
    const b = el('button', '', el('strong', '', p.name), el('span', '', `${league.teams[p.team].short} ${SHORT[p.pos]}`), el('span', 'right', money(p.cost)));
    b.type = 'button';
    b.addEventListener('click', () => replacePlayer(p));
    return b;
  }) : [el('p', '', 'No player found in this position.')]));
}
$('editIn').addEventListener('input', searchIn);
$('editOut').addEventListener('change', searchIn);
$('editIn').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('editFound').querySelector('button')?.click(); }
  if (e.key === 'Escape') { $('editIn').value = ''; searchIn(); }
});

// ---------------- Matchs : résultats et programme ----------------
let shownWeek = 1;

function drawMatches() {
  const list = league.fixtures.filter((f) => f.week === shownWeek).sort((a, b) => (a.kickoff || '').localeCompare(b.kickoff || ''));
  const done = list.filter((f) => f.finished).length;
  $('weekName').textContent = `Gameweek ${shownWeek}`;
  $('weekPrev').disabled = shownWeek <= 1;
  $('weekNext').disabled = shownWeek >= league.lastWeek;
  const rows = [el('p', '', !list.length ? 'No match this week.' : done === list.length ? 'Final results' : done ? `${done} of ${list.length} matches played` : 'Matches to come')];
  let day = null;
  for (const f of list) {
    const when = f.kickoff && new Date(f.kickoff);
    const label = when ? when.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Date to be confirmed';
    if (label !== day) rows.push(el('h3', '', day = label));
    const live = f.started && !f.finished;
    const scored = (f.finished || live) && f.homeGoals != null;
    const middle = scored ? `${f.homeGoals} – ${f.awayGoals}` : when ? when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '–';
    const side = (id, wins, away) => el('span', `${away ? 'guest' : 'host'}${wins ? ' win' : ''}`, league.teams[id].name);
    rows.push(el('div', 'match-row',
      side(f.home, f.finished && f.homeGoals > f.awayGoals),
      el('span', scored ? 'score' : 'time', middle, live ? el('small', '', 'Live') : null),
      side(f.away, f.finished && f.awayGoals > f.homeGoals, true)));
  }
  $('matchList').replaceChildren(...rows);
  $('matches').hidden = false;
}

// Au départ : la journée en cours si elle n'est pas finie, sinon la prochaine
function startWeek() {
  const current = league.fixtures.filter((f) => f.week === league.last);
  return current.some((f) => !f.finished) ? league.last : league.next.week;
}
$('weekPrev').addEventListener('click', () => { shownWeek--; drawMatches(); });
$('weekNext').addEventListener('click', () => { shownWeek++; drawMatches(); });

// ---------------- Calcul ----------------
async function compute(find = false) {
  const id = ++run;
  const kind = mode(), n = weekCount();
  $('mine').hidden = kind !== 'mine';
  $('build').hidden = kind !== 'build';
  // On cherche les 20 équipes quand l'utilisateur a fini de choisir, pas à chaque clic
  if (kind === 'build' && !find) {
    $('title').textContent = 'Build around your picks';
    $('result').hidden = true;
    drawChips();
    return status('Choose as many players as you like. The app completes the squad with the best players for your budget, in 20 different teams, from the strongest to the weakest.');
  }
  if (kind === 'mine' && !myTeam) {
    $('title').textContent = 'Improve your team';
    $('result').hidden = true;
    return status('Enter your team ID to see your best lineup, your captain and the transfers to make.');
  }
  $('result').classList.add('busy');
  $('find').disabled = true;
  status('Finding the best team.');
  try {
    const { week } = league.next;
    const weeks = Array.from({ length: n }, (_, i) => week + i).filter((w) => w <= league.lastWeek);
    const players = projectAll(league.players, Object.keys(league.teams).map(Number), league.fixtures, weeks);
    let result;
    if (kind === 'best') {
      const { squad } = await bestSquad(players);
      result = { squad, transfers: [], budget: 1000 };
    } else if (kind === 'build') {
      if (!(budget() >= 700 && budget() <= 1200)) throw new Error('Choose a budget between £70m and £120m.');
      const must = chosen.map((p) => p.id);
      let squads;
      try {
        squads = await manySquads(players, { budget: budget(), must, focus: document.querySelector('[name=focus]:checked').value, variety: document.querySelector('[name=variety]:checked').value, onProgress: (k) => id === run && status(`${k} of 20 teams found.`) });
      } catch (err) {
        if (!err.impossible) throw err;
        throw new Error(`Your picks leave too little money for the other ${plural(15 - must.length, 'player')}. Remove an expensive player or raise the budget.`);
      }
      const teams = squads.map((squad) => ({ squad, total: planTotal(squad, weeks) })).sort((a, b) => b.total - a.total);
      result = { teams, index: 0, squad: teams[0].squad, transfers: [], budget: budget() };
    } else {
      // Les chips se décident sur 5 semaines au moins, même si on regarde plus court
      const ahead = Array.from({ length: Math.max(n, 5) }, (_, i) => week + i).filter((w) => w <= league.lastWeek);
      const pool = projectAll(league.players, Object.keys(league.teams).map(Number), league.fixtures, ahead);
      const current = pool.filter((p) => myTeam.squad.includes(p.id));
      const budget = myTeam.bank + current.reduce((s, p) => s + p.cost, 0);
      const chips = openChips(league.chips, myTeam.used, ahead);
      for (const key of Object.keys(plan)) if (!chips.some((c) => c.key === key)) delete plan[key];
      status(`Planning ${plural(ahead.length, 'gameweek')}. This can take a few seconds.`);
      await new Promise((r) => setTimeout(r, 30)); // laisse la page afficher le message
      const out = await planTeam(pool, { squad: current, budget, transfers: Number($('transfers').value), weeks: ahead, plan, chips });
      // On décide toujours sur 5 semaines, même si on en montre moins. Un chip prévu reste visible.
      const shown = Object.keys(plan).length ? ahead : weeks;
      const views = out.views.slice(0, shown.length);
      if (shown.length < ahead.length) out.without = shown.reduce((s, w) => s + planTotal(current, [w]), 0);
      result = { ...out, views, ...views[0], pool, budget, planWeeks: shown };
    }
    if (id !== run) return;
    view = { week, chip: null, lineup: result.lineup || bestLineup(result.squad), ...result, mode: kind };
    $('title').textContent = kind === 'best' ? `Best squad for gameweek ${week}` : kind === 'mine' ? myTeam.name : `${plural(result.teams.length, 'team')} ${chosen.length ? 'around your picks' : 'to choose from'}`;
    draw();
    const span = weeks.length === 1 ? `gameweek ${week}` : `gameweeks ${week} to ${weeks.at(-1)}`;
    status(kind === 'best'
      ? `The strongest 15 players for £100m over ${span}. The number on each shirt is the expected points for gameweek ${week}. Click a shirt to see why.`
      : kind === 'build' ? `The big number is the expected points over ${span}, with the best captain each week. ${{ little: 'Only a few players change from team to team.', lot: 'A player appears in 5 teams at most.', all: 'No player appears twice, so the last teams are weaker, and there can be fewer than 20.' }[document.querySelector('[name=variety]:checked').value]}${chosen.length ? ' Your picks are in every team.' : ''} Under each team: the best starters that team 1 does not have.`
      : `${myTeam.manager ? `${myTeam.manager}'s team as of the last deadline` : 'Your team'}, planned for gameweeks ${view.planWeeks[0]} to ${view.planWeeks.at(-1)}. Click a gameweek to see its lineup. Prices are today's, so the money you get for a player can be slightly lower.`);
  } catch (err) {
    console.error(err);
    if (id === run) { status(err.message, true); $('result').hidden = true; }
  } finally {
    if (id === run) { $('result').classList.remove('busy'); $('find').disabled = false; }
  }
}

document.querySelectorAll('[name=mode], [name=weeks]').forEach((r) => r.addEventListener('change', () => compute(r.name === 'weeks' && view?.mode === 'build' && !$('result').hidden)));
$('transfers').addEventListener('change', () => myTeam && compute());
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (mode() === 'build') return compute(true);
  if (mode() !== 'mine') return;
  const id = ($('teamId').value.match(/entry\/(\d+)/) || $('teamId').value.match(/^\s*(\d+)\s*$/))?.[1];
  if (!id) return status('A team ID is a number, for example 1234567.', true);
  const button = $('mine').querySelector('.primary');
  button.disabled = true;
  status('Loading your team.');
  try {
    useTeam(await loadTeam(id, league.last));
    history.replaceState(null, '', location.pathname);
    $('teamId').value = id;
    try { localStorage.setItem('team', id); } catch {}
    await compute();
    checkUrgent();
  } catch (err) {
    status(err.message, true);
  } finally {
    button.disabled = false;
  }
});

// ---------------- Ce que l'IA peut lire et faire ----------------
let cached = null;
let checkUrgent = () => {};
// Prévisions sur 5 journées, toujours les mêmes pour le chat, quels que soient les réglages de la page
const forecast = () => (cached ||= projectAll(league.players, Object.keys(league.teams).map(Number), league.fixtures,
  Array.from({ length: 5 }, (_, i) => league.next.week + i).filter((w) => w <= league.lastWeek)));
// Tout est nommé : avec « Trafford LEE GK £5.2 4.6 », l'IA croyait que Lee était un gardien à 5,2 points
const ROLE = { 1: 'goalkeeper', 2: 'defender', 3: 'midfielder', 4: 'forward' };
const brief = (p) => `${p.name} (${ROLE[p.pos]}, plays for ${league.teams[p.team].name}, price £${p.cost / 10}m, expects ${one(p.next)} points)`;
const pressed = (name, value) => { const r = document.querySelector(`[name=${name}][value="${value}"]`); if (r) r.checked = true; };

function describeView() {
  if (!view || $('result').hidden) return 'nothing yet';
  const l = view.lineup;
  const lines = [`Screen: ${$('title').textContent}. GW${view.week}: ${one(l.total)} expected points, ${l.formation}, captain ${l.captain.name}, vice ${l.vice.name}.`,
    `STARTERS (11): ${l.eleven.map(brief).join('; ')}.`, `BENCH (4): ${l.bench.map(brief).join('; ')}.`];
  if (view.mode === 'mine') {
    lines.push(`Plan by week: ${view.views.map((v) => `GW${v.week}: ${v.transfers.map((t) => `${t.out.name} out, ${t.in.name} in (+${one(t.gain)})`).join(', ') || 'no transfer'}, captain ${v.lineup.captain.name}${v.toBench.length ? `, to the bench ${names(v.toBench)}` : ''}`).join('; ')}. Money left: ${money(moneyLeft())}.`);
    lines.push(`Weeks: ${view.views.map((v) => `GW${v.week} ${one(v.lineup.total)}${v.chip ? ` with ${CHIPS[v.chip].name}` : ''}`).join(', ')}.`);
    lines.push(`Chips available: ${view.advice.map((a) => `${CHIPS[a.name].name} (GW${a.start}-${a.stop}${a.planned ? `, planned GW${a.planned}` : a.best ? `, best GW${a.best.week}${a.best.gain != null ? ` +${one(a.best.gain)}` : ''}` : ''})`).join('; ')}.`);
  }
  if (view.mode === 'build') lines.push(`Teams found: ${view.teams.length}, from ${one(view.teams[0].total)} to ${one(view.teams.at(-1).total)} points.`);
  return lines.join('\n');
}

// Envoyé avec chaque question : juste de quoi savoir quel outil appeler. L'équipe, l'IA la demande si elle en a besoin.
function chatState() {
  const shown = !view || $('result').hidden ? 'nothing yet' : { mine: "the plan of the user's team", best: 'the best squad', build: 'the teams built around their picks' }[view.mode];
  return [`Next gameweek: ${league.next.week}, deadline ${$('deadline').textContent.split(': ').slice(1).join(': ')}.`,
    myTeam ? "The user's team is loaded: call get_my_team to read it." : 'The user has not loaded a team yet. To plan it, they open My team and enter their team ID.',
    `On the page now: ${shown}.`].join('\n');
}

// Outil get_my_team : les 15 joueurs, l'argent, les transferts, les blessés, et le plan s'il est affiché
function readMyTeam() {
  if (!myTeam) throw new Error('No team loaded. The user must open My team and enter their team ID first.');
  const own = forecast().filter((p) => myTeam.squad.includes(p.id));
  const planned = view?.mode === 'mine' && !$('result').hidden;
  const hurt = own.filter((p) => p.available < 1).map((p) => `${p.name}: ${p.news || `${Math.round(p.available * 100)}% chance to play`}`);
  return [`Current 15 players: ${own.map(planned ? (p) => p.name : brief).join('; ')}.`,
    `Money in the bank: ${money(myTeam.bank)}. Free transfers: ${$('transfers').value}.`,
    `Injured or doubtful: ${hurt.join('; ') || 'nobody'}.`,
    `Chips already played: ${myTeam.used.map((u) => `${CHIPS[u.name]?.name || u.name} GW${u.week}`).join(', ') || 'none'}.`,
    ...(planned ? ['PLAN ON THE PAGE (suggested transfers included):', describeView()] : [])].join('\n');
}

// Lance un calcul comme si l'utilisateur avait cliqué, puis rend ce que la page affiche
async function drive(find) {
  await compute(find);
  if ($('status').classList.contains('error')) throw new Error($('status').textContent);
  return describeView();
}
// Noms des chips dans l'application officielle en espagnol
const CHIP_ES = { freehit: 'Free Hit', bboost: 'Banco Potenciado', '3xc': 'Triple Capitán', wildcard: 'Comodín' };
const chipName = (c) => say(CHIPS[c].name, CHIPS[c].name, CHIP_ES[c]);
const cambios = (n) => `${n} cambio${n === 1 ? '' : 's'}`;

// La phrase exacte montrée avant chaque changement. Elle vient du code, pas de l'IA.
const confirms = {
  plan_team({ transfers, chips = [] }) {
    if (!myTeam) throw new Error('No team loaded. The user must open My team and enter their team ID first.');
    const names = chips.filter((c) => CHIPS[c]).map(chipName);
    const count = transfers >= 1 && transfers <= 5 ? Math.round(transfers) : Number($('transfers').value);
    const list = names.join(' + ');
    return say(`Plan your team again with ${plural(count, 'transfer')} and ${list || 'no chip'}? This replaces the plan on the page.`,
      `N3awed el plan mta3 équiptek b ${count} transfer${count > 1 ? 's' : ''} w ${list || 'bla chip'}? El plan elli fel page yetbaddel.`,
      `¿Vuelvo a planificar tu equipo con ${cambios(count)} y ${list || 'sin chip'}? Sustituye el plan de la página.`);
  },
  build_teams({ must_have = [], budget: pounds, focus }) {
    const names = must_have.slice(0, 15).map((n) => findPlayer(n, league.players, league.teams)?.name || `${n} (not found)`);
    const goal = { danger: 'the most danger', safe: 'the safest choice' }[focus] || 'the most points';
    const tn = { danger: 'akther khoutoura', safe: 'a9all mojazfa' }[focus] || 'akther points';
    return say(`Build teams ${names.length ? `around ${names.join(', ')}` : 'without fixed players'}, for £${pounds || $('budget').value}m and ${goal}? This replaces the picks on the page.`,
      `Na3mellek équipes ${names.length ? `b ${names.join(', ')}` : 'bla joueurs m7addin'}, b £${pounds || $('budget').value}m, w nlawwej 3la ${tn}? El ekhtiyarat elli fel page yetbadlou.`,
      `¿Creo equipos ${names.length ? `con ${names.join(', ')}` : 'sin jugadores fijos'}, por ${pounds || $('budget').value} millones, buscando ${{ danger: 'el mayor peligro', safe: 'la opción más segura' }[focus] || 'más puntos'}? Sustituye tu selección de la página.`);
  },
};

// Ce qui ne peut pas attendre. Des règles simples, vérifiées par l'app à chaque chargement d'équipe.
function urgentThings() {
  if (!myTeam) return [];
  const list = [];
  const { week, deadline } = league.next;
  const hours = (Date.parse(deadline) - Date.now()) / 36e5;
  const own = forecast().filter((p) => myTeam.squad.includes(p.id));
  const replan = (extra = []) => () => commands.planTeam({ transfers: Number($('transfers').value), chips: [...new Set([...Object.keys(plan).map((k) => k.split('-')[0]), ...extra])] });
  const done = () => say('Done. The new plan is on the page. The official game does not change until you do it there.', 'Sayee. El plan ejdid fel page. El jeu el rasmi ma yetbaddel ken ki ta3melha enti ghadika.', 'Hecho. El nuevo plan está en la página. En el juego oficial no cambia nada hasta que lo hagas tú.');
  const yes = say('OK, plan it', 'Ey, a3melha', 'OK, planifícalo');
  if (hours > 0 && hours < 24) list.push({ id: `deadline-${week}`, text: say(`The gameweek ${week} deadline is in ${hours < 1 ? 'less than an hour' : plural(Math.floor(hours), 'hour')}. Save your team in the official game.`, `El deadline mta3 journée ${week} ba3d ${hours < 1 ? 'a9all men sa3a' : `${Math.floor(hours)} sa3at`}. Sajjel équiptek fel jeu el rasmi.`, `El plazo de la jornada ${week} acaba en ${hours < 1 ? 'menos de una hora' : `${Math.floor(hours)} hora${Math.floor(hours) === 1 ? '' : 's'}`}. Guarda tu equipo en el juego oficial.`) });
  const hurt = own.filter((p) => p.available < 1);
  if (hurt.length) {
    list.push({
      id: `hurt-${hurt.map((p) => p.id).join('-')}`, yes, action: replan(), done,
      text: ((who) => say(`${who}. Shall I look for the best transfers now?`, `${who}. T7eb nlawwejlek 3la a7sen transfers tawa?`, `${who}. ¿Busco ahora los mejores cambios?`))(hurt.map((p) => `${p.name}: ${p.news || `${Math.round(p.available * 100)}% chance to play`}`).join('. ')),
    });
  }
  const ahead = [week];
  for (const c of openChips(league.chips, myTeam.used, ahead).filter((x) => x.stop === week && !(x.key in plan))) {
    if (c.name === 'wildcard') { list.push({ id: `chip-${c.key}`, text: say(`Your Wildcard is lost after gameweek ${week}.`, `El Wildcard mte3ek yetna7a ba3d journée ${week}.`, `Pierdes tu Comodín después de la jornada ${week}.`) }); continue; }
    list.push({ id: `chip-${c.key}`, yes, action: replan([c.name]), done, text: say(`Your ${CHIPS[c.name].name} is lost after gameweek ${week}. Shall I plan it for gameweek ${week}?`, `El ${CHIPS[c.name].name} mte3ek yetna7a ba3d journée ${week}. T7eb n7ottou fel journée ${week}?`, `Pierdes tu ${chipName(c.name)} después de la jornada ${week}. ¿Lo planifico para la jornada ${week}?`) });
  }
  return list;
}

const commands = {
  async planTeam({ transfers, chips = [] }) {
    if (!myTeam) throw new Error('No team loaded. The user must open My team and enter their team ID first.');
    pressed('mode', 'mine');
    if (transfers >= 1 && transfers <= 5) $('transfers').value = Math.round(transfers);
    const ahead = Array.from({ length: 5 }, (_, i) => league.next.week + i).filter((w) => w <= league.lastWeek);
    const open = openChips(league.chips, myTeam.used, ahead);
    const missing = [];
    plan = {};
    for (const name of chips) {
      const c = open.find((x) => x.name === name);
      if (c) plan[c.key] = 0; else missing.push(CHIPS[name]?.name || name);
    }
    savePlan();
    const result = await drive();
    return missing.length ? `Not available in the next 5 gameweeks: ${missing.join(', ')}.\n${result}` : result;
  },
  async buildTeams({ ids, budget: pounds, focus, variety }) {
    const picks = [];
    for (const id of new Set(ids)) {
      const p = league.players.find((x) => x.id === id);
      const problem = cannotAdd(p, picks, { positions: POSITIONS, clubs: league.teams });
      if (problem) throw new Error(problem);
      picks.push(p);
    }
    chosen = picks;
    savePicks();
    if (pounds) $('budget').value = pounds;
    if (focus) pressed('focus', focus);
    if (variety) pressed('variety', variety);
    pressed('mode', 'build');
    return drive(true);
  },
};

async function start() {
  try {
    league = await loadLeague();
    const when = new Date(league.next.deadline).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    $('deadline').textContent = `Gameweek ${league.next.week} deadline: ${when}, your time`;
    try { $('teamId').value = localStorage.getItem('team') || ''; } catch {}
    $('form').hidden = false;
    try {
      const ids = JSON.parse(localStorage.getItem('picks') || '[]');
      chosen = league.players.filter((p) => p.selectable && ids.includes(p.id));
    } catch {}
    shownWeek = startWeek();
    drawMatches();
    try { plan = JSON.parse(localStorage.getItem('plan') || '{}') || {}; } catch {}
    const params = new URLSearchParams(location.search);
    const linked = teamFromUrl(params, league.players);
    if (linked) {
      document.querySelector('[name=mode][value=mine]').checked = true;
      if (/^[1-5]$/.test(params.get('transfers') || '')) $('transfers').value = params.get('transfers');
      useTeam(linked);
    }
    const coach = startChat({ tools: makeTools({ league, forecast, readMyTeam, describeView, ...commands }), confirms, getState: chatState });
    checkUrgent = () => coach.alerts(urgentThings());
    await compute();
    checkUrgent();
  } catch (err) {
    console.error(err);
    $('title').textContent = 'FPL data is not available';
    status(err.message, true);
  }
}
start();
