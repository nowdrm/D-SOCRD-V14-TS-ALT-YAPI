export type PunishmentType = "ban" | "kick" | "derank";

export type GuardPanelPage = "genel" | "rol" | "kanal" | "ekstra" | "guvenli";

export type GuardProtectionKey =
  | "everyoneMention"
  | "inviteLink"
  | "linkProtection"
  | "capsLock"
  | "botAdd"
  | "banAdd"
  | "kickMember"
  | "guildUpdate"
  | "emojiCreate"
  | "emojiDelete"
  | "emojiUpdate"
  | "webhookCreate"
  | "webhookDelete"
  | "webhookUpdate"
  | "roleCreate"
  | "roleDelete"
  | "roleUpdate"
  | "roleGive"
  | "roleRemove"
  | "channelCreate"
  | "channelDelete"
  | "channelUpdate";

export type GuardProtections = Record<GuardProtectionKey, boolean>;

export type GuildGuardSettings = {
  logChannelId: string | null;
  safeUsers: string[];
  punishment: PunishmentType;
  protections: GuardProtections;
};

export type SettingsFile = Record<string, GuildGuardSettings>;
