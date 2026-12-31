/**
 * Textes que le code compose à l'exécution en collant des fragments anglais
 * (press, conseils, noms de pièces de boîtes). Un simple gabarit à trous
 * ne suffit pas : la phrase française n'a pas le même ordre, et certains fragments
 * ont leur propre traduction. Chaque règle ci-dessous reconstruit la phrase en français.
 *
 * `lookup` rend la traduction française d'un mot ou d'un nom déjà connu de la table.
 */
type Lookup = (en: string) => string | undefined;
type Rule = [RegExp, (m: RegExpMatchArray, lookup: Lookup) => string];

const RULES: Rule[] = [
  // --- boîtes : noms composés (« Disc Base » → « Disque fond ») et calques successifs
  [/^Disc (.+)$/, (m, l) => `Disque ${(l(m[1]) ?? m[1]).toLowerCase()}`],
  [/^Layer (\d+)$/, (m) => `Calque ${m[1]}`],

  // --- conseils après test de découpe : force encadrée par deux essais
  [/^There is no step left between force (\d+) and (\d+)\. Cutting more slowly gives a cleaner cut at the same force\.$/, (m) => `Il n’y a plus de niveau entre la force ${m[1]} et ${m[2]}. Découper plus lentement donne une coupe plus nette à force égale.`],
  [/^There is no step left between force (\d+) and (\d+)\. Check whether the blade is dull or dirty\.$/, (m) => `Il n’y a plus de niveau entre la force ${m[1]} et ${m[2]}. Vérifiez si la lame est émoussée ou sale.`],

  // --- pressage textile : phrase composée (pose + papier cuisson + temps + pelage)
  [/^Lay “(.+?)” (exactly in place|on with the carrier facing up)( with baking paper on top, which protects the colours that already hold|, baking paper on top)?\. Press for (\d+) seconds at ([\d.,]+) °C(.+)\.$/s, (m) => {
    const on = m[2] === 'exactly in place' ? `Posez « ${m[1]} » bien en place` : `Posez « ${m[1]} », film support vers le haut`;
    const cover = !m[3] ? '' : m[3].startsWith(' with') ? ', papier cuisson par-dessus, qui protège les couleurs déjà posées' : ', papier cuisson par-dessus';
    const why = m[6]
      .replace(/\. Short is enough, the full time comes at the end$/, '. Un temps court suffit, le temps complet vient à la fin')
      .replace(/^, then peel$/, ', puis retirez le film support')
      .replace(/^\. Peel the carrier right away while it is hot/, '. Retirez le film support tout de suite, tant qu’il est chaud')
      .replace(/^\. Let the carrier cool until it is lukewarm, then peel it/, '. Laissez le film support tiédir, puis retirez-le')
      .replace(/^\. Let the carrier cool down completely, then peel it/, '. Laissez le film support refroidir complètement, puis retirez-le');
    return `${on}${cover}. Appuyez ${m[4]} secondes à ${m[5]} °C${why}.`;
  }],
];

/** Traduit un texte composé ; null si aucune règle ne correspond (le texte reste alors anglais). */
export function composed(en: string, lookup: Lookup): string | null {
  for (const [re, to] of RULES) {
    const m = re.exec(en);
    if (m) return to(m, lookup);
  }
  return null;
}
