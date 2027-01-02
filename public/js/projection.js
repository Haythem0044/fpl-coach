// Combien de points un joueur va-t-il marquer ? On additionne ce que chaque action rapporte,
// multiplié par la chance qu'elle arrive. Pas d'IA ici : des moyennes, un adversaire, des probabilités.

// Points du règlement FPL, par poste : 1 = gardien, 2 = défenseur, 3 = milieu, 4 = attaquant
export const RULES = {
  goal: { 1: 10, 2: 6, 3: 5, 4: 4 },
  cleanSheet: { 1: 4, 2: 4, 3: 1, 4: 0 },
  assist: 3,
  defensive: { 2: 10, 3: 12, 4: 12 }, // actions défensives à atteindre pour gagner 2 points
};

// Équipes : force d'attaque et de défense, calculées avec les scores déjà joués.
// 1 = moyenne ; 1,2 en attaque = marque 20 % de plus que la moyenne.
const PRIOR_GAMES = 6; // au début de saison, on ne croit pas trop les premiers résultats
const HOME = 1.12;     // avantage de jouer à domicile

export function teamStrength(teamIds, fixtures) {
  const t = Object.fromEntries(teamIds.map((id) => [id, { games: 0, scored: 0, conceded: 0 }]));
  let goals = 0, games = 0;
  for (const f of fixtures) {
    if (!f.finished || f.homeGoals == null) continue;
    const h = t[f.home], a = t[f.away];
    if (!h || !a) continue;
    h.games++; a.games++; games += 2;
    h.scored += f.homeGoals; h.conceded += f.awayGoals;
    a.scored += f.awayGoals; a.conceded += f.homeGoals;
    goals += f.homeGoals + f.awayGoals;
  }
  const average = games ? goals / games : 1.4; // buts par équipe et par match
  const rate = (sum, n) => (sum + PRIOR_GAMES * average) / ((n + PRIOR_GAMES) * average);
  for (const x of Object.values(t)) { x.attack = rate(x.scored, x.games); x.defence = rate(x.conceded, x.games); }
  return { teams: t, average };
}

// Loi de Poisson : chance d'avoir au moins n événements quand la moyenne est m
function atLeast(n, m) {
  let p = Math.exp(-m), sum = 0;
  for (let k = 0; k < n; k++) { sum += p; p *= m / (k + 1); }
  return Math.max(0, 1 - sum);
}

// Moyenne par 90 minutes. Un joueur qui a peu joué est ramené vers la moyenne de son poste :
// un but en 20 minutes ne fait pas de lui un joueur à 4,5 buts par match.
const PRIOR_MINUTES = 500;
const RATES = ['xg', 'xa', 'bonus', 'saves', 'defensive', 'yellows'];
export function positionAverages(players) {
  const out = {};
  for (const pos of [1, 2, 3, 4]) {
    const list = players.filter((p) => p.pos === pos);
    const minutes = list.reduce((s, p) => s + p.minutes, 0) || 1;
    out[pos] = Object.fromEntries(RATES.map((k) => [k, (list.reduce((s, p) => s + p[k], 0) / minutes) * 90]));
  }
  return out;
}

// Réglés avec l'examen (exam/run.js). p.last = les 3 dernières journées ; sans elles, on regarde la forme.
const KEEP = 0.6;
const LAST = 0.5; // poids des derniers matchs face à toute la saison
function playingTime(p, games) {
  if (!games) return { start: 0, share: 0, any: 0 };
  // Un match fictif de 45 minutes évite les certitudes (0 % ou 100 %)
  let start = Math.min(1, (p.starts + 0.3) / (games + 0.6));
  let share = Math.min(1, p.minutes / (games * 90));
  // Les derniers matchs montrent qui a perdu ou gagné sa place
  if (p.last?.games) {
    start = (1 - LAST) * start + LAST * Math.min(1, (p.last.starts + 0.3) / (p.last.games + 0.6));
    share = (1 - LAST) * share + LAST * Math.min(1, p.last.minutes / (p.last.games * 90));
  }
  // Sinon, la forme (moyenne des 30 derniers jours) sert d'indice
  const usual = p.total / games;
  const recent = !p.last?.games && usual > 0.5 && p.form != null ? Math.min(1.25, Math.max(0.5, KEEP + (1 - KEEP) * (p.form / usual))) : 1;
  const s = Math.min(0.97, start * recent), m = Math.min(0.97, share * recent);
  return { start: s, share: m, any: Math.min(1, s + Math.max(0, m - s * 0.9) * 3) };
}

// Chance d'être disponible pour ce match. FPL la donne pour la prochaine journée seulement.
export function availableFor(p, fixture, firstWeek) {
  if (p.available === 1) return 1;
  if (p.back && fixture.kickoff) return Date.parse(fixture.kickoff) >= p.back ? 0.8 : p.available; // un retour peut être retardé
  if (!p.available) return 0;                                                                      // pas de date : on n'y compte pas
  return 1 - (1 - p.available) / 2 ** Math.max(0, fixture.week - firstWeek);                       // petit problème : le risque baisse
}

// Détail des points attendus pour UN match
export function projectFixture(p, fixture, { strength, averages, firstWeek }) {
  const home = fixture.home === p.team;
  const us = strength.teams[p.team], them = strength.teams[home ? fixture.away : fixture.home];
  if (!us || !them) return null;
  const { start, share, any } = playingTime(p, us.games);
  const sel = availableFor(p, fixture, firstWeek);
  const minutes = share * sel;                                  // part d'un match de 90 minutes
  const rate = (k) => (p[k] * 90 + averages[p.pos][k] * PRIOR_MINUTES) / (p.minutes + PRIOR_MINUTES);

  const attack = them.defence * (home ? HOME : 1 / HOME);       // adversaire qui défend mal : plus de buts
  const conceded = strength.average * them.attack * us.defence * (home ? 1 / HOME : HOME);
  const sixty = start * 0.9 * sel;                              // chance de jouer 60 minutes

  const parts = {
    minutes: any * sel + sixty,
    goals: rate('xg') * attack * minutes * RULES.goal[p.pos],
    assists: rate('xa') * attack * minutes * RULES.assist,
    cleanSheet: Math.exp(-conceded) * sixty * RULES.cleanSheet[p.pos],
    defending: RULES.defensive[p.pos] ? 2 * atLeast(RULES.defensive[p.pos], rate('defensive')) * sixty : 0,
    saves: p.pos === 1 ? (rate('saves') / 3) * 0.85 * minutes * (conceded / strength.average) ** 0.5 : 0,
    bonus: rate('bonus') * minutes,
    against: (p.pos <= 2 ? -conceded * 0.38 * minutes : 0) - rate('yellows') * minutes,
  };
  // Danger : buts + passes décisives attendus dans ce match
  const danger = (rate('xg') + rate('xa')) * attack * minutes;
  return { fixture, home, danger, opponent: home ? fixture.away : fixture.home, parts, total: Object.values(parts).reduce((a, b) => a + b, 0) };
}

// Points attendus sur plusieurs journées. Un match double compte deux fois, une journée sans match compte zéro.
export function projectAll(players, teamIds, fixtures, weeks) {
  const context = { strength: teamStrength(teamIds, fixtures), averages: positionAverages(players), firstWeek: weeks[0] };
  const next = fixtures.filter((f) => !f.finished && weeks.includes(f.week));
  return players.map((p) => {
    const games = next.filter((f) => f.home === p.team || f.away === p.team).map((f) => projectFixture(p, f, context)).filter(Boolean);
    const first = games.filter((g) => g.fixture.week === weeks[0]);
    const sum = (list) => list.reduce((s, g) => s + g.total, 0);
    return { ...p, games, next: sum(first), points: sum(games), danger: first.reduce((s, g) => s + g.danger, 0) };
  });
}
