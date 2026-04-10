import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { GuildSettings, SettingsFile } from "./types.js";

const settingsPath = join(process.cwd(), "data", "guild-settings.json");

function createDefaultGuildSettings(): GuildSettings {
  return {
    maleRoleId: null,
    femaleRoleId: null
  };
}

function ensureStorageFile(): void {
  const directory = dirname(settingsPath);

  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
  }

  if (!existsSync(settingsPath)) {
    writeFileSync(settingsPath, "{}\n", "utf8");
  }
}

function readSettings(): SettingsFile {
  ensureStorageFile();

  try {
    const raw = readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw) as SettingsFile;
    return parsed;
  } catch {
    return {};
  }
}

function writeSettings(settings: SettingsFile): void {
  ensureStorageFile();
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
}

export function getGuildSettings(guildId: string): GuildSettings {
  const settings = readSettings();
  return settings[guildId] ?? createDefaultGuildSettings();
}

export function updateGuildSettings(
  guildId: string,
  updater: (current: GuildSettings) => GuildSettings
): GuildSettings {
  const settings = readSettings();
  const current = settings[guildId] ?? createDefaultGuildSettings();
  const next = updater(current);
  settings[guildId] = next;
  writeSettings(settings);
  return next;
}
