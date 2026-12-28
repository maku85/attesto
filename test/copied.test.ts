import { expect, it } from 'vitest';
import { copiedPhrases } from '../src/pipeline/copied.ts';
import { analysis, requirement } from './fixtures.ts';

const POSTING = `Senior Engineer for Cloud and Data Platforms at Esempio SA

You maintain the portals researchers use to manage projects and resources.
You know Node.js, TypeScript, PostgreSQL, Redis and Kafka.
Garantisci l'affidabilità e la qualità dei servizi interni.`;
const ASKED = {
  ...analysis(
    requirement('req-1', 'must', 'Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Kafka'),
  ),
  title: 'Senior Engineer for Cloud and Data Platforms',
};

it.each<[string, string, string[]]>([
  [
    'a run of words, whatever the case and line breaks',
    'I like the Portals researchers use\nto manage projects, and more.',
    ['the Portals researchers use to manage projects, and'],
  ],
  [
    'accents and apostrophes as written',
    "Da anni garantisco l'affidabilità e la qualità dei servizi.",
    ["l'affidabilità e la qualità dei servizi."],
  ],
  ['nothing in four shared words', 'She said researchers use to manage.', []],
  ['nothing in a list of tools', 'I use Node.js, TypeScript, PostgreSQL, Redis and Kafka.', []],
  ['nothing in the title', 'As Senior Engineer for Cloud and Data Platforms I ran it.', []],
  ['nothing in an empty text', '', []],
])('finds %s', (_, text, phrases) => {
  expect(copiedPhrases(text, POSTING, ASKED)).toEqual(phrases);
});
