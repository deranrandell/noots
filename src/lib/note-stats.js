import { plural } from './format.js';

const WORDS_PER_MINUTE = 220;

// The line under the save label: "12 words · 64 characters · 1 min read".
// Characters are counted by code point so an emoji counts once, and the
// reading time is left off an empty note rather than shown as "0 min read".
export const noteStats = (body) => {
  const words = body.match(/\S+/gu)?.length || 0;
  const characters = [...body].length;
  const parts = [plural(words, 'word'), plural(characters, 'character')];
  if (words) parts.push(`${Math.max(1, Math.ceil(words / WORDS_PER_MINUTE))} min read`);
  return parts.join(' · ');
};
