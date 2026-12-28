import { tokenize } from '../kb/tokens.ts';
import type { JobAnalysis } from './analyze.ts';

const MIN_WORDS = 5;

/**
 * Runs of words that a sentence shares with the posting, as the sentence writes them. The words of the
 * title, the company and the search keywords do not count towards the minimum, because naming the
 * position or listing the tools asked for is not copying.
 */
// shortcut: compares words literally, so a translated copy is missed; revisit if that shows up in letters.
export function copiedPhrases(
  text: string,
  posting: string,
  { title, company, requirements }: JobAnalysis,
): string[] {
  const known = new Set(
    [title ?? '', company ?? '', ...requirements.flatMap(({ keywords }) => keywords)].flatMap(
      tokenize,
    ),
  );
  const asked = ` ${tokenize(posting).join(' ')} `;
  const words = text.split(/\s+/);
  const tokens = words.flatMap((word, at) => tokenize(word).map((token) => ({ token, at })));
  const run = (from: number, to: number) => tokens.slice(from, to).map(({ token }) => token);

  const phrases: string[] = [];
  for (let from = 0; from < tokens.length; ) {
    let to = from;
    while (to < tokens.length && asked.includes(` ${run(from, to + 1).join(' ')} `)) to += 1;
    if (run(from, to).filter((token) => !known.has(token)).length >= MIN_WORDS) {
      phrases.push(words.slice(tokens[from]!.at, tokens[to - 1]!.at + 1).join(' '));
      from = to;
    } else from += 1;
  }
  return phrases;
}
