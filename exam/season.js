// Deuxième examen : on joue une saison entière avec le plan semaine par semaine.
// Chaque semaine : plan sur 5 journées avec les données d'AVANT, on fait seulement les transferts de cette semaine,
// puis on compte les vrais points (capitaine doublé, remplaçants automatiques).
//   npm run exam:season            saison 2025/26, à partir de la journée 6
//   npm run exam:season 2024-25 12
// Limites : pas de chips, pas de blessures connues à l'avance, prix de vente = prix du jour.
import { reader } from './csv.js';
import { projectAll } from '../public/js/projection.js';
import { bestLineup, bestSquad } from '../public/js/optimizer.js';
import { planSeason } from '../public/js/season.js';

const season = process.argv[2] || '2025-26', FIRST = Number(process.argv[3] || 6);
const csv = reader(season);
const [raw, teams, fixtures] = [await csv('gws/merged_gw.csv'), await csv('teams.csv'), (await csv('fixtures.csv')).filter((f) => f.event)];
const history = raw.map((r) => ({ ...r, GW: Number(r.GW) }));
const teamId = Object.fromEntries(teams.map((t) => [t.name, Number(t.id)]));
const POS = { GK: 1, GKP: 1, DEF: 2, MID: 3, FWD: 4 };
const STATS = { minutes: 'minutes', starts: 'starts', xg: 'expected_goals', xa: 'expected_assists', bonus: 'bonus', saves: 'saves', defensive: 'defensive_contribution', yellows: 'yellow_cards', total: 'total_points' };
const LAST = Math.max(...history.map((r) => r.GW));
const next5 = (w) => Array.from({ length: 5 }, (_, i) => w + i).filter((x) => x <= 38);

// Ce que l'application aurait vu avant cette journée
function before(week) {
  const players = new Map();
  const start = Math.min(...history.filter((r) => r.GW === week).map((r) => Date.parse(r.kickoff_time)));
  for (const r of history) {
    if (!POS[r.position] || r.GW > week) continue;
    let p = players.get(r.element);
    if (!p) players.set(r.element, p = { id: Number(r.element), name: r.name, pos: POS[r.position], available: 1, selectable: true, recent: [], last: { games: 0, starts: 0, minutes: 0 }, ...Object.fromEntries(Object.keys(STATS).map((k) => [k, 0])) });
    p.team = teamId[r.team]; p.cost = Number(r.value);
    if (r.GW === week) continue;
    for (const [k, name] of Object.entries(STATS)) p[k] += Number(r[name]) || 0;
    if (r.GW >= week - 3) { p.last.games++; p.last.starts += Number(r.starts) || 0; p.last.minutes += Number(r.minutes) || 0; }
    if (start - Date.parse(r.kickoff_time) <= 30 * 864e5) p.recent.push(Number(r.total_points));
  }
  const list = [...players.values()].filter((p) => p.team);
  for (const p of list) p.form = p.recent.length ? p.recent.reduce((a, b) => a + b, 0) / p.recent.length : 0;
  const games = fixtures.map((f) => ({ week: Number(f.event), home: Number(f.team_h), away: Number(f.team_a), homeGoals: Number(f.event) < week ? Number(f.team_h_score) : null, awayGoals: Number(f.team_a_score), finished: Number(f.event) < week }));
  return projectAll(list, teams.map((t) => Number(t.id)), games, next5(week));
}

// Les vrais points de l'équipe
function played(squad, week) {
  const real = new Map();
  for (const r of history.filter((x) => x.GW === week)) {
    const x = real.get(Number(r.element)) || { points: 0, minutes: 0 };
    real.set(Number(r.element), { points: x.points + Number(r.total_points), minutes: x.minutes + Number(r.minutes) });
  }
  const of = (p) => real.get(p.id) || { points: 0, minutes: 0 };
  const line = bestLineup(squad.map((p) => ({ ...p, next: p.games.filter((g) => g.fixture.week === week).reduce((s, g) => s + g.total, 0) })));
  let on = [...line.eleven];
  const least = { 2: 3, 3: 2, 4: 1 };
  for (const sub of line.bench.filter((p) => of(p).minutes)) {
    const out = on.find((p) => !of(p).minutes && (sub.pos === 1 || p.pos === 1 ? p.pos === sub.pos : p.pos === sub.pos || on.filter((q) => q.pos === p.pos).length > least[p.pos]));
    if (out) on = on.map((p) => (p === out ? sub : p));
  }
  const captain = of(line.captain).minutes ? line.captain : line.vice;
  return on.reduce((s, p) => s + of(p).points, 0) + of(captain).points;
}

const change = {
  'Never change': async (_, squad) => squad,
  'One plan for 5 weeks': async (players, squad, budget, free) => {
    const keep = squad.map((p) => p.id);
    const now = await bestSquad(players, { keep, transfers: free, budget }), same = await bestSquad(players, { keep, transfers: 0, budget });
    return now.value - same.value < 0.3 ? squad : now.squad;
  },
  'Week by week': async (players, squad, budget, free, week) => (await planSeason(players, { squad, budget, free, weeks: next5(week) }))[0].squad,
};
const worlds = new Map();
for (let w = FIRST; w <= LAST; w++) worlds.set(w, before(w));
console.log(`\nSeason ${season}, gameweeks ${FIRST} to ${LAST}\n\nMethod                 Points per week   Transfers`);
for (const [name, method] of Object.entries(change)) {
  let ids = null, bank = 0, free = 1, total = 0, moves = 0;
  for (const [week, players] of worlds) {
    let squad;
    if (!ids) {
      ({ squad } = await bestSquad(players));
      bank = 1000 - squad.reduce((s, p) => s + p.cost, 0);
    } else {
      const now = players.filter((p) => ids.includes(p.id));
      const budget = bank + now.reduce((s, p) => s + p.cost, 0);
      squad = await method(players, now, budget, free, week);
      const n = squad.filter((p) => !ids.includes(p.id)).length;
      moves += n; free = Math.min(5, free - n + 1);
      bank = budget - squad.reduce((s, p) => s + p.cost, 0);
    }
    ids = squad.map((p) => p.id);
    total += played(squad, week);
  }
  console.log(`${name.padEnd(23)}${(total / worlds.size).toFixed(1).padEnd(18)}${moves}`);
}
console.log('');
