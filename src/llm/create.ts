import { AnthropicProvider } from './anthropic.ts';
import { ClaudeCodeProvider } from './claude-code.ts';
import type { LlmProvider } from './provider.ts';

export type ProviderName = 'anthropic' | 'claude-code';

export function resolveProviderName(): ProviderName {
  const name = process.env.ATTESTO_PROVIDER || 'anthropic';
  if (name === 'anthropic' || name === 'claude-code') return name;
  throw new Error(`ATTESTO_PROVIDER must be anthropic or claude-code, not ${name}`);
}

export function createProvider(): LlmProvider {
  return resolveProviderName() === 'claude-code'
    ? new ClaudeCodeProvider()
    : new AnthropicProvider();
}
