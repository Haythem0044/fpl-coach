// Plan des prochaines journées pour une équipe existante : transferts, chips, et le 11 de chaque semaine.
import { bestLineup, bestSquad, listTransfers } from './optimizer.js';
import { planSeason } from './season.js';

export const CHIPS = {
  freehit: { name: 'Free Hit', about: 'A new squad for one gameweek, then your team comes back.' },
  bboost: { name: 'Bench Boost', about: 'The points of your 4 substitutes count too.' },
  '3xc': { name: 'Triple Captain', about: 'Your captain scores three times instead of twice.' },
  wildcard: { name: 'Wildcard', about: 'Change as many players as you like, for good.' },
};
const SETS = [[1, 19], [20, 38]]; // si FPL ne donne pas la liste : un jeu de chips par demi-saison
export const defaultChips = () => SETS.flatMap(([start, stop]) => Object.keys(CHIPS).map((name) => ({ name, start, stop })));

// Les chips encore jouables dans les semaines regardées
export function openChips(definitions, used, weeks) {
  return definitions
    .filter((d) => CHIPS[d.name] && !used.some((u) => u.name === d.name && u.week >= d.start && u.week <= d.stop))
    .map((d) => ({ ...d, key: `${d.name}-${d.start}`, weeks: weeks.filter((w) => w >= d.start && w <= d.stop) }))
    .filter((d) => d.weeks.length);
}

// Points d'un joueur pour une semaine précise
export const atWeek = (p, week) => {
  const games = p.games.filter((g) => g.fixture.week === week);
  return { ...p, next: games.reduce((s, g) => s + g.total, 0), danger: games.reduce((s, g) => s + g.danger, 0) };
};
const total = (list) => list.reduce((s, p) => s + p.next, 0);

function weekView(squad, week, chip = null) {
  const lineup = bestLineup(squad.map((p) => atWeek(p, week)));
  const extra = chip === 'bboost' ? total(lineup.bench) : chip === '3xc' ? lineup.captain.next : 0;
  return { week, chip, squad: [...lineup.eleven, ...lineup.bench], lineup: { ...lineup, total: lineup.total + extra } };
}

// squad = les 15 actuels ; plan = chips choisis : { "bboost-20": 21 } (0 = la meilleure semaine)
export async function planTeam(players, { squad, budget, transfers, weeks, chips, plan }) {
  const keep = squad.map((p) => p.id);
  const wanted = chips.filter((c) => c.key in plan);
  const chosen = new Map(); // semaine -> chip
  const free = (c) => c.weeks.filter((w) => !chosen.has(w));
  const put = (c, week) => chosen.set(week, c);

  // Les semaines fixées d'abord, puis celles qui ont une date limite proche
  for (const c of wanted) if (plan[c.key] && free(c).includes(plan[c.key])) put(c, plan[c.key]);
  const open = wanted.filter((c) => ![...chosen.values()].includes(c)).sort((a, b) => a.stop - b.stop);

  // Free Hit : la meilleure équipe d'une seule semaine, comparée à la nôtre
  const oneWeek = new Map();
  const freeHit = async (week) => {
    if (!oneWeek.has(week)) {
      const now = players.map((p) => { const q = atWeek(p, week); return { ...q, points: q.next }; });
      oneWeek.set(week, (await bestSquad(now, { budget })).squad.map((s) => players.find((p) => p.id === s.id)));
    }
    return oneWeek.get(week);
  };
  const freeHitGain = async (own, week) => weekView(await freeHit(week), week).lineup.total - weekView(own, week).lineup.total;
  for (const c of open.filter((x) => x.name === 'freehit')) {
    let best = null;
    for (const week of free(c)) { const gain = await freeHitGain(squad, week); if (!best || gain > best.gain) best = { week, gain }; }
    if (best) put(c, best.week);
  }
  // Wildcard : tout de suite, ou à la première semaine permise
  for (const c of open.filter((x) => x.name === 'wildcard')) if (free(c).length) put(c, free(c)[0]);
  const weekOf = (name) => [...chosen].find(([, c]) => c.name === name)?.[0];
  const wildcard = weekOf('wildcard');
  const limit = wildcard ? 15 : transfers;

  // La semaine du Free Hit ne compte pas pour l'équipe permanente
  const freeHitWeeks = [...chosen].filter(([, c]) => c.name === 'freehit').map(([w]) => w);
  const lasting = weeks.filter((w) => !freeHitWeeks.includes(w) && (!wildcard || w >= wildcard)); // avant le Wildcard, l'équipe ne change pas
  const solve = (boostWeek, changes) => {
    const list = players.map((p) => ({ ...p, games: p.games.filter((g) => lasting.includes(g.fixture.week)) }))
      .map((p) => ({ ...p, points: p.games.reduce((s, g) => s + g.total, 0) }));
    return bestSquad(list, { keep, transfers: changes, budget, boost: boostWeek ? (p) => atWeek(p, boostWeek).next : null });
  };
  // Bench Boost : les transferts dépendent de la semaine, donc on les calcule pour chacune
  let boostWeek = weekOf('bboost');
  const boost = open.find((c) => c.name === 'bboost');
  let after;
  if (boost && !boostWeek) {
    for (const week of free(boost).filter((w) => lasting.includes(w))) {
      const found = await solve(week, limit);
      if (!after || found.value > after.value) { after = found; boostWeek = week; }
    }
    if (boostWeek) put(boost, boostWeek);
  }
  after ||= await solve(boostWeek, limit);
  const before = await solve(boostWeek, 0);
  const gain = after.value - before.value;
  const back = (list) => list.map((s) => players.find((p) => p.id === s.id));
  const finalSquad = back(gain < 0.3 ? before.squad : after.squad); // un gain minuscule ne vaut pas un transfert

  for (const c of open.filter((x) => x.name === '3xc' && ![...chosen.values()].includes(x))) {
    const best = free(c).map((w) => ({ w, v: weekView(finalSquad, w).lineup.captain.next })).sort((a, b) => b.v - a.v)[0];
    if (best) put(c, best.w);
  }

  // Les chips sont placés : maintenant, le plan semaine par semaine (quel transfert, et quand)
  const chips5 = Object.fromEntries([...chosen].map(([w, c]) => [w, c.name]));
  const steps = await planSeason(players, { squad, budget, free: transfers, weeks, chips: chips5 });
  const own = new Map(steps.map((s) => [s.week, s.squad]));
  const views = [];
  let before15 = squad, lineupBefore = null, without = 0;
  for (const step of steps) {
    const chip = chips5[step.week] || null;
    const view = weekView(chip === 'freehit' ? await freeHit(step.week) : step.squad, step.week, chip);
    // Points des semaines qui restent, pour dire ce que rapporte chaque transfert
    const rest = (p) => ({ ...p, points: p.games.reduce((t, g) => t + (g.fixture.week >= step.week ? g.total : 0), 0) });
    const moves = listTransfers(before15.map(rest), step.squad.map(rest));
    const names = new Set(view.lineup.eleven.map((p) => p.id));
    const had = (p) => before15.some((q) => q.id === p.id);
    const stays = (p) => step.squad.some((q) => q.id === p.id);
    const fromBench = lineupBefore && chip !== 'freehit' ? view.lineup.eleven.filter((p) => !lineupBefore.has(p.id) && had(p)) : [];
    const toBench = lineupBefore && chip !== 'freehit' ? step.squad.filter((p) => lineupBefore.has(p.id) && !names.has(p.id) && stays(p)) : [];
    views.push({ ...view, free: step.free, transfers: moves, fromBench, toBench });
    without += chip === 'freehit' ? view.lineup.total : weekView(squad, step.week, chip).lineup.total;
    before15 = step.squad;
    if (chip !== 'freehit') lineupBefore = names;
  }

  // Ce que chaque chip rapporterait, pour choisir
  const advice = [];
  for (const c of chips) {
    const planned = [...chosen].find(([, x]) => x === c)?.[0] || null;
    let best = null;
    for (const week of planned ? [planned] : free(c)) {
      const mine = weekView(own.get(week), week).lineup;
      const value = c.name === 'freehit' ? await freeHitGain(own.get(week), week) : c.name === 'bboost' ? total(mine.bench) : c.name === '3xc' ? mine.captain.next : null;
      if (!best || value > best.gain) best = { week, gain: value };
    }
    advice.push({ ...c, planned, best });
  }
  return { views, advice, without };
}
