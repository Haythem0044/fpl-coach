// L'examen : on remonte le temps. Pour chaque journée passée, on prédit avec les données d'AVANT,
// puis on compare avec les vrais points. On compare aussi avec deux méthodes simples.
//   npm run exam              saison 2025/26
//   npm run exam 2026-27      saison en cours
// Données : github.com/vaastav/Fantasy-Premier-League (téléchargées une fois dans exam/data)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { projectAll } from '../public/js/projection.js';

const season = process.argv[2] || '2025-26';
const FIRST_WEEK = 6; // avant, il n'y a pas assez de matchs pour prédire

async function csv(name) {
  const file = new URL(`data/${season}-${name.replace('/', '-')}`, import.meta.url);
  if (!existsSync(file)) {
    console.log(`Downloading ${season}/${name}`);
    const res = await fetch(`https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data/${season}/${name}`);
    if (!res.ok) throw new Error(`${name}: GitHub answered ${res.status}`);
    mkdirSync(new URL('data/', import.meta.url), { recursive: true });
    writeFileSync(file, await res.text());
  }
  const [head, ...rows] = parse(readFileSync(file, 'utf8'));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

function parse(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  return rows;
}

const [history, teams, fixtures] = [await csv('gws/merged_gw.csv'), await csv('teams.csv'), await csv('fixtures.csv')];
const teamId = Object.fromEntries(teams.map((t) => [t.name, Number(t.id)]));
const POS = { GK: 1, GKP: 1, DEF: 2, MID: 3, FWD: 4 };
const STATS = { minutes: 'minutes', starts: 'starts', xg: 'expected_goals', xa: 'expected_assists', bonus: 'bonus', saves: 'saves', defensive: 'defensive_contribution', yellows: 'yellow_cards', total: 'total_points' };
const lastWeek = Math.max(...history.map((r) => Number(r.GW) || 0));

const METHODS = { points: 'FPL Coach', form: 'Form only', average: 'Points per game only' };
const score = Object.fromEntries(Object.keys(METHODS).map((k) => [k, { top: 0, captain: 0 }]));
let weeks = 0;

for (let week = FIRST_WEEK; week <= lastWeek; week++) {
  const now = history.filter((r) => Number(r.GW) === week);
  if (!now.length) continue;
  const start = Math.min(...now.map((r) => Date.parse(r.kickoff_time)));
  const players = new Map();
  for (const r of history) {
    const w = Number(r.GW), pos = POS[r.position];
    if (!pos || w > week) continue;
    let p = players.get(r.element);
    if (!p) players.set(r.element, p = { id: Number(r.element), pos, available: 1, played: 0, recent: [], lastMinutes: 0, real: null, ...Object.fromEntries(Object.keys(STATS).map((k) => [k, 0])) });
    p.team = teamId[r.team];
    if (w === week) { p.real = (p.real || 0) + Number(r.total_points); continue; }
    for (const [k, name] of Object.entries(STATS)) p[k] += Number(r[name]) || 0;
    if (Number(r.minutes) > 0) p.played++;
    if (w >= week - 3) p.lastMinutes += Number(r.minutes);
    if (start - Date.parse(r.kickoff_time) <= 30 * 864e5) p.recent.push(Number(r.total_points));
  }
  const list = [...players.values()].filter((p) => p.real != null && p.team);
  // Les 3 dernières journées, comme dans l'application
  for (const p of list) {
    const rows = history.filter((r) => r.element === String(p.id) && Number(r.GW) < week && Number(r.GW) >= week - 3);
    const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    p.last = { games: rows.length, starts: sum('starts'), minutes: sum('minutes') };
  }
  for (const p of list) {
    p.form = p.recent.length ? p.recent.reduce((a, b) => a + b, 0) / p.recent.length : 0;
    p.average = p.played ? p.total / p.played : 0;
  }
  const games = fixtures.filter((f) => f.event).map((f) => ({
    week: Number(f.event), home: Number(f.team_h), away: Number(f.team_a),
    homeGoals: f.team_h_score === '' ? null : Number(f.team_h_score), awayGoals: Number(f.team_a_score), finished: Number(f.event) < week,
  }));
  // Seulement les joueurs qui ont joué récemment : les mêmes pour les trois méthodes
  const ready = projectAll(list, teams.map((t) => Number(t.id)), games, [week]).filter((p) => p.lastMinutes > 0);
  for (const k of Object.keys(METHODS)) {
    const best = [...ready].sort((a, b) => b[k] - a[k]);
    score[k].top += best.slice(0, 20).reduce((s, p) => s + p.real, 0) / 20;
    score[k].captain += best[0].real;
  }
  weeks++;
}

console.log(`\nSeason ${season}, gameweeks ${FIRST_WEEK} to ${lastWeek}\n`);
console.log('Method                 Top 20 players, real points each   Captain, real points');
for (const [k, name] of Object.entries(METHODS)) {
  console.log(`${name.padEnd(23)}${(score[k].top / weeks).toFixed(2).padEnd(35)}${(score[k].captain / weeks).toFixed(2)}`);
}
console.log('');
