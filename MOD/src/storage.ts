import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  GuildModerationState,
  ModerationCase,
  ModerationCaseAction,
  SettingsFile,
  WarningEntry
} from "./types.js";

const storagePath = join(process.cwd(), "data", "moderation.json");

export function createDefaultGuildState(): GuildModerationState {
  return {
    logChannelId: null,
    nextCaseId: 1,
    nextWarningId: 1,
    warnings: [],
    cases: []
  };
}

function ensureStorageFile(): void {
  const directory = dirname(storagePath);

  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
  }

  if (!existsSync(storagePath)) {
    writeFileSync(storagePath, "{}\n", "utf8");
  }
}

function readSettings(): SettingsFile {
  ensureStorageFile();

  try {
    const raw = readFileSync(storagePath, "utf8");
    return JSON.parse(raw) as SettingsFile;
  } catch {
    return {};
  }
}

function writeSettings(settings: SettingsFile): void {
  ensureStorageFile();
  writeFileSync(storagePath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
}

export function getGuildState(guildId: string): GuildModerationState {
  const settings = readSettings();
  return settings[guildId] ?? createDefaultGuildState();
}

export function updateGuildState(
  guildId: string,
  updater: (current: GuildModerationState) => GuildModerationState
): GuildModerationState {
  const settings = readSettings();
  const current = settings[guildId] ?? createDefaultGuildState();
  const next = updater(current);
  settings[guildId] = next;
  writeSettings(settings);
  return next;
}

export function setLogChannel(guildId: string, channelId: string | null): GuildModerationState {
  return updateGuildState(guildId, (current) => ({
    ...current,
    logChannelId: channelId
  }));
}

export function addWarning(
  guildId: string,
  userId: string,
  moderatorId: string,
  reason: string
): WarningEntry {
  let createdWarning: WarningEntry | null = null;

  updateGuildState(guildId, (current) => {
    const warning: WarningEntry = {
      id: current.nextWarningId,
      userId,
      moderatorId,
      reason,
      createdAt: Date.now()
    };

    createdWarning = warning;

    return {
      ...current,
      nextWarningId: current.nextWarningId + 1,
      warnings: [...current.warnings, warning]
    };
  });

  if (!createdWarning) {
    throw new Error("Uyarı kaydı oluşturulamadı.");
  }

  return createdWarning;
}

export function removeWarning(guildId: string, warningId: number): WarningEntry | null {
  let removedWarning: WarningEntry | null = null;

  updateGuildState(guildId, (current) => {
    const warning = current.warnings.find((entry) => entry.id === warningId) ?? null;

    if (!warning) {
      return current;
    }

    removedWarning = warning;

    return {
      ...current,
      warnings: current.warnings.filter((entry) => entry.id !== warningId)
    };
  });

  return removedWarning;
}

export function addCase(
  guildId: string,
  action: ModerationCaseAction,
  moderatorId: string,
  targetId: string | null,
  reason: string,
  details: string[]
): ModerationCase {
  let createdCase: ModerationCase | null = null;

  updateGuildState(guildId, (current) => {
    const moderationCase: ModerationCase = {
      id: current.nextCaseId,
      action,
      moderatorId,
      targetId,
      reason,
      details,
      createdAt: Date.now()
    };

    createdCase = moderationCase;

    return {
      ...current,
      nextCaseId: current.nextCaseId + 1,
      cases: [...current.cases.slice(-199), moderationCase]
    };
  });

  if (!createdCase) {
    throw new Error("Moderasyon vakası oluşturulamadı.");
  }

  return createdCase;
}

export function getCase(guildId: string, caseId: number): ModerationCase | null {
  const state = getGuildState(guildId);
  return state.cases.find((entry) => entry.id === caseId) ?? null;
}
