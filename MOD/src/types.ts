export type WarningEntry = {
  id: number;
  userId: string;
  moderatorId: string;
  reason: string;
  createdAt: number;
};

export type ModerationCaseAction =
  | "ban"
  | "kick"
  | "timeout"
  | "untimeout"
  | "warn"
  | "unwarn"
  | "clear"
  | "lock"
  | "unlock"
  | "slowmode"
  | "nickname"
  | "modlog";

export type ModerationCase = {
  id: number;
  action: ModerationCaseAction;
  moderatorId: string;
  targetId: string | null;
  reason: string;
  details: string[];
  createdAt: number;
};

export type GuildModerationState = {
  logChannelId: string | null;
  nextCaseId: number;
  nextWarningId: number;
  warnings: WarningEntry[];
  cases: ModerationCase[];
};

export type SettingsFile = Record<string, GuildModerationState>;
