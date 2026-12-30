// Le tunisien écrit en lettres latines (« 3aslema, chniya a7welek ») n'est pas une langue que les IA maîtrisent :
// elles glissent vers le marocain, l'arabe classique ou une écriture savante (ḥ, ʿ). On leur donne donc
// un petit guide, on contrôle le résultat, et on fait réécrire si besoin.

const WORDS = /(?:^|[^a-z0-9])(chniya|chnowa|chneya|chkoun|kifech|kifach|3lech|a3lech|9addech|9adech|gdech|waqtech|wa9tech|winou|barcha|barsha|tawa|taw|behi|bahi|mouch|moch|mech|famma|fama|mafamech|nheb|n7eb|t7eb|theb|bech|besh|mta3|mte3|mte3i|mte3ek|3andi|3andek|ma3andich|mafhmtech|fhemt|tounsi|bettounsi|aslema|3aslema|ya3ni|zeda|zada|ama|a7sen|khir|walla|wela|goli|9olli|9oli|7ot|7ott|a3mel|na3mel|jouret|la3eb|chouf|ey|yezzi|sa77a)(?=$|[^a-z0-9])/i;
// a7sen, 3andi, mta3 (mais pas 7m, 9th, GW19 ni 4-4-2)
const DIGIT_WORD = /[a-z][3579][a-z]|(?:^|\s)[3579](?!st\b|nd\b|rd\b|th\b)[a-z]{2,}|[a-z]{2,}[3579](?=$|[\s?!.,])/i;

export function wantsTunisian(messages) {
  const said = messages.filter((m) => m.role === 'user').map((m) => m.content.replace(/\b(?:gw|j)\d+\b/gi, ' '));
  const is = (t) => WORDS.test(` ${t} `) || DIGIT_WORD.test(t);
  const last = said.at(-1) || '';
  if (is(last)) return true;
  // Réponse très courte (« ok », « Saka ? ») : on garde la langue d'avant
  return last.split(/\s+/).filter(Boolean).length <= 3 && said.slice(-4, -1).some(is);
}

export const GUIDE = `LANGUAGE: the user writes Tunisian Arabic (Derja) in Latin letters. Answer in TUNISIAN, the everyday language of Tunis, as a friend who knows football would write it on a phone.
Spelling: only plain Latin letters a-z and the digits 3 (ع), 7 (ح), 9 (ق). Write ch, gh, kh, dh, th, ou. NEVER use Arabic letters, NEVER use special letters such as ḥ ʿ š ṣ ṭ q̣.
Never use Moroccan, Egyptian or formal Arabic. Say:
- tawa (not daba, dilwa9ti), barcha (not bzzaf, awi), bech + verb for the future (not ghadi, ha, sawfa), mta3 (not dyal, bta3)
- chnowa / chniya (not chno, eh), 3lech (not 3lach, leh), kifech (not kifach, izzay), win (not fin), 9addech (not chhal), chkoun, wa9tech
- mouch (not machi, mish), ma + verb + ch: ma yel3ebch, ma na3refch, ma fammech
- nheb / t7eb, n9oul / 9olli, chouf, 7ott, a3mel, na77i, badel, khalli, yel3eb, ymarki, ya3ti passe, y9allek, elli, ama, 5ater, zeda, behi, mrigel
Football words stay as Tunisians say them: captain, transfer, banc, gardien, défenseur, milieu, attaquant, clean sheet, points, but, match, journée, équipe.
Short, simple sentences. Player and club names exactly as in the data.
Examples of the right style (invented players):
Q: chkoun a7sen captain? -> A: 7ott **Karim** captain. Mestanni mennou 6.2 points, w yel3eb fi darou 9oddem équipe d3ifa. **Sami** 9rib mennou (5.9), donc ken t7eb tbadel, mouch mochkla.
Q: 3lech Nabil fel banc? -> A: 5ater mestanni mennou 3.1 points barka, w Walid 4.4. El match mte3ou s3ib zeda. Khallih fel banc el journée hedhi, w ba3d nchoufou.
Q: mafhmtech -> A: Bel bsata: Walid yjib points akther men Nabil el jom3a hedhi. Donc Walid yabda, w Nabil yo93od fel banc.
Q: n7ot el bench boost tawa? -> A: La, mouch tawa. El banc mte3ek yjib 8 points barka. Estanna journée 23, ghadika yjib 12.`;

const MARKS = /[\u0600-\u06ff\u1e00-\u1eff\u02bb-\u02bf\u0295ʕāīūēōšṣṭḍẓġḫžṯḏ]/i;
const FOREIGN = /(?:^|[^a-z0-9])(daba|bzz?af|dyal\w*|ghadi|wach|hadchi|chhal|3lach|kayn|kayna|dilwa9ti|3ayez|3awez|awi|mish|izzay|bta3\w*|sawfa|hal|limadha|l-\w+)(?=$|[^a-z0-9])/i;
export const looksWrong = (text) => MARKS.test(text) || FOREIGN.test(text);

export const REWRITE = `${GUIDE}

TASK: rewrite the text you receive in correct Tunisian, following the rules above. Keep exactly the same meaning, the same names, the same numbers, and the ** and - marks. Add nothing. Reply only with the rewritten text.`;

// Dernier filet : si une lettre savante ou arabe reste, on la remplace par l'écriture tunisienne
const LETTERS = {
  ḥ: '7', ħ: '7', ʿ: '3', ʕ: '3', 'ʻ': '3', ʾ: '', ʼ: '', ʽ: '3', š: 'ch', ṣ: 's', ṭ: 't', ḍ: 'dh', ẓ: 'dh', ġ: 'gh', ḫ: 'kh', ẖ: 'kh', ž: 'j', ṯ: 'th', ḏ: 'dh', ā: 'a', ī: 'i', ū: 'ou', ē: 'e', ō: 'o',
  ا: 'a', أ: 'a', إ: 'i', آ: 'a', ى: 'a', ة: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: '7', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'ch', ص: 's', ض: 'dh', ط: 't', ظ: 'dh', ع: '3', غ: 'gh', ف: 'f', ق: '9', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'ou', ي: 'i', ئ: '', ء: '', ؤ: 'ou', '،': ',', '؟': '?', '؛': ';',
};
// keep = texte des données : un nom de joueur comme « Šeško » reste intact
export function toTunisianLetters(text, keep = '') {
  return text.split(/(\s+)/).map((word) => {
    const bare = word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (!MARKS.test(word) || (bare.length > 2 && keep.includes(bare))) return word;
    return [...word.normalize('NFC')].map((c) => {
      const low = c.toLowerCase();
      if (!(low in LETTERS)) return /[\u064b-\u065f\u0640]/.test(c) ? '' : c;
      const out = LETTERS[low];
      return c === low ? out : out.charAt(0).toUpperCase() + out.slice(1);
    }).join('');
  }).join('');
}
