/**
 * Lightweight language detection for the five languages Gradium supports
 * (en/fr/de/es/pt). No dependency — a stopword-frequency scorer with a few
 * strong per-language character hints. Plenty accurate for a letter, which is
 * almost always unambiguously one language.
 */

import type { Lang } from "./types";

const LANGS: Lang[] = ["en", "fr", "de", "es", "pt"];

const STOPWORDS: Record<Lang, string[]> = {
  en: ["the", "and", "you", "that", "this", "with", "have", "for", "are", "was",
    "but", "not", "your", "from", "they", "will", "would", "there", "what",
    "when", "which", "is", "it", "to", "of", "in", "on", "as", "at", "we", "he",
    "she", "my", "me", "been", "about", "just", "like", "dear", "love", "hope",
    "miss", "well", "since", "here", "without"],
  fr: ["le", "la", "les", "un", "une", "des", "et", "est", "vous", "je", "tu",
    "il", "elle", "que", "qui", "pas", "pour", "dans", "avec", "sur", "ne",
    "mon", "ma", "mes", "ce", "cette", "au", "aux", "du", "bonjour", "merci",
    "très", "être", "cher", "chère", "amour", "suis", "nous", "vos", "votre",
    "plus", "bien", "toujours", "depuis", "sans"],
  de: ["der", "die", "das", "und", "ist", "ich", "sie", "nicht", "ein", "eine",
    "mit", "auf", "den", "dem", "zu", "für", "von", "war", "sind", "wir", "ihr",
    "sehr", "danke", "hallo", "auch", "aber", "noch", "wie", "was", "liebe",
    "lieber", "mein", "meine", "dich", "dir", "seit", "ohne", "immer"],
  es: ["el", "la", "los", "las", "un", "una", "y", "es", "que", "no", "de",
    "en", "con", "por", "para", "mi", "tu", "su", "hola", "gracias", "muy",
    "pero", "como", "más", "este", "esta", "yo", "te", "querido", "querida",
    "amor", "estoy", "nosotros", "bien", "desde", "sin", "siempre"],
  pt: ["os", "as", "um", "uma", "não", "que", "de", "em", "com", "por", "para",
    "meu", "minha", "você", "olá", "obrigado", "obrigada", "muito", "mas",
    "como", "mais", "este", "esta", "eu", "te", "querido", "querida", "amor",
    "estou", "nós", "bem", "desde", "sem", "sempre", "então"],
};

// Characters that strongly point at one language (weight = confidence).
const CHAR_HINTS: [RegExp, Lang, number][] = [
  [/ñ/gi, "es", 4],
  [/[ãõ]/gi, "pt", 3],
  [/ß/g, "de", 5],
  [/[äöü]/gi, "de", 2],
  [/œ/gi, "fr", 2],
  [/[àâêîôûëïÿ]/gi, "fr", 1],
];

const SETS: Record<Lang, Set<string>> = LANGS.reduce(
  (acc, lang) => {
    acc[lang] = new Set(STOPWORDS[lang]);
    return acc;
  },
  {} as Record<Lang, Set<string>>,
);

/** Detect the language of `text`. Falls back to English when unsure/empty. */
export function detectLanguage(text: string): Lang {
  const lower = text.toLowerCase();
  const words = lower.match(/[\p{L}]+/gu) ?? [];

  const scores: Record<Lang, number> = { en: 0, fr: 0, de: 0, es: 0, pt: 0 };
  for (const w of words) {
    for (const lang of LANGS) {
      if (SETS[lang].has(w)) scores[lang] += 1;
    }
  }
  for (const [re, lang, weight] of CHAR_HINTS) {
    const m = lower.match(re);
    if (m) scores[lang] += m.length * weight;
  }

  // Highest score wins; ties resolve toward English (the safe default).
  let best: Lang = "en";
  let bestScore = scores.en;
  for (const lang of ["fr", "de", "es", "pt"] as Lang[]) {
    if (scores[lang] > bestScore) {
      best = lang;
      bestScore = scores[lang];
    }
  }
  return best;
}
