// Les outils que l'IA peut utiliser. Chaque réponse est courte : le quota gratuit compte chaque mot.
const SHORT = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const POS = { GK: 1, DEF: 2, MID: 3, FWD: 4 };
const one = (v) => Math.round(v * 10) / 10;
export const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/gi, 'o').replace(/ß/g, 'ss').toLowerCase();

// Nombre de lettres à changer pour passer d'un mot à l'autre : "halland" -> "haaland" = 1
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

export function findPlayer(name, players, teams) {
  const q = plain(name).trim();
  if (!q) return null;
  const words = q.split(/\s+/);
  const label = (p) => plain(`${p.fullName} ${p.name} ${teams[p.team].name} ${teams[p.team].short}`);
  const best = (list) => list.sort((a, b) => b.total - a.total)[0];
  return best(players.filter((p) => plain(p.name) === q)) || best(players.filter((p) => words.every((w) => label(p).includes(w))))
    || best(players.filter((p) => q.length > 3 && [p.name, ...p.fullName.split(' ')].some((x) => distance(plain(x), q) <= (q.length > 6 ? 2 : 1)))) || null;
}
export function findClub(name, teams) {
  const alias = { 'man united': 'man utd', 'manchester united': 'man utd', 'manchester city': 'man city', tottenham: 'spurs', wolverhampton: 'wolves', 'nottingham forest': "nott'm forest" };
  const q = alias[plain(name).trim()] || plain(name).trim();
  return Object.values(teams).find((t) => plain(t.short) === q || plain(t.name) === q) || Object.values(teams).find((t) => q && plain(t.name).includes(q)) || null;
}

// app = ce que app.js prête aux outils : données, prévisions, et commandes de la page
export function makeTools(app) {
  const { league } = app;
  const club = (id) => league.teams[id].short;
  const versus = (g) => `GW${g.fixture.week} ${g.home ? 'home' : 'away'} against ${club(g.opponent)}: ${one(g.total)} points`;
  const row = (p) => ({ name: p.name, club: league.teams[p.team].name, position: SHORT[p.pos], price_m: p.cost / 10, points_next_week: one(p.next), points_five_weeks: one(p.points), danger: Math.round(p.danger * 100) / 100, ...(p.news ? { news: p.news } : {}) });
  const need = (name) => {
    const p = findPlayer(name, app.forecast(), league.teams);
    if (!p) throw new Error(`No player called ${name}.`);
    return p;
  };

  return {
    get_my_team: () => app.readMyTeam(),
    get_screen: () => app.describeView(),
    find_players({ position, club: clubName, max_price, sort = 'five_weeks' }) {
      const team = clubName ? findClub(clubName, league.teams) : null;
      if (clubName && !team) return { error: `No Premier League club called ${clubName}.` };
      const key = { next_week: (p) => p.next, five_weeks: (p) => p.points, danger: (p) => p.danger, form: (p) => p.form, value: (p) => p.points / p.cost }[sort] || ((p) => p.points);
      return { sorted_by: sort, players: app.forecast()
        .filter((p) => p.selectable && p.available > 0 && (!position || p.pos === POS[position]) && (!team || p.team === team.id) && (!max_price || p.cost <= max_price * 10))
        .sort((a, b) => key(b) - key(a)).slice(0, 8).map(row) };
    },
    player_details({ names = [] }) {
      return names.slice(0, 4).map((name) => {
        const p = findPlayer(name, app.forecast(), league.teams);
        if (!p) return { error: `No player called ${name}.` };
        const n = Math.max(1, p.games.length);
        const parts = Object.fromEntries(Object.keys(p.games[0]?.parts || {}).map((k) => [k, one(p.games.reduce((s, g) => s + g.parts[k], 0) / n)]).filter(([, v]) => v));
        return { ...row(p), total_points: p.total, form: p.form, picked_by_percent: p.selected, chance_to_play: p.available, points_per_match_from: parts, next_matches: p.games.map(versus) };
      });
    },
    matches({ gameweek, club: clubName }) {
      const team = clubName ? findClub(clubName, league.teams) : null;
      if (clubName && !team) return { error: `No Premier League club called ${clubName}.` };
      const list = league.fixtures.filter((f) => f.week && (gameweek ? f.week === gameweek : !team || !f.finished) && (!team || f.home === team.id || f.away === team.id));
      const from = gameweek || team ? list : list.filter((f) => f.week === league.next.week);
      return from.slice(0, 12).map((f) => `GW${f.week} ${league.teams[f.home].name} ${f.homeGoals != null ? `${f.homeGoals}-${f.awayGoals}` : 'v'} ${league.teams[f.away].name}${f.finished ? '' : f.started ? ' (live)' : ` (${new Date(f.kickoff).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})`}`);
    },
    plan_team: (args) => app.planTeam(args),
    build_teams: ({ must_have = [], ...rest }) => app.buildTeams({ ...rest, ids: must_have.slice(0, 15).map((n) => need(n).id) }),
  };
}
