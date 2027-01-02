// Trouve LA meilleure équipe possible, pas seulement une bonne.
// On écrit les règles FPL comme des équations, et HiGHS (un solveur) trouve le maximum exact :
//   x = 1 si le joueur est dans les 15, s = 1 s'il est titulaire, c = 1 s'il est capitaine.
export const SQUAD = { 1: 2, 2: 5, 3: 5, 4: 3 };                          // joueurs par poste dans les 15
export const LINEUP = { 1: [1, 1], 2: [3, 5], 3: [2, 5], 4: [1, 3] };     // minimum et maximum de titulaires
export const BENCH = 0.12;                                                // un remplaçant joue rarement : il compte peu

let solver;
export const loadSolver = () => (solver ||= import('../solver/highs.mjs').then((m) => m.default({ locateFile: (f) => new URL(`../solver/${f}`, import.meta.url).href })));

const sum = (list, term) => list.map(term).join(' + ') || '0';
const round = (v) => Math.max(0, v).toFixed(4);

// keep = les 15 joueurs actuels ; transfers = combien on peut en changer
// must = joueurs obligatoires ; different = équipes déjà trouvées, dont il faut s'éloigner
// score = ce qu'on veut maximiser (les points par défaut)
export async function bestSquad(players, { budget = 1000, keep = null, transfers = 15, must = [], different = [], score = (p) => p.points, boost = null } = {}) {
  // boost(p) = points de la semaine du Bench Boost : là, un remplaçant compte autant qu'un titulaire
  const extra = (p) => (boost ? boost(p) * (1 - BENCH) : 0);
  const mine = new Set([...(keep || []), ...must]);
  const pool = players.filter((p) => mine.has(p.id) || (p.selectable && p.points > 0.3 * p.games.length));
  const highs = await loadSolver();
  const rules = [
    `cost: ${sum(pool, (p) => `${p.cost} x${p.id}`)} <= ${budget}`,
    `eleven: ${sum(pool, (p) => `s${p.id}`)} = 11`,
    `captain: ${sum(pool, (p) => `c${p.id}`)} = 1`,
  ];
  for (const pos of [1, 2, 3, 4]) {
    const list = pool.filter((p) => p.pos === pos);
    rules.push(`squad${pos}: ${sum(list, (p) => `x${p.id}`)} = ${SQUAD[pos]}`);
    rules.push(`min${pos}: ${sum(list, (p) => `s${p.id}`)} >= ${LINEUP[pos][0]}`, `max${pos}: ${sum(list, (p) => `s${p.id}`)} <= ${LINEUP[pos][1]}`);
  }
  for (const team of new Set(pool.map((p) => p.team))) {
    const list = pool.filter((p) => p.team === team);
    // Une équipe déjà au-dessus de 3 (joueur transféré dans un autre club) reste permise si on ne la touche pas
    const already = list.filter((p) => mine.has(p.id)).length;
    rules.push(`club${team}: ${sum(list, (p) => `x${p.id}`)} <= ${Math.max(3, already)}`);
  }
  for (const id of must) rules.push(`must${id}: x${id} = 1`);
  different.forEach(({ ids, changes }, i) => {
    const here = ids.filter((id) => pool.some((p) => p.id === id)); // un joueur écarté ne compte plus
    if (here.length > ids.length - changes) rules.push(`diff${i}: ${here.map((id) => `x${id}`).join(' + ')} <= ${ids.length - changes}`);
  });
  if (keep) rules.push(`transfers: ${sum(pool.filter((p) => mine.has(p.id)), (p) => `x${p.id}`)} >= ${15 - transfers}`);
  for (const p of pool) rules.push(`a${p.id}: s${p.id} - x${p.id} <= 0`, `b${p.id}: c${p.id} - s${p.id} <= 0`);

  const model = `Maximize
 obj: ${sum(pool, (p) => `${round(score(p) * BENCH + extra(p))} x${p.id} + ${round(score(p) * (1 - BENCH) - extra(p))} s${p.id} + ${round(score(p))} c${p.id}`)}
Subject To
 ${rules.join('\n ')}
Binary
 ${pool.map((p) => `x${p.id} s${p.id} c${p.id}`).join('\n ')}
End`;
  const out = highs.solve(model, { mip_rel_gap: 0, output_flag: false });
  if (out.Status !== 'Optimal') throw Object.assign(new Error('No squad fits these rules. Check the team and try again.'), { impossible: true });
  const chosen = (letter) => pool.filter((p) => out.Columns[`${letter}${p.id}`].Primal > 0.5);
  return { squad: chosen('x'), eleven: chosen('s'), value: out.ObjectiveValue };
}

// Ce qu'on cherche en premier
export const FOCUS = {
  points: (p) => p.points,
  // Les attaquants dangereux comptent plus : un but ou une passe attendus valent 2 points de bonus
  danger: (p) => p.points + 2 * p.games.reduce((s, g) => s + g.danger, 0),
  // Un joueur qui risque de ne pas jouer compte moins (2 = joue toujours plus de 60 minutes)
  safe: (p) => p.points * (0.3 + 0.7 * Math.min(1, p.games.reduce((s, g) => s + g.parts.minutes, 0) / Math.max(1, p.games.length) / 1.85) ** 2),
};

// À quel point les équipes sont différentes :
// uses = dans combien d'équipes un même joueur peut revenir ; changes = joueurs différents entre deux équipes
export const VARIETY = {
  little: { uses: 20, changes: 3 },
  lot: { uses: 5, changes: 7 },
  all: { uses: 1, changes: 15 },
};

// Plusieurs bonnes équipes différentes. Les joueurs choisis par l'utilisateur restent dans toutes.
export async function manySquads(players, { count = 20, budget, must = [], focus = 'points', variety = 'lot', onProgress = () => {} }) {
  const { uses, changes } = VARIETY[variety];
  const teams = [];
  const different = [];
  const used = new Map();
  while (teams.length < count) {
    const tired = new Set([...used].filter(([, n]) => n >= uses).map(([id]) => id)); // déjà vus assez souvent
    let found;
    try {
      found = await bestSquad(players.filter((p) => !tired.has(p.id)), { budget, must, different, score: FOCUS[focus] });
    } catch (err) {
      if (err.impossible && teams.length) break; // plus aucune autre équipe possible
      throw err;
    }
    teams.push(found.squad);
    const ids = found.squad.filter((p) => !must.includes(p.id)).map((p) => p.id);
    if (!ids.length) break; // 15 joueurs choisis : une seule équipe
    for (const id of ids) used.set(id, (used.get(id) || 0) + 1);
    // Avec beaucoup de joueurs imposés, il reste peu de places : on demande moins de changements
    if (uses > 1) different.push({ ids, changes: Math.max(1, Math.min(changes, Math.ceil(ids.length * 0.6))) });
    onProgress(teams.length);
    await new Promise((r) => setTimeout(r)); // laisse la page afficher l'avancement
  }
  return teams;
}

// Pourquoi on ne peut pas ajouter ce joueur ? (null = on peut)
export function cannotAdd(player, chosen, { positions, clubs }) {
  if (chosen.some((p) => p.id === player.id)) return `${player.name} is already in your picks.`;
  if (chosen.filter((p) => p.pos === player.pos).length >= SQUAD[player.pos]) return `You already have ${SQUAD[player.pos]} ${positions[player.pos]}.`;
  if (chosen.filter((p) => p.team === player.team).length >= 3) return `You already have 3 players from ${clubs[player.team].name}.`;
  return null;
}

// Total attendu sur toutes les journées, avec le meilleur 11 et le meilleur capitaine de chaque journée
export const planTotal = (squad, weeks) => weeks.reduce((total, w) => total + bestLineup(squad.map((p) => (
  { ...p, next: p.games.filter((g) => g.fixture.week === w).reduce((s, g) => s + g.total, 0) }))).total, 0);

// Avec 15 joueurs, le meilleur 11 pour la prochaine journée : on essaie toutes les formations
export function bestLineup(squad) {
  const by = (pos) => squad.filter((p) => p.pos === pos).sort((a, b) => b.next - a.next);
  const lines = { 1: by(1), 2: by(2), 3: by(3), 4: by(4) };
  let best = null;
  for (let d = 3; d <= 5; d++) for (let m = 2; m <= 5; m++) {
    const f = 10 - d - m;
    if (f < 1 || f > 3 || lines[2].length < d || lines[3].length < m || lines[4].length < f || !lines[1].length) continue;
    const eleven = [lines[1][0], ...lines[2].slice(0, d), ...lines[3].slice(0, m), ...lines[4].slice(0, f)];
    const total = eleven.reduce((s, p) => s + p.next, 0);
    if (!best || total > best.total) best = { eleven, total, formation: `${d}-${m}-${f}` };
  }
  const [captain, vice] = [...best.eleven].sort((a, b) => b.next - a.next);
  const rest = squad.filter((p) => !best.eleven.includes(p));
  const bench = [...rest.filter((p) => p.pos === 1), ...rest.filter((p) => p.pos !== 1).sort((a, b) => b.next - a.next)];
  return { ...best, bench, captain, vice, total: best.total + captain.next };
}

// Range les changements par paires : qui sort, qui entre, au même poste
export function listTransfers(before, after) {
  const out = before.filter((p) => !after.some((q) => q.id === p.id));
  const into = after.filter((p) => !before.some((q) => q.id === p.id));
  return [1, 2, 3, 4].flatMap((pos) => {
    const a = out.filter((p) => p.pos === pos).sort((x, y) => x.points - y.points), b = into.filter((p) => p.pos === pos).sort((x, y) => y.points - x.points);
    return a.map((p, i) => ({ out: p, in: b[i], gain: b[i].points - p.points }));
  }).sort((x, y) => y.gain - x.gain);
}
