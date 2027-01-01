// Serveur local (npm run dev). En ligne, Netlify sert public/ et applique la même redirection (netlify.toml).
import express from 'express';
import { chat } from './server/chat.js';

const app = express();
app.use(express.static(new URL('./public', import.meta.url).pathname));

app.post('/chat', express.json({ limit: '80kb' }), async (req, res) => {
  const { status, body } = await chat(req.body);
  res.status(status).json(body);
});

// FPL refuse les appels directs du navigateur (CORS) : on les relaie, avec une petite mémoire de 5 minutes
const ALLOWED = /^(bootstrap-static|fixtures|entry\/\d+(\/history)?|entry\/\d+\/event\/\d+\/picks|event\/\d+\/live)\/$/;
const cache = new Map();
app.use('/fpl', async (req, res) => {
  const path = req.path.slice(1);
  if (!ALLOWED.test(path)) return res.sendStatus(404);
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < 300_000) return res.type('json').send(hit.body);
  try {
    const r = await fetch(`https://fantasy.premierleague.com/api/${path}`, { headers: { 'User-Agent': 'fpl-coach (github.com/Haythem0044/fpl-coach)' } });
    const body = await r.text();
    if (r.ok) cache.set(path, { at: Date.now(), body });
    res.status(r.status).type(r.headers.get('content-type') || 'json').send(body);
  } catch {
    res.sendStatus(502);
  }
});

const PORT = process.env.PORT || 3002;
app.listen(PORT, () => console.log(`FPL Coach on http://localhost:${PORT}`));
