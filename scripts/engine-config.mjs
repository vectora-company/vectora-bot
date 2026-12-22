import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export function readEnginePin(root) {
  const pin = JSON.parse(readFileSync(join(root, "engine.json"), "utf8"));
  if (!pin.repository || !/^[a-f0-9]{40}$/.test(pin.revision) ||
      !pin.bindingPath || !Number.isInteger(pin.chatContractVersion) || pin.chatContractVersion < 1) {
    throw new Error("engine.json requires repository, full revision, bindingPath and chatContractVersion");
  }
  return pin;
}

export function userDataDir(env = process.env, platform = process.platform, home = homedir()) {
  if (platform === "win32") return env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local");
  if (platform === "darwin") return join(home, "Library", "Application Support");
  return env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
}

export function preparedEngineDir(env = process.env, platform = process.platform, home = homedir()) {
  return env.VECTORA_ENGINE_HOME?.trim()
    ? resolve(env.VECTORA_ENGINE_HOME.trim())
    : join(userDataDir(env, platform, home), "vectora-bot", "engine");
}

export function preparedManifest(target) {
  return join(dirname(target), basename(target) + ".prepared.json");
}
