import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { GuildGuardSettings, SettingsFile } from "./types.js";

const settingsPath = join(process.cwd(), "data", "guild-settings.json");

function decodeBotIdFromToken(token: string): string | null {
  const [encodedId] = token.trim().split(".");

  if (!encodedId) {
    return null;
  }

  try {
    return Buffer.from(encodedId, "base64url").toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

function parseBotIdFromEnvFile(envPath: string): string | null {
  if (!existsSync(envPath)) {
    return null;
  }

  try {
    const content = readFileSync(envPath, "utf8");

    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();

      if (!trimmed.startsWith("BOT_TOKEN=")) {
        continue;
      }

      const token = trimmed.slice("BOT_TOKEN=".length).trim();
      return decodeBotIdFromToken(token);
    }
  } catch {
    return null;
  }

  return null;
}

function getWorkspaceBotIds(): string[] {
  const botIds = new Set<string>();
  const currentBotId = decodeBotIdFromToken(process.env.BOT_TOKEN?.trim() ?? "");

  if (currentBotId) {
    botIds.add(currentBotId);
  }

  const workspaceRoot = dirname(process.cwd());

  try {
    const entries = readdirSync(workspaceRoot, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }

      const botId = parseBotIdFromEnvFile(join(workspaceRoot, entry.name, ".env"));

      if (botId) {
        botIds.add(botId);
      }
    }
  } catch {
    return [...botIds];
  }

  return [...botIds];
}

export function createDefaultGuardSettings(): GuildGuardSettings {
  return {
    logChannelId: null,
    safeUsers: [],
    punishment: "ban",
    protections: {
      everyoneMention: true,
      inviteLink: true,
      linkProtection: true,
      capsLock: true,
      botAdd: true,
      banAdd: true,
      kickMember: true,
      guildUpdate: true,
      emojiCreate: true,
      emojiDelete: true,
      emojiUpdate: true,
      webhookCreate: true,
      webhookDelete: true,
      webhookUpdate: true,
      roleCreate: true,
      roleDelete: true,
      roleUpdate: true,
      roleGive: true,
      roleRemove: true,
      channelCreate: true,
      channelDelete: true,
      channelUpdate: true
    }
  };
}

function normalizeGuildSettings(settings?: Partial<GuildGuardSettings>): GuildGuardSettings {
  const defaults = createDefaultGuardSettings();
  const workspaceBotIds = getWorkspaceBotIds();

  return {
    logChannelId: settings?.logChannelId ?? defaults.logChannelId,
    safeUsers: Array.isArray(settings?.safeUsers)
      ? [...new Set([...settings.safeUsers, ...workspaceBotIds])]
      : [...new Set([...defaults.safeUsers, ...workspaceBotIds])],
    punishment:
      settings?.punishment === "ban" || settings?.punishment === "kick" || settings?.punishment === "derank"
        ? settings.punishment
        : defaults.punishment,
    protections: {
      ...defaults.protections,
      ...(settings?.protections ?? {})
    }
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
    return JSON.parse(raw) as SettingsFile;
  } catch {
    return {};
  }
}

function writeSettings(settings: SettingsFile): void {
  ensureStorageFile();
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
}

export function getGuildSettings(guildId: string): GuildGuardSettings {
  const settings = readSettings();
  return normalizeGuildSettings(settings[guildId]);
}

export function updateGuildSettings(
  guildId: string,
  updater: (current: GuildGuardSettings) => GuildGuardSettings
): GuildGuardSettings {
  const settings = readSettings();
  const current = normalizeGuildSettings(settings[guildId]);
  const next = normalizeGuildSettings(updater(current));
  settings[guildId] = next;
  writeSettings(settings);
  return next;
}
