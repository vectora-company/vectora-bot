export interface EnginePin {
  repository: string;
  revision: string;
  bindingPath: string;
  chatContractVersion: number;
}
export function readEnginePin(root: string): EnginePin;
export function userDataDir(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform, home?: string): string;
export function preparedEngineDir(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform, home?: string): string;
export function preparedManifest(target: string): string;
