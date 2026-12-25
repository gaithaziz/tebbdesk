/** Loose matching for typed names of screens and people: Arabic letter variants, vowel marks and case don't count. */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();

/** Enough typed to look a patient up: two characters, or any number, as file numbers start at 1. */
export const canSearch = (q: string) => /^[0-9٠-٩]+$/.test(q.trim()) || q.trim().length >= 2;

/** Every typed word appears somewhere in the text. */
export const matches = (text: string, query: string) => {
  const folded = fold(text);
  return fold(query)
    .split(" ")
    .every((word) => folded.includes(word));
};
