import { describe, expect, it } from "vitest";
import { HOST_CONTRACT_VERSIONS, validateHostVersions, type HostEngine } from "./engine-loader.js";

describe("versões do host", () => {
  const binding = Object.fromEntries(
    Object.entries(HOST_CONTRACT_VERSIONS).map(([name, version]) => [name, () => version]),
  ) as Partial<HostEngine>;

  it("aceita os contratos independentes esperados", () => {
    expect(() => validateHostVersions(binding)).not.toThrow();
  });

  it("recusa versão ausente ou incompatível", () => {
    expect(() => validateHostVersions({ ...binding, toolResultContractVersion: () => 1 })).toThrow(/toolResult/);
    expect(() => validateHostVersions({ ...binding, modelToolLoopContractVersion: undefined })).toThrow(/modelToolLoop/);
  });
});
