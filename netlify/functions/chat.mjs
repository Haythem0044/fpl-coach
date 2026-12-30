// Version en ligne de POST /chat. La clé GROQ_API_KEY est dans les réglages Netlify, jamais dans le code.
import { chat } from '../../server/chat.js';

export default async (req) => {
  const raw = await req.text();
  if (raw.length > 80_000) return Response.json({ error: 'This conversation is too long. Start a new one.' }, { status: 413 });
  let input;
  try { input = JSON.parse(raw); } catch { return Response.json({ error: 'Invalid JSON.' }, { status: 400 }); }
  const { status, body } = await chat(input);
  return Response.json(body, { status });
};

export const config = {
  path: '/chat',
  method: 'POST',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] }, // protège le quota gratuit
};
