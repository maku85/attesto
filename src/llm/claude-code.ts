import { spawn } from 'node:child_process';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { LlmError, type LlmProvider, type LlmRequest } from './provider.ts';

export type RunResult = { code: number | null; stdout: string; stderr: string };
export type Run = (args: string[], input: string) => Promise<RunResult>;

/**
 * Sends each request through Claude Code in print mode (`claude -p`), so that it counts against a
 * Claude subscription instead of an API key. Same model, effort and JSON schema as the API provider.
 */
export class ClaudeCodeProvider implements LlmProvider {
  readonly #run: Run;

  constructor(run: Run = runClaude(process.env.ATTESTO_CLAUDE_BIN || 'claude')) {
    this.#run = run;
  }

  async generate<T>({ model, system, prompt, schema }: LlmRequest<T>): Promise<T> {
    const format = zodOutputFormat(schema);
    const args = [
      '--print',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(format.schema),
      '--model',
      model,
      '--effort',
      'medium',
      '--system-prompt',
      system,
      // Nothing but the request: no tools, no CLAUDE.md or settings, no MCP servers, no saved session.
      '--tools',
      '',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
    ];
    const { code, stdout, stderr } = await this.#run(args, prompt);
    let result: {
      is_error?: boolean;
      subtype?: string;
      result?: string;
      structured_output?: unknown;
    };
    try {
      result = JSON.parse(stdout);
    } catch {
      throw new LlmError(
        `Claude Code exited with ${code}: ${(stderr || stdout).trim().slice(0, 500)}`,
      );
    }
    if (result.is_error || code !== 0) {
      throw new LlmError(
        `Claude Code failed (${result.subtype ?? code}): ${result.result ?? ''}`.trim(),
      );
    }
    if (result.structured_output === undefined) {
      throw new LlmError(`${model} returned no structured output through Claude Code`);
    }
    try {
      return format.parse(JSON.stringify(result.structured_output));
    } catch (error) {
      throw new LlmError(`${model} returned an answer that does not match the schema`, {
        cause: error,
      });
    }
  }
}

function runClaude(bin: string): Run {
  return (args, input) =>
    new Promise((resolve, reject) => {
      const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', (error) =>
        reject(
          new LlmError(`Cannot start Claude Code (${bin}): ${error.message}`, { cause: error }),
        ),
      );
      child.on('close', (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    });
}
