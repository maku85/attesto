import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { z } from 'zod';
import { ClaudeCodeProvider, type Run } from '../src/llm/claude-code.ts';
import { createProvider } from '../src/llm/create.ts';
import { LlmError } from '../src/llm/provider.ts';
import { ReplayProvider } from '../src/llm/replay.ts';

const request = {
  model: 'claude-opus-5-5',
  system: 'system',
  prompt: 'prompt',
  schema: z.object({ kind: z.enum(['a', 'b']), items: z.array(z.string()).min(1) }),
};

/** Runs the provider against a canned `claude -p --output-format json` result. */
async function generate(result: object, code = 0) {
  let seen: { args: string[]; input: string } | undefined;
  const run: Run = (args, input) => {
    seen = { args, input };
    return Promise.resolve({ code, stdout: JSON.stringify(result), stderr: '' });
  };
  const answer = await new ClaudeCodeProvider(run).generate(request);
  return { answer, seen: seen! };
}
const success = (structured_output: unknown) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  structured_output,
});

it('sends the schema, model and system prompt, and returns the validated answer', async () => {
  const { answer, seen } = await generate(success({ kind: 'a', items: ['x'] }));
  expect(answer).toEqual({ kind: 'a', items: ['x'] });
  expect(seen.input).toBe('prompt');
  const flag = (name: string) => seen.args[seen.args.indexOf(name) + 1];
  expect(flag('--model')).toBe('claude-opus-5-5');
  expect(flag('--system-prompt')).toBe('system');
  expect(flag('--effort')).toBe('medium');
  expect(flag('--tools')).toBe('');
  expect(flag('--setting-sources')).toBe('');
  expect(JSON.parse(flag('--json-schema')!)).toMatchObject({
    additionalProperties: false,
    properties: { kind: { enum: ['a', 'b'] } },
  });
});

it.each([
  ['an error result', { subtype: 'error_max_turns', is_error: true }, 0, /error_max_turns/],
  ['a non-zero exit', success({ kind: 'a', items: ['x'] }), 1, /failed \(success\)/],
  ['a missing answer', { subtype: 'success', is_error: false }, 0, /no structured output/],
  ['a schema violation', success({ kind: 'a', items: [] }), 0, /does not match/],
])('rejects %s', async (_, result, code, error) => {
  await expect(generate(result, code)).rejects.toThrow(error);
});

it.each([
  ['a refusal', { subtype: 'success', is_error: true, stop_reason: 'refusal' }, true],
  [
    'an answer that never fits the schema',
    { subtype: 'error_max_structured_output_retries', is_error: true },
    true,
  ],
  [
    'a missing login',
    { subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' },
    false,
  ],
])('tells what the model did from what stopped Claude Code: %s', async (_, result, byModel) => {
  const error = await generate(result, 1).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  expect(error instanceof LlmError).toBe(byModel);
});

it('does not record a missing login as an answer', async () => {
  dir = mkdtempSync(join(tmpdir(), 'attesto-claude-'));
  const path = join(dir, 'recordings.jsonl');
  const ask = (result: object) => {
    const run: Run = () => Promise.resolve({ code: 0, stdout: JSON.stringify(result), stderr: '' });
    return new ReplayProvider(path, new ClaudeCodeProvider(run)).generate(request);
  };
  await expect(ask({ is_error: true, result: 'Not logged in' })).rejects.toThrow(/Not logged in/);
  const answer = { kind: 'a', items: ['x'] };
  expect(await ask(success(answer))).toEqual(answer);
});

it('rejects output that is not JSON', async () => {
  const run: Run = () => Promise.resolve({ code: 1, stdout: '', stderr: 'Not logged in' });
  await expect(new ClaudeCodeProvider(run).generate(request)).rejects.toThrow(/Not logged in/);
});

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  delete process.env.ATTESTO_CLAUDE_BIN;
  delete process.env.ATTESTO_PROVIDER;
});

it('starts the binary named by ATTESTO_CLAUDE_BIN and passes the prompt on stdin', async () => {
  dir = mkdtempSync(join(tmpdir(), 'attesto-claude-'));
  const bin = join(dir, 'claude');
  writeFileSync(
    bin,
    `#!/usr/bin/env node
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify({ is_error: false, structured_output: { kind: 'b', items: [input] } }));
});
`,
  );
  chmodSync(bin, 0o755);
  process.env.ATTESTO_CLAUDE_BIN = bin;
  expect(await new ClaudeCodeProvider().generate(request)).toEqual({
    kind: 'b',
    items: ['prompt'],
  });
});

it('reports a binary that exits without reading the prompt', async () => {
  dir = mkdtempSync(join(tmpdir(), 'attesto-claude-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, '#!/bin/sh\nexec 0<&-\necho "Not logged in" >&2\nsleep 0.2\nexit 1\n');
  chmodSync(bin, 0o755);
  process.env.ATTESTO_CLAUDE_BIN = bin;
  await expect(
    new ClaudeCodeProvider().generate({ ...request, prompt: 'x'.repeat(1_000_000) }),
  ).rejects.toThrow(/Not logged in/);
});

it('reports a binary that cannot be started', async () => {
  process.env.ATTESTO_CLAUDE_BIN = '/does/not/exist/claude';
  await expect(new ClaudeCodeProvider().generate(request)).rejects.toThrow(
    /Cannot start Claude Code/,
  );
});

it('chooses the provider from ATTESTO_PROVIDER', () => {
  process.env.ATTESTO_PROVIDER = 'claude-code';
  expect(createProvider()).toBeInstanceOf(ClaudeCodeProvider);
  process.env.ATTESTO_PROVIDER = 'openai';
  expect(() => createProvider()).toThrow(/anthropic or claude-code/);
});
