// La fenêtre de chat. tools = { nom: fonction } exécutées ici ; getState() = résumé de l'app pour l'IA
// confirms = { nom: (réglages) => phrase } : ces outils changent la page. Ils ne partent JAMAIS sans un OK.
// C'est le code qui l'impose, pas une consigne donnée à l'IA : elle ne peut pas le contourner.
// Langue du dernier échange, gardée pour la prochaine visite (cartes et alertes)
let tunisian = false;
try { tunisian = localStorage.getItem('chat-language') === 'tn'; } catch {}
export const chatInTunisian = () => tunisian;
const t = (en, tn) => (tunisian ? tn : en);

const WAITING_TN = { find_players: 'Nlawwej 3la joueurs', player_details: 'Na9ra fel data', matches: 'Nchouf el matchs', plan_team: 'Na7seb fel plan', build_teams: 'Nabni fel équipes' };
const WAITING = { find_players: 'Looking for players', player_details: 'Reading the player data', matches: 'Checking the matches', plan_team: 'Planning your team', build_teams: 'Building the teams' };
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
  function approve(question, yes = 'OK', no = t('No', 'La')) {
    return new Promise((resolve) => {
      const card = node('div');
      const row = node('div', 'choices');
      const choose = (ok) => () => { row.replaceChildren(node('span', '', ok ? t('You said OK.', '9olt OK.') : t('You said no. Nothing changed.', '9olt la. Ma tbaddel chay.'))); resolve(ok); };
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
      } catch { throw new Error('Could not connect. Check your internet connection and try again.'); }
      const out = await res.json().catch(() => ({}));
      if (res.ok) return out;
      // Quota gratuit par minute : on attend le temps demandé
      if (res.status === 429 && tries < 2 && (out.retryAfter || 10) <= 60) {
        const wait = out.retryAfter || 10;
        note(t(`The AI is busy. Trying again in ${wait} seconds`, `El AI mechghoul. N3awed ba3d ${wait} thweni`));
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new Error(res.status === 429 ? 'Too many questions for now. Try again in a minute.' : out.error || `Error ${res.status}. Try again.`);
    }
  }

  // Les derniers échanges seulement, en commençant toujours par une question de l'utilisateur
  function recent() {
    let from = Math.max(0, history.length - 8);
    while (from < history.length && history[from].role !== 'user') from++;
    if (from === history.length) from = history.findLastIndex((m) => m.role === 'user');
    return history.slice(from);
  }

  async function ask(question) {
    if (busy || !question.trim()) return;
    busy = true;
    $('chatSend').disabled = true;
    $('chatIdeas').hidden = true;
    const start = history.length;
    history.push({ role: 'user', content: question.trim() });
    add('me', question.trim());
    const waiting = add('coach waiting', t('Thinking', 'N5ammem'));
    const note = (t) => { waiting.textContent = t; };
    try {
      for (let step = 0; ; step++) {
        const out = await send(recent(), note);
        tunisian = !!out.tunisian;
        try { localStorage.setItem('chat-language', tunisian ? 'tn' : 'other'); } catch {}
        if (!out.tool_calls?.length || step === MAX_STEPS) {
          const answer = out.content || 'I did not find an answer. Ask in another way.';
          history.push({ role: 'assistant', content: answer });
          add('coach', format(answer));
          break;
        }
        history.push({ role: 'assistant', content: out.content || '', tool_calls: out.tool_calls });
        for (const call of out.tool_calls) {
          const { name } = call.function;
          const doing = (tunisian ? WAITING_TN : WAITING)[name] || 'Working';
          note(doing);
          let result;
          try {
            if (!Object.hasOwn(tools, name)) throw new Error('unknown tool');
            const args = JSON.parse(call.function.arguments || '{}') || {};
            if (confirms[name]) {
              note(t('Waiting for your answer', 'Nestanna fi jawabek'));
              const ok = await approve(confirms[name](args)); // peut lancer une erreur si la demande est impossible
              $('chatLog').append(waiting);
              if (!ok) result = 'declined: the user said no, nothing changed';
              else note(doing);
            }
            result ??= await tools[name](args);
          } catch (err) { result = { error: err.message }; } // l'IA lit l'erreur et l'explique
          history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 3400) });
        }
        note(t('Thinking', 'N5ammem'));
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
    if (on) $('chatOpen').textContent = 'Ask the coach';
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
          const wait = add('coach waiting', 'Working');
          try { add('coach', a.done(await a.action())); } catch (err) { add('coach error', err.message); }
          wait.remove();
        });
        $('chatLog').lastElementChild.classList.add('urgent');
      }
      if (fresh.length && $('chat').hidden) $('chatOpen').textContent = `Ask the coach (${fresh.length} urgent)`;
    },
  };
}
