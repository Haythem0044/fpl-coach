import { defaultChips } from './planner.js';

// Données officielles de Fantasy Premier League, mises dans un format simple.
// Le navigateur ne peut pas appeler FPL directement (CORS) : /fpl/... passe par notre serveur.
async function get(path, notFound) {
  let res;
  try { res = await fetch(`/fpl/${path}`); } catch { throw new Error('Could not connect. Check your internet connection and try again.'); }
  if (res.status === 404) throw new Error(notFound || 'FPL did not find this page.');
  if (res.status === 503) throw new Error('FPL is updating its scores. Try again in a few minutes.');
  if (!res.ok) throw new Error(`FPL answered ${res.status}. Try again later.`);
  return res.json();
}

const num = (v) => Number(v) || 0;

// « Knee injury - Expected back 3 Jan » ou « Suspended until 9 Jan » : la date de retour, sinon null
export function returnDate(news, now = new Date()) {
  const m = /(?:back|until)\s+(\d{1,2})\s+([A-Z][a-z]{2})/.exec(news || '');
  const month = m && ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(m[2]);
  if (!m || month < 0) return null;
  const year = now.getUTCFullYear() + (month - now.getUTCMonth() < -6 ? 1 : month - now.getUTCMonth() > 6 ? -1 : 0);
  return Date.UTC(year, month, Number(m[1]));
}

export function normalizePlayer(e) {
  const chance = e.chance_of_playing_next_round;
  return {
    id: num(e.id), name: e.web_name, fullName: `${e.first_name} ${e.second_name}`, team: num(e.team), pos: num(e.element_type),
    cost: num(e.now_cost), total: num(e.total_points), form: num(e.form), selected: num(e.selected_by_percent),
    minutes: num(e.minutes), starts: num(e.starts), xg: num(e.expected_goals), xa: num(e.expected_assists), bonus: num(e.bonus),
    saves: num(e.saves), defensive: num(e.defensive_contribution), yellows: num(e.yellow_cards),
    // u = parti du club, n = pas disponible pour ce match
    available: ['u', 'n'].includes(e.status) ? 0 : chance == null || chance === '' || chance === 'None' ? 1 : num(chance) / 100,
    selectable: e.status !== 'u' && e.can_select !== false && e.removed !== true,
    news: e.news || '', back: returnDate(e.news),
  };
}

export const normalizeFixture = (f) => ({
  week: f.event, home: num(f.team_h), away: num(f.team_a), kickoff: f.kickoff_time,
  homeGoals: f.team_h_score, awayGoals: f.team_a_score, finished: !!(f.finished || f.finished_provisional), started: !!f.started,
});

// Qui a joué pendant les 3 dernières journées terminées ? Une demande par journée.
async function addLastGames(players, fixtures) {
  const weeks = [...new Set(fixtures.map((f) => f.week).filter(Boolean))]
    .filter((w) => fixtures.filter((f) => f.week === w).every((f) => f.finished))
    .sort((a, b) => a - b).slice(-3);
  let lives;
  try { lives = await Promise.all(weeks.map((w) => get(`event/${w}/live/`))); } catch { return; } // sans elles, la forme suffit
  const stats = lives.map((l) => new Map(l.elements.map((e) => [e.id, e.stats])));
  if (!stats.length || stats.some((m) => ![...m.values()].some((x) => num(x.minutes) > 0))) return; // réponse vide : on n'y croit pas
  for (const p of players) {
    const games = fixtures.filter((f) => weeks.includes(f.week) && (f.home === p.team || f.away === p.team)).length;
    const sum = (k) => stats.reduce((s, m) => s + num(m.get(p.id)?.[k]), 0);
    p.last = { games, starts: sum('starts'), minutes: sum('minutes') };
  }
}

export async function loadLeague() {
  const [main, fixtures] = await Promise.all([get('bootstrap-static/'), get('fixtures/')]);
  const next = main.events.find((e) => e.is_next);
  if (!next) throw new Error('The season is over. FPL Coach will be back for the first gameweek.');
  const players = main.elements.filter((e) => num(e.element_type) <= 4).map(normalizePlayer);
  const games = fixtures.map(normalizeFixture);
  await addLastGames(players, games);
  return {
    players,
    teams: Object.fromEntries(main.teams.map((t) => [t.id, { id: t.id, name: t.name, short: t.short_name }])),
    fixtures: games,
    next: { week: next.id, deadline: next.deadline_time },
    last: main.events.filter((e) => e.is_current || e.finished).at(-1)?.id || null,
    lastWeek: main.events.at(-1).id,
    chips: main.chips?.length ? main.chips.map((c) => ({ name: c.name, start: c.start_event, stop: c.stop_event })) : defaultChips(),
  };
}

// L'équipe d'un joueur FPL est publique seulement après la date limite d'une journée
export async function loadTeam(id, week) {
  const missing = 'No FPL team with that ID. Check the number.';
  const entry = await get(`entry/${id}/`, missing);
  if (!week) throw new Error('Teams become public after the first deadline. Come back then.');
  const history = await get(`entry/${id}/history/`, missing);
  let picks = await get(`entry/${id}/event/${week}/picks/`, 'This team did not play the last gameweek.');
  // Free Hit : l'équipe ne dure qu'une journée, la vraie est celle d'avant
  if (picks.active_chip === 'freehit' && week > 1) {
    const bank = picks.entry_history.bank;
    picks = await get(`entry/${id}/event/${week - 1}/picks/`, 'This team did not play the gameweek before its Free Hit.');
    picks.entry_history.bank = Math.min(bank, picks.entry_history.bank);
  }
  return {
    id, name: entry.name, manager: `${entry.player_first_name} ${entry.player_last_name}`, points: entry.summary_overall_points,
    bank: num(picks.entry_history.bank), squad: picks.picks.map((p) => p.element),
    used: (history.chips || []).map((c) => ({ name: c.name, week: c.event })),
  };
}

// Équipe donnée dans l'adresse : ?squad=1,2,...&bank=5&transfers=2&used=bboost:16,3xc:17
export function teamFromUrl(params, players) {
  const ids = (params.get('squad') || '').split(',').map(Number).filter((id) => players.some((p) => p.id === id));
  if (new Set(ids).size !== 15) return null;
  return {
    id: null, name: 'My team', manager: null, bank: num(params.get('bank')), squad: ids,
    used: (params.get('used') || '').split(',').map((x) => x.split(':')).filter((x) => x[1]).map(([name, week]) => ({ name, week: num(week) })),
  };
}
