// La fenêtre de chat. tools = { nom: fonction } exécutées ici ; getState() = résumé de l'app pour l'IA
// confirms = { nom: (réglages) => phrase } : ces outils changent la page. Ils ne partent JAMAIS sans un OK.
// C'est le code qui l'impose, pas une consigne donnée à l'IA : elle ne peut pas le contourner.
// Langue du chat : 'tn' (tunisien), 'es' ou 'en'. Gardée pour la prochaine visite (cartes et alertes).
let language = 'en';
try { language = localStorage.getItem('chat-language') || (navigator.language.startsWith('es') ? 'es' : 'en'); } catch {}
if (!['tn', 'es'].includes(language)) language = 'en';
export const say = (en, tn, es) => ({ tn, es }[language] ?? en);

const WAITING = {
  get_my_team: ['Reading your team', 'Na9ra fi équiptek', 'Leyendo tu equipo'],
  get_screen: ['Reading the page', 'Na9ra fel page', 'Leyendo la página'],
  find_players: ['Looking for players', 'Nlawwej 3la joueurs', 'Buscando jugadores'],
  player_details: ['Reading the player data', 'Na9ra fel data', 'Leyendo los datos'],
  matches: ['Checking the matches', 'Nchouf el matchs', 'Mirando los partidos'],
  plan_team: ['Planning your team', 'Na7seb fel plan', 'Planificando tu equipo'],
  build_teams: ['Building the teams', 'Nabni fel équipes', 'Creando los equipos'],
};
const IDEAS = [
  ['Who should be my captain?', 'Chkoun a7sen captain?', '¿A quién pongo de capitán?'],
  ['Compare Haaland and Isak', '9arenli Haaland w Isak', 'Compara a Haaland e Isak'],
  ['Best midfielders under £7m', 'A7sen milieux ta7t £7m', 'Mejores centrocampistas por menos de 7 millones'],
];
const MAX_STEPS = 5; // une question peut demander plusieurs outils, mais pas à l'infini

function node(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

// Texte simple avec **gras** et listes. Jamais de HTML venu de l'IA.
function format(text) {
  const box = document.createDocumentFragment();
  let list = null;
  const inline = (parent, line) => line.split(/\*\*(.+?)\*\*/).forEach((part, i) => { if (part) parent.append(i % 2 ? node('strong', '', part) : part); });
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const item = /^(?:[-*•]|\d+[.)])\s+(.*)/.exec(line);
    if (item) {
      if (!list) box.append(list = node('ul'));
      const li = node('li'); inline(li, item[1]); list.append(li);
    } else { list = null; const p = node('p'); inline(p, line.replace(/^#+\s*/, '')); box.append(p); }
  }
  return box;
}

export function startChat({ tools, confirms, getState }) {
  const $ = (id) => document.getElementById(id);
  const history = []; // messages envoyés à l'IA
  let busy = false;

  const add = (who, content) => {
    const e = node('div', `msg ${who}`);
    e.append(content);
    $('chatLog').append(e);
    $('chatLog').scrollTop = $('chatLog').scrollHeight;
    return e;
  };

  // Pose une question avec OK / No et attend la réponse
  function approve(question, yes = 'OK', no = say('No', 'La', 'No')) {
    return new Promise((resolve) => {
      const card = node('div');
      const row = node('div', 'choices');
      const choose = (ok) => () => { row.replaceChildren(node('span', '', ok ? say('You said OK.', '9olt OK.', 'Has dicho OK.') : say('You said no. Nothing changed.', '9olt la. Ma tbaddel chay.', 'Has dicho que no. No ha cambiado nada.'))); resolve(ok); };
      const b1 = node('button', 'primary', yes), b2 = node('button', 'plain', no);
      b1.type = b2.type = 'button';
      b1.addEventListener('click', choose(true));
      b2.addEventListener('click', choose(false));
      row.append(b1, b2);
      card.append(node('p', '', question), row);
      add('coach decision', card);
      b1.focus({ preventScroll: true });
    });
  }

  async function send(messages, note) {
    for (let tries = 0; ; tries++) {
      let res;
      try {
        res = await fetch('/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, state: getState() }) });
      } catch { throw new Error(say('Could not connect. Check your internet connection and try again.', 'Ma famech connexion. Chouf internet w 3awed.', 'Sin conexión. Comprueba internet e inténtalo de nuevo.')); }
      const out = await res.json().catch(() => ({}));
      if (res.ok) return out;
      // Quota gratuit par minute : on attend le temps demandé
      if (res.status === 429 && tries < 2 && (out.retryAfter || 10) <= 60) {
        const wait = out.retryAfter || 10;
        note(say(`The AI is busy. Trying again in ${wait} seconds`, `El AI mechghoul. N3awed ba3d ${wait} thweni`, `La IA está ocupada. Lo intento de nuevo en ${wait} segundos`));
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new Error(res.status === 429 ? say('Too many questions for now. Try again in a minute.', 'Barcha as2la tawa. 3awed ba3d d9i9a.', 'Demasiadas preguntas por ahora. Prueba en un minuto.') : out.error || `Error ${res.status}. Try again.`);
    }
  }

  // Les derniers échanges seulement, en commençant toujours par une question de l'utilisateur
  function recent() {
    let from = Math.max(0, history.length - 8);
    while (from < history.length && history[from].role !== 'user') from++;
    if (from === history.length) from = history.findLastIndex((m) => m.role === 'user');
    // L'équipe a pu changer depuis une ancienne question : on ne garde pas sa vieille copie (et elle coûte cher)
    const last = history.findLastIndex((m) => m.role === 'user');
    const old = new Set(history.slice(0, last).flatMap((m) => m.tool_calls || []).filter((c) => ['get_my_team', 'get_screen'].includes(c.function.name)).map((c) => c.id));
    return history.slice(from).map((m) => (m.role === 'tool' && old.has(m.tool_call_id) ? { ...m, content: 'old copy removed: call the tool again if you need it' } : m));
  }

  // Les textes fixes de la fenêtre suivent la langue
  const title = () => say('Ask the coach', 'As2el el coach', 'Pregunta al míster');
  function setLanguage(next) {
    language = ['tn', 'es'].includes(next) ? next : 'en';
    try { localStorage.setItem('chat-language', language); } catch {}
    $('chat').lang = { tn: 'aeb-Latn', es: 'es' }[language] || 'en';
    $('chat').querySelector('h2').textContent = title();
    $('chat').setAttribute('aria-label', title());
    $('chatSend').textContent = say('Send', 'Ab3ath', 'Enviar');
    $('chatInput').placeholder = say('Your question', 'Soualek', 'Tu pregunta');
    $('chat').querySelector('label').textContent = $('chatInput').placeholder;
    $('chatHello').textContent = say('Ask me about a player, your team, a transfer or a chip. I change nothing without your OK.',
      'As2elni 3la joueur, 3la équiptek, 3la transfer wala chip. Ma nbaddel chay bla OK mte3ek.',
      'Pregúntame por un jugador, tu equipo, un fichaje o un chip. No cambio nada sin tu OK.');
    $('chatIdeas').replaceChildren(...IDEAS.map((i) => { const b = node('button', '', say(...i)); b.type = 'button'; return b; }));
  }

  async function ask(question) {
    if (busy || !question.trim()) return;
    busy = true;
    $('chatSend').disabled = true;
    $('chatIdeas').hidden = true;
    const start = history.length;
    history.push({ role: 'user', content: question.trim() });
    add('me', question.trim());
    const waiting = add('coach waiting', say('Thinking', 'N5ammem', 'Pensando'));
    const note = (t) => { waiting.textContent = t; };
    try {
      for (let step = 0; ; step++) {
        const out = await send(recent(), note);
        setLanguage(out.language || 'en');
        if (!out.tool_calls?.length || step === MAX_STEPS) {
          const answer = out.content || say('I did not find an answer. Ask in another way.', 'Ma l9itch jaweb. As2el b tari9a okhra.', 'No he encontrado respuesta. Pregunta de otra forma.');
          history.push({ role: 'assistant', content: answer });
          add('coach', format(answer));
          break;
        }
        history.push({ role: 'assistant', content: out.content || '', tool_calls: out.tool_calls });
        for (const call of out.tool_calls) {
          const { name } = call.function;
          const doing = WAITING[name] ? say(...WAITING[name]) : say('Working', 'Ne5dem', 'Trabajando');
          note(doing);
          let result;
          try {
            if (!Object.hasOwn(tools, name)) throw new Error('unknown tool');
            const args = JSON.parse(call.function.arguments || '{}') || {};
            if (confirms[name]) {
              note(say('Waiting for your answer', 'Nestanna fi jawabek', 'Esperando tu respuesta'));
              const ok = await approve(confirms[name](args)); // peut lancer une erreur si la demande est impossible
              $('chatLog').append(waiting);
              if (!ok) result = 'declined: the user said no, nothing changed';
              else note(doing);
            }
            result ??= await tools[name](args);
          } catch (err) { result = { error: err.message }; } // l'IA lit l'erreur et l'explique
          history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 3400) });
        }
        note(say('Thinking', 'N5ammem', 'Pensando'));
      }
    } catch (err) {
      history.length = start; // on oublie la question ratée, pour pouvoir la reposer
      add('coach error', err.message);
      $('chatInput').value ||= question;
    } finally {
      waiting.remove();
      busy = false;
      $('chatSend').disabled = false;
    }
  }

  const open = (on) => {
    $('chat').hidden = !on;
    $('chatOpen').hidden = on;
    if (on) $('chatOpen').textContent = title();
    $('chatOpen').setAttribute('aria-expanded', on);
    (on ? $('chatInput') : $('chatOpen')).focus();
  };
  $('chatOpen').addEventListener('click', () => open(true));
  $('chatClose').addEventListener('click', () => open(false));
  $('chat').addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const q = $('chatInput').value;
    $('chatInput').value = '';
    ask(q);
  });
  $('chatIdeas').addEventListener('click', (e) => { if (e.target.closest('button')) ask(e.target.textContent); });
  setLanguage(language);
  $('chatOpen').textContent = title();
  $('chatOpen').hidden = false;

  // Alertes trouvées par l'app elle-même (des règles, pas l'IA). Chacune propose, l'utilisateur décide.
  const shown = new Set();
  return {
    alerts(list) {
      const fresh = list.filter((a) => !shown.has(a.id));
      for (const a of fresh) {
        shown.add(a.id);
        if (!a.action) { const card = node('div'); card.append(node('p', '', a.text)); add('coach urgent', card); continue; }
        approve(a.text, a.yes).then(async (ok) => {
          if (!ok) return;
          const wait = add('coach waiting', say('Working', 'Ne5dem', 'Trabajando'));
          try { add('coach', a.done(await a.action())); } catch (err) { add('coach error', err.message); }
          wait.remove();
        });
        $('chatLog').lastElementChild.classList.add('urgent');
      }
      if (fresh.length && $('chat').hidden) $('chatOpen').textContent = `${title()} (${fresh.length} ${say('urgent', 'urgent', fresh.length === 1 ? 'urgente' : 'urgentes')})`;
    },
  };
}
