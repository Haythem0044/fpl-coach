// Le plan semaine par semaine : quel transfert faire, et QUAND. Un transfert gardé sert la semaine d'après (5 au maximum).
// Tout est résolu en une fois : x = dans les 15, s = titulaire, c = capitaine, i = acheté cette semaine-là, f = transferts gratuits.
import { BENCH, LINEUP, SQUAD, loadSolver } from './optimizer.js';

export const TUNING = {
  later: 0.9,   // une prévision lointaine est moins sûre : chaque semaine compte 10 % de moins
  effort: 1.5,  // un transfert doit rapporter plus que cela (réglé avec exam/season.js)
  saved: 1,     // valeur d'un transfert encore disponible à la fin du plan
};
const week = (p, w) => p.games.reduce((s, g) => s + (g.fixture.week === w ? g.total : 0), 0);
const n4 = (v) => v.toFixed(4);

// Le solveur n'a pas besoin de 700 joueurs : les meilleurs de chaque poste, au total, par semaine et pour leur prix
function shortlist(players, keep, weeks) {
  const pool = new Map(players.filter((p) => keep.has(p.id)).map((p) => [p.id, p]));
  for (const pos of [1, 2, 3, 4]) {
    const list = players.filter((p) => p.pos === pos && p.selectable && p.points > 0);
    const take = (key, n) => [...list].sort((a, b) => key(b) - key(a)).slice(0, n).forEach((p) => pool.set(p.id, p));
    take((p) => p.points, pos === 1 ? 4 : 8);
    take((p) => p.points / p.cost, pos === 1 ? 2 : 4);
    for (const w of weeks) take((p) => week(p, w), pos === 1 ? 1 : 2);
  }
  return [...pool.values()];
}

// squad = les 15 actuels ; free = transferts gratuits ; chips = { semaine: nom du chip }
// Rend pour chaque semaine : les 15 joueurs, et les transferts gratuits avant de jouer
export async function planSeason(players, { squad, budget, free, weeks, chips = {}, tuning = TUNING }) {
  const highs = await loadSolver();
  const keep = new Set(squad.map((p) => p.id));
  const pool = shortlist(players, keep, weeks);
  const obj = [], rules = [], binary = [], bounds = [];
  const sum = (list, term) => list.map(term).join(' + ') || '0 f0';
  weeks.forEach((w, k) => {
    const chip = chips[w];
    const d = tuning.later ** k;
    for (const p of pool) {
      const v = Math.max(0, week(p, w)) * d, id = `${p.id}_${k}`;
      if (chip !== 'freehit' && v) {
        const bench = chip === 'bboost' ? 1 : BENCH;
        obj.push(`${n4(v * bench)} x${id}`, `${n4(v * (1 - bench))} s${id}`, `${n4(v * (chip === '3xc' ? 2 : 1))} c${id}`);
      }
      if (chip !== 'wildcard') obj.push(`- ${n4(tuning.effort)} i${id}`);
      rules.push(`s${id} - x${id} <= 0`, `c${id} - s${id} <= 0`);
      if (k) rules.push(`x${id} - x${p.id}_${k - 1} - i${id} <= 0`);
      else rules.push(`x${id} - i${id} <= ${keep.has(p.id) ? 1 : 0}`);
      binary.push(`x${id}`, `s${id}`, `c${id}`);
      bounds.push(`0 <= i${id} <= 1`);
    }
    rules.push(`${sum(pool, (p) => `${p.cost} x${p.id}_${k}`)} <= ${budget}`);
    rules.push(`${sum(pool, (p) => `s${p.id}_${k}`)} = 11`, `${sum(pool, (p) => `c${p.id}_${k}`)} = 1`);
    for (const pos of [1, 2, 3, 4]) {
      const list = pool.filter((p) => p.pos === pos);
      rules.push(`${sum(list, (p) => `x${p.id}_${k}`)} = ${SQUAD[pos]}`);
      rules.push(`${sum(list, (p) => `s${p.id}_${k}`)} >= ${LINEUP[pos][0]}`, `${sum(list, (p) => `s${p.id}_${k}`)} <= ${LINEUP[pos][1]}`);
    }
    for (const team of new Set(pool.map((p) => p.team))) {
      const list = pool.filter((p) => p.team === team);
      if (list.length > 3) rules.push(`${sum(list, (p) => `x${p.id}_${k}`)} <= ${Math.max(3, list.filter((p) => keep.has(p.id)).length)}`);
    }
    // Free Hit et Wildcard gardent les transferts économisés, sans en ajouter un
    const bought = sum(pool, (p) => `i${p.id}_${k}`);
    if (chip === 'freehit') rules.push(`${bought} <= 0`, `f${k + 1} - f${k} <= 0`);
    else if (chip === 'wildcard') rules.push(`f${k + 1} - f${k} <= 0`);
    else rules.push(`${bought} - f${k} <= 0`, `f${k + 1} - f${k} + ${bought} <= 1`);
    bounds.push(`0 <= f${k + 1} <= 5`);
  });
  bounds.push(`f0 = ${free}`);
  obj.push(`${n4(tuning.saved)} f${weeks.length}`);
  const model = `Maximize\n obj: ${obj.join(' + ').replaceAll('+ -', '-')}\nSubject To\n ${rules.map((r, i) => `r${i}: ${r}`).join('\n ')}\nBounds\n ${bounds.join('\n ')}\nBinary\n ${binary.join('\n ')}\nEnd`;
  const out = highs.solve(model, { mip_rel_gap: 0.005, time_limit: 25, output_flag: false });
  const has = (name) => out.Columns?.[name]?.Primal > 0.5;
  const plans = weeks.map((w, k) => ({ week: w, free: Math.round(out.Columns?.[`f${k}`]?.Primal ?? 0), squad: pool.filter((p) => has(`x${p.id}_${k}`)) }));
  if (plans.some((p) => p.squad.length !== 15)) throw new Error('No plan found for this team. Check the team and try again.');
  return plans;
}
