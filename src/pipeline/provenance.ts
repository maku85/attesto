import type { KnowledgeBase } from '../kb/schema.ts';
import { listSources } from '../kb/sources.ts';
import type { JobAnalysis } from './analyze.ts';
import { copiedPhrases } from './copied.ts';
import type { Document, Verification } from './document.ts';
import { escapeMarkdown } from './render.ts';
import { retrieve } from './retrieve.ts';
import { type Block, type Line, linesOf } from './templates/layout.ts';

const MAX_RELATED_ENTRIES = 5;

export type ProvenanceReport = {
  runId: string;
  type: Document['type'];
  language: Document['language'];
  market: Document['market'];
  asOf: string;
  /** Every visible line, in order. Claims carry the checks that let them through. */
  lines: (Line & { verification?: Verification })[];
  /** Every sentence that was rejected, including those that were then rewritten. */
  rejected: Verification[];
  /**
   * Requirements that no accepted sentence answers, going by what the drafter declared. `entries` are the
   * best matches in the knowledge base; none may also mean that the keywords missed one.
   */
  unanswered: { id: string; kind: 'must' | 'nice'; text: string; entries: string[] }[];
  /** Phrases of accepted sentences that are word for word in the posting. A warning, not a rejection. */
  copied: { claimId: string; phrase: string }[];
  /** What the cited entries state, in the original language. */
  sources: { id: string; facts: string[] }[];
};

export function buildReport(
  { runId, type, language, market, asOf, sections }: Document,
  blocks: Block[],
  verifications: Verification[],
  kb: KnowledgeBase,
  { posting, analysis }: { posting: string; analysis: JobAnalysis },
): ProvenanceReport {
  const accepted = new Map(
    verifications
      .filter(({ decision }) => decision === 'accepted')
      .map((verification) => [verification.claimId, verification]),
  );
  const lines = linesOf(blocks).map((line) => {
    const verification = line.claimId ? accepted.get(line.claimId) : undefined;
    if (line.origin === 'claim' && verification?.text !== line.text) {
      throw new Error(`${line.claimId} has no accepted verification of its text`);
    }
    return verification ? { ...line, verification } : line;
  });
  const cited = new Set(
    lines.filter(({ origin }) => origin === 'claim').flatMap(({ sources }) => sources),
  );
  const answered = new Set(
    sections.flatMap(({ claims }) => claims.flatMap(({ addresses }) => addresses)),
  );
  const matches = retrieve(kb, analysis, { asOf });
  return {
    runId,
    type,
    language,
    market,
    asOf,
    lines,
    rejected: verifications.filter(({ decision }) => decision !== 'accepted'),
    unanswered: analysis.requirements
      .filter(({ id }) => !answered.has(id))
      .map(({ id, kind, text }) => ({
        id,
        kind,
        text,
        entries: matches
          .filter(({ requirements }) => requirements.includes(id))
          .slice(0, MAX_RELATED_ENTRIES)
          .map((match) => match.id),
      })),
    copied: sections
      .flatMap(({ claims }) => claims)
      .flatMap(({ id, text }) =>
        copiedPhrases(text, posting, analysis).map((phrase) => ({ claimId: id, phrase })),
      ),
    sources: listSources(kb, asOf, kb.person.defaultLanguage)
      .filter(({ id }) => cited.has(id))
      .map(({ id, facts }) => ({ id, facts })),
  };
}

const ORIGIN: Record<Line['origin'], string> = {
  claim: 'verified',
  kb: 'copied from the knowledge base',
  posting: 'from the job posting',
  fixed: 'template wording',
};

export function reportToMarkdown(report: ProvenanceReport): string {
  const claims = report.lines.filter(({ origin }) => origin === 'claim');
  const row = (...cells: string[]) => `| ${cells.join(' | ')} |`;
  const ids = (sources: string[]) => sources.map((id) => `\`${id}\``).join(', ') || '–';
  return (
    [
      '# Provenance report',
      `Run \`${report.runId}\`: ${report.type}, ${report.language}, ${report.market}, ${report.asOf}.\n` +
        `${claims.length} verified claims, ${report.rejected.length} rejected sentences.`,
      '## Document',
      [
        row('#', 'Line', 'Sources', 'Result'),
        row('--', '--', '--', '--'),
        ...report.lines.map(({ text, origin, sources, verification }, i) =>
          row(
            String(i + 1),
            escapeMarkdown(text),
            ids(sources),
            verification
              ? `${ORIGIN.claim} on attempt ${verification.attempt}: ${escapeMarkdown(verification.entailment?.reason ?? '')}`
              : ORIGIN[origin],
          ),
        ),
      ].join('\n'),
      '## Rejected sentences',
      report.rejected.length === 0
        ? 'None.'
        : [
            row('Claim', 'Sentence', 'Sources', 'Why', 'Then'),
            row('--', '--', '--', '--', '--'),
            ...report.rejected.map((verification) =>
              row(
                `${verification.claimId}, attempt ${verification.attempt}`,
                escapeMarkdown(verification.text),
                // Not necessarily IDs: a rejected claim may cite anything.
                escapeMarkdown(verification.sources.join(', ')) || '–',
                escapeMarkdown(reasons(verification)),
                verification.decision === 'regenerate' ? 'rewritten' : 'dropped',
              ),
            ),
          ].join('\n'),
      '## Unanswered requirements',
      report.unanswered.length === 0
        ? 'None.'
        : [
            'No verified sentence answers these, as far as the drafter declared. Skills, degrees and ' +
              'other lines copied from the knowledge base are not counted. The entries are found by ' +
              'keyword, which can miss some.\n',
            row('Requirement', 'Kind', 'Entries that may answer it'),
            row('--', '--', '--'),
            ...report.unanswered.map(({ kind, text, entries }) =>
              row(escapeMarkdown(text), kind, ids(entries)),
            ),
          ].join('\n'),
      '## Phrases copied from the posting',
      report.copied.length === 0
        ? 'None.'
        : [
            'A reader at the company may recognize these. Reword the entry they come from, or generate again.\n',
            row('Claim', 'Phrase'),
            row('--', '--'),
            ...report.copied.map(({ claimId, phrase }) => row(claimId, escapeMarkdown(phrase))),
          ].join('\n'),
      '## Cited entries',
      ...report.sources.map(
        ({ id, facts }) =>
          `### \`${id}\`\n\n${facts.map((fact) => `- ${escapeMarkdown(fact)}`).join('\n')}`,
      ),
    ].join('\n\n') + '\n'
  );
}

function reasons({ structural, numeric, entailment }: Verification): string {
  return [
    ...structural,
    ...numeric.map((raw) => `no cited source states ${raw}`),
    ...(entailment ? [`${entailment.verdict}: ${entailment.reason}`] : []),
  ].join('; ');
}
