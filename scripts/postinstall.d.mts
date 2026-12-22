export interface EngineSetupPlan {
  packageRoot: string;
  repository: string;
  revision: string;
  bindingPath: string;
  chatContractVersion: number;
  target: string;
  bindingDir: string;
  skip: string | null;
  dryRun: boolean;
}

export function readEnginePin(root?: string): {
  repository: string;
  revision: string;
  bindingPath: string;
  chatContractVersion: number;
};

export function userDataDir(
  env?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform,
  home?: string,
): string;

export function planSetup(
  env?: NodeJS.ProcessEnv,
  options?: { packageRoot?: string; platform?: NodeJS.Platform; home?: string; force?: boolean },
): EngineSetupPlan;

export function setupEngine(
  env?: NodeJS.ProcessEnv,
  options?: { packageRoot?: string; platform?: NodeJS.Platform; home?: string; force?: boolean },
): EngineSetupPlan;

export function prepareClone(plan: EngineSetupPlan): void;
