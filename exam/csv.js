// Lit les fichiers CSV d'une saison (téléchargés une fois dans exam/data)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export function reader(season) {
  return async (name) => {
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
  };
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
