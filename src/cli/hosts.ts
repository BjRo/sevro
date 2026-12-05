import type { HostAdapter } from "../host-contract/index";
import {
  codexAgentConcurrency,
  createClaudeHost,
  createCodexHost,
} from "../hosts/index";
import { InvocationError, type Invocation } from "./invocation";
import { loadHost } from "./loading";

export async function selectedConcurrency(
  invocation: Invocation,
  configRoot: string,
): Promise<number | null> {
  return [
    invocation.codex,
    invocation.semanticCodex,
    invocation.advisoryCodex,
  ].some(Boolean)
    ? codexAgentConcurrency(configRoot)
    : null;
}

export async function candidateHost(
  invocation: Invocation,
  agentConcurrencyLimit: number | null,
): Promise<HostAdapter> {
  if (invocation.codex)
    return retainExecutable(
      createCodexHost({ ...invocation.codex, agentConcurrencyLimit }),
      invocation.codex.binary,
    );
  if (invocation.claude)
    return retainExecutable(
      createClaudeHost(invocation.claude),
      invocation.claude.binary,
    );
  if (!invocation.adapterModule)
    throw new InvocationError("missing --adapter-module or --host");
  return loadHost(invocation.adapterModule);
}

export async function secondaryHost(
  module: string | undefined,
  codex: Invocation["semanticCodex"],
  agentConcurrencyLimit: number | null,
  claude: Invocation["semanticClaude"],
): Promise<HostAdapter | undefined> {
  if (module) return loadHost(module);
  if (codex)
    return retainExecutable(
      createCodexHost({ ...codex, agentConcurrencyLimit }),
      codex.binary,
    );
  if (claude) return retainExecutable(createClaudeHost(claude), claude.binary);
  return undefined;
}

function retainExecutable(host: HostAdapter, binary: string): HostAdapter {
  return {
    ...host,
    configuration: { ...host.configuration, "sevro.host.executable": binary },
  };
}
