/**
 * Textos que el código arma al ejecutar uniendo fragmentos en inglés (prensado,
 * consejos, piezas de cajas). Cada regla vuelve a armar la frase completa en español.
 *
 * `lookup` da la traducción de un nombre que ya está en las tablas.
 */
type Lookup = (en: string) => string | undefined;
type Rule = [RegExp, (m: RegExpMatchArray, lookup: Lookup) => string];

/** Los números llegan con punto decimal; en español llevan coma. */
const num = (s: string) => s.replace(/(\d)\.(\d)/g, '$1,$2');
const shirts = (n: string) => (n === '1' ? '1 camiseta' : `${n} camisetas`);
/** Una pieza de caja: `Base`, `Disc Base`, `Layer 2` */
const piece = (en: string, l: Lookup): string => l(en) ?? composed(en, l) ?? en;

const PEEL: [string, string][] = [
  ['. Peel the carrier right away while it is hot', '. Retira la lámina de soporte enseguida, mientras está caliente'],
  ['. Let the carrier cool until it is lukewarm, then peel it', '. Deja que la lámina de soporte se enfríe hasta quedar tibia y luego retírala'],
  ['. Let the carrier cool down completely, then peel it', '. Deja que la lámina de soporte se enfríe del todo y luego retírala'],
  ['. Short is enough, the full time comes at the end', '. Basta con poco tiempo, el tiempo completo viene al final'],
  [', then peel', ', y luego retira la lámina de soporte'],
];

const RULES: Rule[] = [
  // Piezas de cajas
  [/^Disc (.+)$/, (m, l) => `Disco: ${piece(m[1], l).toLowerCase()}`],
  [/^Layer (\d+)$/, (m) => `Capa ${m[1]}`],

  [/^Printed, the piece “(.+?)” does not fit (.+?), because the registration marks need room\.$/, (m, l) => `Impresa, la pieza “${piece(m[1], l)}” no cabe en ${m[2]} porque las marcas de registro necesitan espacio.`],
  [/^The piece “(.+?)” needs a sheet of (.+?)\. Use a larger sheet or smaller sizes\.$/, (m, l) => `La pieza “${piece(m[1], l)}” necesita una hoja de ${m[2]}. Usa una hoja más grande o medidas más pequeñas.`],

  // Con decimales o con un nombre que puede faltar
  [/^The squares would be only (.+?) mm and hard to weed\. Use at least (.+?) mm\.$/, (m) => `Los cuadraditos medirían solo ${num(m[1])} mm y serían difíciles de depilar. Usa al menos ${m[2]} mm de ancho.`],
  [/^Project “(.+)” on (.+?)\. Make sure the right material is loaded and nothing is in the way\.$/s, (m) => `Proyecto “${m[1]}” en ${m[2] === 'the cutter' ? 'la máquina' : m[2]}. Asegúrate de que esté cargado el material correcto y de que nada estorbe.`],

  // Dónde queda el corte
  [/^The (drawing|cut|design) spans (.+?) to (.+?) (\S+) from the left and (.+?) to (.+?) \S+ from the top\. Cover that area with material\.$/, (m) => `El ${{ cut: 'corte', drawing: 'dibujo', design: 'diseño' }[m[1]]} va de ${m[2]} a ${m[3]} ${m[4]} desde la izquierda y de ${m[5]} a ${m[6]} ${m[4]} desde arriba. Cubre esa zona con material.`],

  [/^The test starts (.+?) cm from the left and (.+?) cm from the top and needs (.+?) cm\.$/, (m) => `La prueba empieza a ${num(m[1])} cm desde la izquierda y ${num(m[2])} cm desde arriba, y necesita ${num(m[3])} cm.`],

  // Con un detalle al final que puede faltar
  [/^(\d+) shirts on (\d+) pieces, (.+?) m of film( .+)? altogether$/, (m) => `${shirts(m[1])} en ${m[2]} piezas, en total ${m[3]} m de vinilo${m[4] ?? ''}`],
  [/^(\d+) shirts need (\S+) m of film( .+)?$/, (m) => `${shirts(m[1])} ${m[1] === '1' ? 'necesita' : 'necesitan'} ${m[2]} m de vinilo${m[3] ?? ''}`],
  [/^(\d+) shirts( on this sheet)?$/, (m) => `${shirts(m[1])}${m[2] ? ' en esta hoja' : ''}`],

  // Consejos después del corte de prueba
  [/^There is no step left between force (\d+) and (\d+)\. Cutting more slowly gives a cleaner cut at the same force\.$/, (m) => `Ya no queda ningún paso entre la fuerza ${m[1]} y la ${m[2]}. Con la misma fuerza, un corte más lento queda más limpio.`],
  [/^There is no step left between force (\d+) and (\d+)\. Check whether the blade is dull or dirty\.$/, (m) => `Ya no queda ningún paso entre la fuerza ${m[1]} y la ${m[2]}. Revisa si la cuchilla está gastada o sucia.`],

  // Prensado: colocar, cubrir, tiempo y retirar la lámina
  [/^Lay “(.+?)” (exactly in place|on with the carrier facing up)( with baking paper on top, which protects the colours that already hold|, baking paper on top)?\. Press for (\d+) seconds at ([\d.,]+)\s°C(.+)\.$/s, (m) => {
    const on = m[2] === 'exactly in place' ? `Coloca “${m[1]}” encima, exactamente en su lugar` : `Coloca “${m[1]}” con la lámina de soporte hacia arriba`;
    const cover = !m[3] ? '' : m[3].startsWith(' with') ? ', con papel para hornear encima, que protege los colores ya fijados' : ', con papel para hornear encima';
    return `${on}${cover}. Prensa durante ${m[4]} segundos a ${num(m[5])}\u00a0°C${PEEL.reduce((s, [en, es]) => s.replace(en, es), m[6])}.`;
  }],
];

/** Traduce un texto armado al ejecutar; null si ninguna regla coincide. */
export function composed(en: string, lookup: Lookup): string | null {
  for (const [re, to] of RULES) {
    const m = re.exec(en);
    if (m) return to(m, lookup);
  }
  return null;
}
