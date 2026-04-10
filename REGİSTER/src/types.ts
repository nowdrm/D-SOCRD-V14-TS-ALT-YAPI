export type RegisterSettings = {
  maleRoleId: string | null;
  femaleRoleId: string | null;
};

export type GuildSettings = RegisterSettings;

export type SettingsFile = Record<string, GuildSettings>;

export type PendingRegisterPanel = {
  guildId: string;
  createdBy: string;
  createdAt: number;
};
