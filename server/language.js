// Dans quelle langue écrit l'utilisateur ? 'tn' (tunisien en lettres latines), 'es', ou null (l'IA suit la question).
import { hasDigitWords, isTunisian } from './tunisian.js';

// Pas de « el », « la », « me » : ces mots existent aussi en tunisien ou en français
const SPANISH = /(?<![\p{L}\d])(qué|que|quién|quien|quiénes|cuál|cual|cuáles|cuánto|cuánta|cuántos|cuanto|cómo|como|cuándo|cuando|dónde|donde|por qué|porque|para|con|sin|los|las|una|unos|del|mejor|mejores|peor|equipo|equipos|jugador|jugadores|capitán|capitan|portero|defensa|defensas|centrocampista|centrocampistas|medio|medios|delantero|delanteros|banquillo|jornada|jornadas|fichar|ficho|fichaje|fichajes|traspaso|traspasos|cambio|cambios|comodín|comodin|partido|partidos|lesionado|lesión|precio|barato|baratos|quiero|puedo|puedes|tengo|debo|debería|deberia|pongo|vendo|compro|dime|haz|hazme|explica|explícame|explicame|entiendo|entendí|gracias|hola|vale|también|tambien|ahora|esta|este|está|más|muy|mi|mis|hay|juega|jugar|compara|español|espanol)(?![\p{L}\d])/giu;

export function languageOf(text) {
  const spanish = new Set((text.toLowerCase().match(SPANISH) || [])).size + (/[¿¡ñ]/i.test(text) ? 2 : 0);
  if (spanish >= 2 && !hasDigitWords(text)) return 'es';
  if (isTunisian(text)) return 'tn';
  return spanish ? 'es' : null;
}

export function chatLanguage(messages) {
  const said = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const last = said.at(-1) || '';
  const now = languageOf(last);
  if (now) return now;
  // Réponse très courte (« ok », « Saka ? ») : on garde la langue d'avant
  if (last.split(/\s+/).filter(Boolean).length > 3) return null;
  return said.slice(-4, -1).reverse().map(languageOf).find(Boolean) || null;
}

export const SPANISH_GUIDE = `LANGUAGE: answer in Spanish from Spain, natural and correct, using "tú". Accents, ñ, ¿ and ¡ are required. Write as a friend who knows football, not as a translation from English.
Vocabulary: jornada (gameweek), capitán, vicecapitán, titular, banquillo, portero, defensa, centrocampista, delantero, fichaje or cambio (transfer), cambios gratis (free transfers), portería a cero (clean sheet), gol, asistencia, puntos esperados, millones (price: "5,2 millones"), plazo (deadline), lesión.
Chips: Banco Potenciado (Bench Boost), Triple Capitán (Triple Captain), Comodín (Wildcard), Free Hit (keep this name).
Decimals with a comma: 5,6 puntos. Use the masculine or feminine correctly. No English words when a Spanish one exists in this list. Player and club names exactly as in the data.
Examples of the right style (invented players):
P: ¿a quién pongo de capitán? -> R: Pon a **Karim** de capitán. Se esperan 6,2 puntos y juega en casa contra un rival flojo. **Sami** está muy cerca (5,9), así que también es buena opción.
P: ¿por qué Nabil está en el banquillo? -> R: Porque se esperan solo 3,1 puntos suyos y 4,4 de Walid. Además, tiene un partido difícil. Esta jornada, mejor en el banquillo.
P: no lo entiendo -> R: Más fácil: esta jornada Walid debería sumar más puntos que Nabil. Por eso Walid es titular y Nabil espera en el banquillo.`;
