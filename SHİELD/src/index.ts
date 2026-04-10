import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  Client,
  ContainerBuilder,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  Guild,
  GuildBasedChannel,
  GuildChannel,
  GuildMember,
  Message,
  MessageFlags,
  Role,
  TextChannel,
  TextDisplayBuilder,
  UserSelectMenuBuilder,
  channelMention,
  inlineCode,
  userMention
} from "discord.js";
import { config } from "./config.js";
import { createDefaultGuardSettings, getGuildSettings, updateGuildSettings } from "./storage.js";
import type { GuardPanelPage, GuardProtectionKey, GuildGuardSettings, PunishmentType } from "./types.js";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildExpressions,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const ROLE_PROTECTIONS: GuardProtectionKey[] = [
  "roleCreate",
  "roleDelete",
  "roleUpdate",
  "roleGive",
  "roleRemove"
];

const GENERAL_PROTECTIONS: GuardProtectionKey[] = [
  "everyoneMention",
  "inviteLink",
  "linkProtection",
  "capsLock"
];

const CHANNEL_PROTECTIONS: GuardProtectionKey[] = [
  "channelCreate",
  "channelDelete",
  "channelUpdate"
];

const EXTRA_PROTECTIONS: GuardProtectionKey[] = [
  "botAdd",
  "banAdd",
  "kickMember",
  "guildUpdate",
  "emojiCreate",
  "emojiDelete",
  "emojiUpdate",
  "webhookCreate",
  "webhookDelete",
  "webhookUpdate"
];

const PROTECTION_LABELS: Record<GuardProtectionKey, string> = {
  everyoneMention: "@everyone ve @here",
  inviteLink: "Davet linki",
  linkProtection: "Link korumasi",
  capsLock: "Caps lock korumasi",
  botAdd: "Bot ekleme",
  banAdd: "Ban atma",
  kickMember: "Sunucudan atma",
  guildUpdate: "Sunucu ayarlari",
  emojiCreate: "Emoji olusturma",
  emojiDelete: "Emoji silme",
  emojiUpdate: "Emoji guncelleme",
  webhookCreate: "Webhook olusturma",
  webhookDelete: "Webhook silme",
  webhookUpdate: "Webhook guncelleme",
  roleCreate: "Rol oluşturma",
  roleDelete: "Rol silme",
  roleUpdate: "Rol güncelleme",
  roleGive: "Rol verme",
  roleRemove: "Rol alma",
  channelCreate: "Kanal oluşturma",
  channelDelete: "Kanal silme",
  channelUpdate: "Kanal güncelleme"
};

const punishmentCooldown = new Map<string, number>();
const panelSessions = new Map<string, GuardPanelSession>();
const auditActionCooldown = new Map<string, number>();
const INVITE_LINK_REGEX =
  /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite|invite\.gg)\/[a-z0-9-]+|(^|\s)\.gg\/\S+/i;
const GENERIC_LINK_REGEX =
  /\b(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\/\S*)?/i;
const CAPS_LETTER_REGEX = /[A-Za-zÇĞİIÖŞÜçğıöşü]/g;
const CAPS_UPPERCASE_REGEX = /[A-ZÇĞİIÖŞÜ]/g;

const PANEL_LABELS: Record<GuardPanelPage, string> = {
  genel: "Genel Ayarlar",
  ekstra: "Ekstra Korumalar",
  rol: "Rol Korumaları",
  kanal: "Kanal Korumaları",
  guvenli: "Whitelist"
};

type GuardableChannel = GuildBasedChannel & {
  clone: GuildChannel["clone"];
  edit: GuildChannel["edit"];
  parentId: string | null;
  permissionOverwrites: GuildChannel["permissionOverwrites"];
  rawPosition: number;
  setParent: GuildChannel["setParent"];
  setPosition: GuildChannel["setPosition"];
};

type GuardPanelSession = {
  guildId: string;
  openedBy: string;
  page: GuardPanelPage;
  safePage: number;
  note: string | null;
};

type SafePageData = {
  items: string[];
  page: number;
  totalPages: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isOwnerId(userId: string): boolean {
  return config.ownerIds.includes(userId);
}

function isController(guild: Guild, userId: string): boolean {
  return isOwnerId(userId) || guild.ownerId === userId;
}

function createEmbed(title: string, description: string, color = 0x2f3136): EmbedBuilder {
  return new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setTimestamp();
}

function createNoticeContainer(title: string, lines: string[]): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(0x2b2d31);

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}`));

  for (const line of lines) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(line));
  }

  return container;
}

async function replyWithContainer(message: Message<true>, title: string, lines: string[]) {
  await message.reply({
    components: [createNoticeContainer(title, lines)],
    flags: MessageFlags.IsComponentsV2
  });
}

function parseCommand(message: Message<true>) {
  if (!message.content.startsWith(config.prefix)) {
    return null;
  }

  const raw = message.content.slice(config.prefix.length).trim();

  if (!raw) {
    return null;
  }

  const [root] = raw.split(/\s+/);
  return {
    root: root.toLowerCase()
  };
}

function formatProtectionState(enabled: boolean): string {
  return enabled ? "Açık" : "Kapalı";
}

function formatPunishment(mode: PunishmentType): string {
  if (mode === "ban") {
    return "Ban";
  }

  if (mode === "kick") {
    return "Sunucudan at";
  }

  return "Yetkileri al";
}

function nextPunishment(mode: PunishmentType): PunishmentType {
  if (mode === "ban") {
    return "kick";
  }

  if (mode === "kick") {
    return "derank";
  }

  return "ban";
}

function getSafePageData(safeUsers: string[], requestedPage: number): SafePageData {
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(safeUsers.length / pageSize));
  const page = Math.min(Math.max(requestedPage, 0), totalPages - 1);

  return {
    items: safeUsers.slice(page * pageSize, page * pageSize + pageSize),
    page,
    totalPages
  };
}

function isGuildTextChannel(channel: GuildBasedChannel | null): channel is TextChannel {
  return Boolean(channel && channel.isTextBased() && "send" in channel);
}

function summarizeMessageContent(content: string): string {
  const normalized = content.replace(/\s+/g, " ").trim();

  if (!normalized) {
    return "Mesaj içeriği boş.";
  }

  if (normalized.length <= 140) {
    return normalized;
  }

  return `${normalized.slice(0, 137)}...`;
}

function containsInviteLink(content: string): boolean {
  return INVITE_LINK_REGEX.test(content);
}

function containsGenericLink(content: string): boolean {
  return GENERIC_LINK_REGEX.test(content);
}

function hasExcessiveCaps(content: string): boolean {
  const letters = content.match(CAPS_LETTER_REGEX) ?? [];

  if (letters.length < 8) {
    return false;
  }

  const uppercaseLetters = content.match(CAPS_UPPERCASE_REGEX) ?? [];
  return uppercaseLetters.length >= 6 && uppercaseLetters.length / letters.length >= 0.7;
}

function isGuardedGuildChannel(channel: GuildBasedChannel | null): channel is GuardableChannel {
  return Boolean(
    channel &&
      !channel.isThread() &&
      "permissionOverwrites" in channel &&
      "clone" in channel &&
      "rawPosition" in channel
  );
}

function getEnabledProtectionCount(settings: GuildGuardSettings): number {
  return Object.values(settings.protections).filter(Boolean).length;
}

function createToggleButton(customId: string, label: string, enabled: boolean): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(`${label}: ${enabled ? "Açık" : "Kapalı"}`)
    .setStyle(enabled ? ButtonStyle.Success : ButtonStyle.Danger);
}

function createPanelSession(messageId: string, guildId: string, openedBy: string): GuardPanelSession {
  const session: GuardPanelSession = {
    guildId,
    openedBy,
    page: "genel",
    safePage: 0,
    note: "Panel açıldı."
  };

  panelSessions.set(messageId, session);
  return session;
}

function getPanelSession(messageId: string, guildId: string, openedBy: string): GuardPanelSession {
  return panelSessions.get(messageId) ?? createPanelSession(messageId, guildId, openedBy);
}

function createNavigationRow(session: GuardPanelSession): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("guard:page:genel")
      .setLabel("Genel")
      .setStyle(session.page === "genel" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("guard:page:rol")
      .setLabel("Rol")
      .setStyle(session.page === "rol" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("guard:page:kanal")
      .setLabel("Kanal")
      .setStyle(session.page === "kanal" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("guard:page:guvenli")
      .setLabel("Whitelist")
      .setStyle(session.page === "guvenli" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("guard:page:ekstra")
      .setLabel("Ekstra")
      .setStyle(session.page === "ekstra" ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );
}

function createGeneralRows(settings: GuildGuardSettings): ActionRowBuilder<any>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      createToggleButton("guard:toggle:everyoneMention", "@everyone ve @here", settings.protections.everyoneMention),
      createToggleButton("guard:toggle:inviteLink", "Davet linki", settings.protections.inviteLink),
      createToggleButton("guard:toggle:linkProtection", "Link korumasi", settings.protections.linkProtection),
      createToggleButton("guard:toggle:capsLock", "Caps lock", settings.protections.capsLock),
      new ButtonBuilder()
        .setCustomId("guard:punishment:cycle")
        .setLabel(`Ceza Türü: ${formatPunishment(settings.punishment)}`)
        .setStyle(ButtonStyle.Primary)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("guard:all:on")
        .setLabel("Tümünü Aç")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("guard:all:off")
        .setLabel("Tümünü Kapat")
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId("guard:log:clear")
        .setLabel("Log Kanalını Temizle")
        .setStyle(ButtonStyle.Secondary)
    ),
    new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId("guard:log:select")
        .setPlaceholder("Log kanalı seç")
        .setMinValues(1)
        .setMaxValues(1)
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    )
  ];
}

function createRoleRows(settings: GuildGuardSettings): ActionRowBuilder<any>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      createToggleButton("guard:toggle:roleCreate", "Rol oluşturma", settings.protections.roleCreate),
      createToggleButton("guard:toggle:roleDelete", "Rol silme", settings.protections.roleDelete),
      createToggleButton("guard:toggle:roleUpdate", "Rol güncelleme", settings.protections.roleUpdate),
      createToggleButton("guard:toggle:roleGive", "Rol verme", settings.protections.roleGive),
      createToggleButton("guard:toggle:roleRemove", "Rol alma", settings.protections.roleRemove)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("guard:group:role:on")
        .setLabel("Rolleri Aç")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("guard:group:role:off")
        .setLabel("Rolleri Kapat")
        .setStyle(ButtonStyle.Danger)
    )
  ];
}

function createChannelRows(settings: GuildGuardSettings): ActionRowBuilder<any>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      createToggleButton("guard:toggle:channelCreate", "Kanal oluşturma", settings.protections.channelCreate),
      createToggleButton("guard:toggle:channelDelete", "Kanal silme", settings.protections.channelDelete),
      createToggleButton("guard:toggle:channelUpdate", "Kanal güncelleme", settings.protections.channelUpdate)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("guard:group:channel:on")
        .setLabel("Kanalları Aç")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("guard:group:channel:off")
        .setLabel("Kanalları Kapat")
        .setStyle(ButtonStyle.Danger)
    )
  ];
}

function createExtraRows(settings: GuildGuardSettings): ActionRowBuilder<any>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      createToggleButton("guard:toggle:botAdd", "Bot ekleme", settings.protections.botAdd),
      createToggleButton("guard:toggle:banAdd", "Ban atma", settings.protections.banAdd),
      createToggleButton("guard:toggle:kickMember", "Sunucudan atma", settings.protections.kickMember),
      createToggleButton("guard:toggle:guildUpdate", "Sunucu ayarlari", settings.protections.guildUpdate),
      createToggleButton("guard:toggle:emojiCreate", "Emoji olusturma", settings.protections.emojiCreate)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      createToggleButton("guard:toggle:emojiDelete", "Emoji silme", settings.protections.emojiDelete),
      createToggleButton("guard:toggle:emojiUpdate", "Emoji guncelleme", settings.protections.emojiUpdate),
      createToggleButton("guard:toggle:webhookCreate", "Webhook olusturma", settings.protections.webhookCreate),
      createToggleButton("guard:toggle:webhookDelete", "Webhook silme", settings.protections.webhookDelete),
      createToggleButton("guard:toggle:webhookUpdate", "Webhook guncelleme", settings.protections.webhookUpdate)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("guard:group:extra:on")
        .setLabel("Ekstralari Ac")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("guard:group:extra:off")
        .setLabel("Ekstralari Kapat")
        .setStyle(ButtonStyle.Danger)
    )
  ];
}

function createSafeRows(safePageData: SafePageData): ActionRowBuilder<any>[] {
  const rows: ActionRowBuilder<any>[] = [
    new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId("guard:safe:add")
        .setPlaceholder("Whitelist'e kullanici ekle")
        .setMinValues(1)
        .setMaxValues(1)
    )
  ];

  if (safePageData.items.length > 0) {
    rows.push(
      new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId("guard:safe:remove-select")
          .setPlaceholder("Whitelist'ten kullanici cikar")
          .setMinValues(1)
          .setMaxValues(1)
      )
    );
  }

  if (safePageData.items.length > 0) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...safePageData.items.map((userId, index) =>
          new ButtonBuilder()
            .setCustomId(`guard:safe:remove:${userId}`)
            .setLabel(`Cikar ${index + 1}`)
            .setStyle(ButtonStyle.Danger)
        )
      )
    );
  }

  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("guard:safe:page:prev")
        .setLabel("Onceki")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePageData.page === 0),
      new ButtonBuilder()
        .setCustomId("guard:safe:page:next")
        .setLabel("Sonraki")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePageData.page >= safePageData.totalPages - 1),
      new ButtonBuilder()
        .setCustomId("guard:safe:clear")
        .setLabel("Whitelist'i Temizle")
        .setStyle(ButtonStyle.Danger)
        .setDisabled(safePageData.items.length === 0)
    )
  );

  return rows;
}

function buildGeneralDescription(settings: GuildGuardSettings, session: GuardPanelSession): string {
  const totalProtectionCount = Object.keys(settings.protections).length;

  return [
    "Bu panelden bütün guard ayarlarını yönetebilirsin.",
    "",
    `Aktif sayfa: **${PANEL_LABELS[session.page]}**`,
    `Log kanalı: ${settings.logChannelId ? channelMention(settings.logChannelId) : "Ayarlanmadı"}`,
    `Ceza türü: **${formatPunishment(settings.punishment)}**`,
    `Açık koruma sayısı: **${getEnabledProtectionCount(settings)}/${totalProtectionCount}**`,
    `Whitelist kullanici sayisi: **${settings.safeUsers.length}**`,
    ...GENERAL_PROTECTIONS.map(
      (key) => `${PROTECTION_LABELS[key]}: **${formatProtectionState(settings.protections[key])}**`
    ),
    `Owner ID listesi: ${config.ownerIds.map((id) => inlineCode(id)).join(", ")}`,
    "",
    `Son işlem: ${session.note ?? "Henüz bir işlem yapılmadı."}`
  ].join("\n");
}

function buildProtectionDescription(
  title: string,
  keys: GuardProtectionKey[],
  settings: GuildGuardSettings,
  session: GuardPanelSession
): string {
  return [
    `${title} sayfasındasın.`,
    "",
    ...keys.map((key) => `${PROTECTION_LABELS[key]}: **${formatProtectionState(settings.protections[key])}**`),
    "",
    `Son işlem: ${session.note ?? "Henüz bir işlem yapılmadı."}`
  ].join("\n");
}

function buildSafeDescription(
  settings: GuildGuardSettings,
  session: GuardPanelSession,
  safePageData: SafePageData
): string {
  const safeLines =
    safePageData.items.length > 0
      ? safePageData.items.map((userId, index) => `${index + 1}. ${userMention(userId)}`)
      : ["Whitelist'te henuz kullanici yok."];

  return [
    "Whitelist listesi buradan yonetilir.",
    "Whitelist'e eklenen kullanicilar tum korumalardan muaftir.",
    "Secim menuleri ile kullanici ekleyip cikarabilir, asagidaki butonlarla hizli islem yapabilirsin.",
    "",
    `Toplam kayit: **${settings.safeUsers.length}**`,
    `Sayfa: **${safePageData.page + 1}/${safePageData.totalPages}**`,
    ...safeLines,
    "",
    `Son islem: ${session.note ?? "Henuz bir islem yapilmadi."}`
  ].join("\n");
}

function createGuardPanelContainer(
  settings: GuildGuardSettings,
  session: GuardPanelSession,
  description: string,
  color: number,
  rows: ActionRowBuilder<any>[]
): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(color);

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent("## Shield Guard Paneli"));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(description));

  for (const row of rows) {
    container.addActionRowComponents(row);
  }

  return container;
}

async function buildGuardPanelPayload(guild: Guild, session: GuardPanelSession) {
  const settings = getGuildSettings(guild.id);
  const safePageData = getSafePageData(settings.safeUsers, session.safePage);
  session.safePage = safePageData.page;
  const components: ActionRowBuilder<any>[] = [createNavigationRow(session)];
  let description = "";
  let color = 0x5865f2;

  if (session.page === "genel") {
    description = buildGeneralDescription(settings, session);
    components.push(...createGeneralRows(settings));
  } else if (session.page === "rol") {
    description = buildProtectionDescription("Rol korumaları", ROLE_PROTECTIONS, settings, session);
    color = 0x57f287;
    components.push(...createRoleRows(settings));
  } else if (session.page === "kanal") {
    description = buildProtectionDescription("Kanal korumaları", CHANNEL_PROTECTIONS, settings, session);
    color = 0xfaa61a;
    components.push(...createChannelRows(settings));
  } else if (session.page === "ekstra") {
    description = buildProtectionDescription("Ekstra korumalar", EXTRA_PROTECTIONS, settings, session);
    color = 0xed4245;
    components.push(...createExtraRows(settings));
  } else {
    description = buildSafeDescription(settings, session, safePageData);
    color = 0xeb459e;
    components.push(...createSafeRows(safePageData));
  }

  return {
    components: [createGuardPanelContainer(settings, session, description, color, components)]
  };
}

async function sendGuardLog(
  guild: Guild,
  title: string,
  description: string,
  color = 0xed4245
): Promise<void> {
  const settings = getGuildSettings(guild.id);

  if (!settings.logChannelId) {
    return;
  }

  const channel = await guild.channels.fetch(settings.logChannelId).catch(() => null);

  if (!channel || !isGuildTextChannel(channel)) {
    return;
  }

  await channel.send({
    embeds: [createEmbed(title, description, color)]
  }).catch(() => null);
}

async function getBotMember(guild: Guild): Promise<GuildMember | null> {
  if (guild.members.me) {
    return guild.members.me;
  }

  return guild.members.fetchMe().catch(() => null);
}

async function isBypassed(guild: Guild, userId: string | null): Promise<boolean> {
  if (!userId) {
    return true;
  }

  if (userId === client.user?.id) {
    return true;
  }

  if (isOwnerId(userId)) {
    return true;
  }

  const settings = getGuildSettings(guild.id);
  return settings.safeUsers.includes(userId);
}

async function fetchAuditExecutor(
  guild: Guild,
  type: AuditLogEvent,
  targetId: string
): Promise<string | null> {
  const waits = [900, 1400, 2200];

  for (const delay of waits) {
    await sleep(delay);

    const auditLogs = await guild.fetchAuditLogs({ type, limit: 6 }).catch(() => null);
    const entry = auditLogs?.entries.find(
      (item) => item.targetId === targetId && Date.now() - item.createdTimestamp < 15_000
    );

    if (entry?.executorId) {
      return entry.executorId;
    }
  }

  return null;
}

async function fetchRecentAuditEntry(
  guild: Guild,
  type: AuditLogEvent,
  matcher?: (entry: any) => boolean
): Promise<any | null> {
  const waits = [900, 1400, 2200];

  for (const delay of waits) {
    await sleep(delay);

    const auditLogs = await guild.fetchAuditLogs({ type, limit: 6 }).catch(() => null);
    const entry = auditLogs?.entries.find((item) => {
      const recentEnough = Date.now() - item.createdTimestamp < 15_000;
      return recentEnough && (matcher ? matcher(item) : true);
    });

    if (entry) {
      return entry;
    }
  }

  return null;
}

function shouldHandleAuditAction(key: string): boolean {
  const last = auditActionCooldown.get(key) ?? 0;

  if (Date.now() - last < 12_000) {
    return false;
  }

  auditActionCooldown.set(key, Date.now());
  return true;
}

function getCooldownKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

function markPunishment(guildId: string, userId: string): boolean {
  const key = getCooldownKey(guildId, userId);
  const last = punishmentCooldown.get(key) ?? 0;

  if (Date.now() - last < 10_000) {
    return false;
  }

  punishmentCooldown.set(key, Date.now());
  return true;
}

function serializePermissionOverwrites(channel: GuardableChannel) {
  return channel.permissionOverwrites.cache.map((overwrite) => ({
    id: overwrite.id,
    allow: overwrite.allow.bitfield,
    deny: overwrite.deny.bitfield,
    type: overwrite.type
  }));
}

function stringifyComparableData(value: unknown): string {
  return JSON.stringify(value, (_key, currentValue) =>
    typeof currentValue === "bigint" ? currentValue.toString() : currentValue
  );
}

function buildChannelEditData(channel: GuardableChannel): Record<string, unknown> {
  const data: Record<string, unknown> = {
    name: channel.name,
    parent: channel.parentId ?? null,
    permissionOverwrites: serializePermissionOverwrites(channel)
  };

  if ("nsfw" in channel) {
    data.nsfw = channel.nsfw;
  }

  if ("topic" in channel) {
    data.topic = channel.topic ?? null;
  }

  if ("rateLimitPerUser" in channel) {
    data.rateLimitPerUser = channel.rateLimitPerUser;
  }

  if ("defaultAutoArchiveDuration" in channel) {
    data.defaultAutoArchiveDuration = channel.defaultAutoArchiveDuration;
  }

  if ("defaultThreadRateLimitPerUser" in channel) {
    data.defaultThreadRateLimitPerUser = channel.defaultThreadRateLimitPerUser;
  }

  if ("bitrate" in channel) {
    data.bitrate = channel.bitrate;
  }

  if ("userLimit" in channel) {
    data.userLimit = channel.userLimit;
  }

  if ("rtcRegion" in channel) {
    data.rtcRegion = channel.rtcRegion;
  }

  if ("videoQualityMode" in channel) {
    data.videoQualityMode = channel.videoQualityMode;
  }

  if (channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia) {
    const forumChannel = channel as GuardableChannel & {
      availableTags: Array<{
        id: string;
        moderated: boolean;
        name: string;
        emoji: unknown;
      }>;
      defaultForumLayout: unknown;
      defaultReactionEmoji: unknown;
      defaultSortOrder: unknown;
    };

    data.availableTags = forumChannel.availableTags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      moderated: tag.moderated,
      emoji: tag.emoji
    }));
    data.defaultReactionEmoji = forumChannel.defaultReactionEmoji;
    data.defaultForumLayout = forumChannel.defaultForumLayout;
    data.defaultSortOrder = forumChannel.defaultSortOrder;
  }

  return data;
}

async function restoreDeletedChannel(channel: GuardableChannel, reason: string): Promise<string> {
  const cloned = await channel.clone({ reason });
  await cloned.setParent(channel.parentId, { lockPermissions: false }).catch(() => null);
  await cloned.setPosition(channel.rawPosition).catch(() => null);
  return cloned.toString();
}

async function restoreDeletedRole(role: Role, reason: string): Promise<string> {
  const recreated = await role.guild.roles.create({
    name: role.name,
    color: role.color,
    hoist: role.hoist,
    mentionable: role.mentionable,
    permissions: role.permissions.bitfield,
    unicodeEmoji: role.unicodeEmoji ?? undefined,
    reason
  });

  await recreated.setPosition(role.position).catch(() => null);
  return recreated.toString();
}

async function restoreGuildSettings(oldGuild: Guild, newGuild: Guild, reason: string): Promise<string> {
  await newGuild.edit({
    name: oldGuild.name,
    description: oldGuild.description ?? undefined,
    verificationLevel: oldGuild.verificationLevel,
    explicitContentFilter: oldGuild.explicitContentFilter,
    defaultMessageNotifications: oldGuild.defaultMessageNotifications,
    afkChannel: oldGuild.afkChannel ?? undefined,
    afkTimeout: oldGuild.afkTimeout,
    systemChannel: oldGuild.systemChannel ?? undefined,
    systemChannelFlags: oldGuild.systemChannelFlags.bitfield,
    rulesChannel: oldGuild.rulesChannel ?? undefined,
    publicUpdatesChannel: oldGuild.publicUpdatesChannel ?? undefined,
    safetyAlertsChannel: oldGuild.safetyAlertsChannel ?? undefined,
    premiumProgressBarEnabled: oldGuild.premiumProgressBarEnabled,
    icon: oldGuild.iconURL({ extension: "png", size: 4096 }) ?? undefined,
    banner: oldGuild.bannerURL({ extension: "png", size: 4096 }) ?? undefined,
    reason
  }).catch(() => null);

  return "Sunucu ayarlari eski haline getirildi.";
}

async function punishMember(
  guild: Guild,
  userId: string,
  reason: string
): Promise<{ action: string; details: string }> {
  if (!(await isBypassed(guild, userId))) {
    if (!markPunishment(guild.id, userId)) {
      return {
        action: "cooldown",
        details: "Aynı kullanıcı kısa süre önce cezalandırıldı."
      };
    }
  } else {
    return {
      action: "bypass",
      details: "Kullanıcı bypass listesinde."
    };
  }

  const member = await guild.members.fetch(userId).catch(() => null);

  if (!member) {
    return {
      action: "unknown",
      details: "İşlemi yapan üye sunucuda bulunamadı."
    };
  }

  const settings = getGuildSettings(guild.id);
  const botMember = await getBotMember(guild);

  if (!botMember) {
    return {
      action: "failed",
      details: "Bot üye bilgisi alınamadı."
    };
  }

  if (botMember.roles.highest.comparePositionTo(member.roles.highest) <= 0) {
    return {
      action: "failed",
      details: "Bot cezalandiracak kisiden daha yuksek degil."
    };
  }

  if (settings.punishment === "ban" && member.bannable) {
    await member.ban({ reason }).catch(() => null);
    return {
      action: "ban",
      details: "Kullanici banlandi."
    };
  }

  if (settings.punishment === "kick" && member.kickable) {
    await member.kick(reason).catch(() => null);
    return {
      action: "kick",
      details: "Kullanici atildi."
    };
  }

  const removableRoles = member.roles.cache.filter(
    (role) =>
      role.id !== guild.id &&
      !role.managed &&
      botMember.roles.highest.comparePositionTo(role) > 0
  );

  if (removableRoles.size > 0) {
    await member.roles.remove([...removableRoles.keys()], reason).catch(() => null);
    return {
      action: "derank",
      details: `${removableRoles.size} rol geri alındı.`
    };
  }

  if (member.kickable) {
    await member.kick(reason).catch(() => null);
    return {
      action: "kick-fallback",
      details: "Rol alınamadığı için kullanıcı atıldı."
    };
  }

  return {
    action: "failed",
    details: "Uygulanabilir bir ceza bulunamadı."
  };
}

async function handleProtection(
  guild: Guild,
  executorId: string | null,
  title: string,
  actionDescription: string,
  revert: () => Promise<string>
): Promise<void> {
  if (!executorId) {
    await sendGuardLog(
      guild,
      `${title} - Audit bulunamadı`,
      `${actionDescription}\n\nAudit log okunamadığı için ceza uygulanmadı.`,
      0xfee75c
    );
    return;
  }

  if (await isBypassed(guild, executorId)) {
    return;
  }

  const reason = `Shield guard: ${actionDescription}`;
  let revertResult = "Geri alma işlemi başarısız.";

  try {
    revertResult = await revert();
  } catch (error) {
    revertResult = `Geri alma sırasında hata: ${error instanceof Error ? error.message : "Bilinmeyen hata"}`;
  }

  const punishment = await punishMember(guild, executorId, reason);

  await sendGuardLog(
    guild,
    title,
    [
      `Yapan: ${userMention(executorId)}`,
      `Sebep: ${actionDescription}`,
      `Geri alma: ${revertResult}`,
      `Ceza: ${punishment.action}`,
      `Detay: ${punishment.details}`
    ].join("\n")
  );
}

async function openGuardPanel(message: Message<true>): Promise<void> {
  const payload = await buildGuardPanelPayload(
    message.guild,
    createPanelSession(`panel:${message.id}`, message.guild.id, message.author.id)
  );

  const sent = await message.reply({
    ...payload,
    flags: MessageFlags.IsComponentsV2
  });
  const session = panelSessions.get(`panel:${message.id}`);

  if (session) {
    panelSessions.delete(`panel:${message.id}`);
    panelSessions.set(sent.id, session);
  } else {
    createPanelSession(sent.id, message.guild.id, message.author.id);
  }
}

async function handleGuardMessage(message: Message<true>): Promise<void> {
  const command = parseCommand(message);

  if (!command || command.root !== "guard") {
    return;
  }

  if (!isController(message.guild, message.author.id)) {
    await replyWithContainer(
      message,
      "Yetki hatası",
      ["Bu paneli sadece OWNER_IDS listesi ve sunucu sahibi açabilir."]
    );
    return;
  }

  await openGuardPanel(message);
}

async function updateGuardPanel(interaction: any, session: GuardPanelSession): Promise<void> {
  await interaction.update(await buildGuardPanelPayload(interaction.guild, session));
}

async function handleGuardInteraction(interaction: any): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) {
    return;
  }

  if (!interaction.isButton() && !interaction.isChannelSelectMenu() && !interaction.isUserSelectMenu()) {
    return;
  }

  if (!interaction.customId.startsWith("guard:")) {
    return;
  }

  const guild = interaction.guild;
  const session = getPanelSession(interaction.message.id, guild.id, interaction.user.id);

  if (!isController(guild, interaction.user.id)) {
    await interaction.reply({
      components: [createNoticeContainer("Yetki hatası", ["Bu paneli kullanma yetkin yok."])],
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
    return;
  }

  if (session.guildId !== guild.id) {
    await interaction.reply({
      components: [createNoticeContainer("Panel hatası", ["Bu panel farklı bir sunucuya ait."])],
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
    return;
  }

  if (interaction.isButton()) {
    const parts = interaction.customId.split(":");

    if (parts[1] === "page") {
      session.page = parts[2] as GuardPanelPage;
      session.note = `${PANEL_LABELS[session.page]} sayfası açıldı.`;
      if (session.page !== "guvenli") {
        session.safePage = 0;
      }
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "refresh") {
      session.note = "Panel yenilendi.";
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "punishment") {
      const next = updateGuildSettings(guild.id, (current) => ({
        ...current,
        punishment: nextPunishment(current.punishment)
      }));
      session.note = `Ceza türü ${formatPunishment(next.punishment)} olarak güncellendi.`;
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "all") {
      const enabled = parts[2] === "on";
      updateGuildSettings(guild.id, (current) => ({
        ...current,
        protections: {
          everyoneMention: enabled,
          inviteLink: enabled,
          linkProtection: enabled,
          capsLock: enabled,
          botAdd: enabled,
          banAdd: enabled,
          kickMember: enabled,
          guildUpdate: enabled,
          emojiCreate: enabled,
          emojiDelete: enabled,
          emojiUpdate: enabled,
          webhookCreate: enabled,
          webhookDelete: enabled,
          webhookUpdate: enabled,
          roleCreate: enabled,
          roleDelete: enabled,
          roleUpdate: enabled,
          roleGive: enabled,
          roleRemove: enabled,
          channelCreate: enabled,
          channelDelete: enabled,
          channelUpdate: enabled
        }
      }));
      session.note = `Tüm korumalar ${enabled ? "açıldı" : "kapatıldı"}.`;
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "log" && parts[2] === "clear") {
      updateGuildSettings(guild.id, (current) => ({
        ...current,
        logChannelId: null
      }));
      session.note = "Log kanalı temizlendi.";
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "toggle") {
      const key = parts[2] as GuardProtectionKey;
      const next = updateGuildSettings(guild.id, (current) => ({
        ...current,
        protections: {
          ...current.protections,
          [key]: !current.protections[key]
        }
      }));
      session.note = `${PROTECTION_LABELS[key]} ${next.protections[key] ? "açıldı" : "kapatıldı"}.`;
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "group") {
      const keys = parts[2] === "role"
        ? ROLE_PROTECTIONS
        : parts[2] === "channel"
          ? CHANNEL_PROTECTIONS
          : EXTRA_PROTECTIONS;
      const enabled = parts[3] === "on";
      updateGuildSettings(guild.id, (current) => ({
        ...current,
        protections: {
          ...current.protections,
          ...Object.fromEntries(keys.map((key) => [key, enabled]))
        }
      }));
      const groupName = parts[2] === "role" ? "Rol" : parts[2] === "channel" ? "Kanal" : "Ekstra";
      session.note = `${groupName} korumaları ${enabled ? "açıldı" : "kapatıldı"}.`;
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "safe" && parts[2] === "remove") {
      const userId = parts[3];
      const next = updateGuildSettings(guild.id, (current) => ({
        ...current,
        safeUsers: current.safeUsers.filter((id) => id !== userId)
      }));
      session.note = `${userMention(userId)} whitelist'ten cikarildi.`;
      session.safePage = getSafePageData(next.safeUsers, session.safePage).page;
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "safe" && parts[2] === "page") {
      const safePageData = getSafePageData(getGuildSettings(guild.id).safeUsers, session.safePage);
      if (parts[3] === "prev" && safePageData.page > 0) {
        session.safePage -= 1;
      }
      if (parts[3] === "next" && safePageData.page < safePageData.totalPages - 1) {
        session.safePage += 1;
      }
      session.note = `Whitelist sayfasi ${session.safePage + 1} olarak guncellendi.`;
      await updateGuardPanel(interaction, session);
      return;
    }

    if (parts[1] === "safe" && parts[2] === "clear") {
      updateGuildSettings(guild.id, (current) => ({
        ...current,
        safeUsers: []
      }));
      session.safePage = 0;
      session.note = "Whitelist temizlendi.";
      await updateGuardPanel(interaction, session);
      return;
    }
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === "guard:log:select") {
    const channel = await guild.channels.fetch(interaction.values[0]).catch(() => null);

    if (!channel || !isGuildTextChannel(channel)) {
      await interaction.reply({
        components: [createNoticeContainer("Kanal hatası", ["Geçerli bir yazı kanalı seçmelisin."])],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      }).catch(() => null);
      return;
    }

    updateGuildSettings(guild.id, (current) => ({
      ...current,
      logChannelId: channel.id
    }));
    session.note = `Log kanalı ${channelMention(channel.id)} olarak ayarlandı.`;
    await updateGuardPanel(interaction, session);
    return;
  }

  if (interaction.isUserSelectMenu() && interaction.customId === "guard:safe:add") {
    const userId = interaction.values[0];
    const next = updateGuildSettings(guild.id, (current) => ({
      ...current,
      safeUsers: [...new Set([...current.safeUsers, userId])]
    }));
    session.page = "guvenli";
    session.safePage = getSafePageData(next.safeUsers, next.safeUsers.length).page;
    session.note = `${userMention(userId)} whitelist'e eklendi. Artik tum korumalardan muaf.`;
    await updateGuardPanel(interaction, session);
    return;
  }

  if (interaction.isUserSelectMenu() && interaction.customId === "guard:safe:remove-select") {
    const userId = interaction.values[0];
    const currentSettings = getGuildSettings(guild.id);
    const userWasWhitelisted = currentSettings.safeUsers.includes(userId);
    const next = updateGuildSettings(guild.id, (current) => ({
      ...current,
      safeUsers: current.safeUsers.filter((id) => id !== userId)
    }));
    session.page = "guvenli";
    session.safePage = getSafePageData(next.safeUsers, session.safePage).page;
    session.note = userWasWhitelisted
      ? `${userMention(userId)} whitelist'ten cikarildi. Artik korumalar uygulanir.`
      : `${userMention(userId)} whitelist'te bulunmuyordu.`;
    await updateGuardPanel(interaction, session);
  }
}

async function deleteMessageAndLog(
  message: Message<true>,
  title: string,
  reason: string,
  detail: string
): Promise<boolean> {
  const messageDeleted = await message.delete().then(() => true).catch(() => false);

  await sendGuardLog(
    message.guild,
    title,
    [
      `Kullanıcı: ${userMention(message.author.id)}`,
      `Kanal: ${message.channel}`,
      `Mesaj silindi: ${messageDeleted ? "Evet" : "Hayır"}`,
      `Sebep: ${detail}`,
      `İçerik: ${inlineCode(summarizeMessageContent(message.content))}`,
      `İşlem notu: ${reason}`
    ].join("\n")
  );

  return true;
}

async function handleEveryoneHereProtection(message: Message<true>): Promise<boolean> {
  const settings = getGuildSettings(message.guild.id);

  if (!settings.protections.everyoneMention) {
    return false;
  }

  const hasMassMention = message.mentions.everyone || /(^|\s)@(everyone|here)\b/i.test(message.content);

  if (!hasMassMention) {
    return false;
  }

  if (await isBypassed(message.guild, message.author.id)) {
    return false;
  }

  const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);
  const reason = "Shield guard: @everyone ve @here koruması";
  const messageDeleted = await message.delete().then(() => true).catch(() => false);

  let timeoutApplied = false;
  let timeoutDetail = "Üyeye zaman aşımı uygulanamadı.";

  if (!member) {
    timeoutDetail = "Üye bilgisi alınamadı.";
  } else if (!member.moderatable) {
    timeoutDetail = "Bot bu üyeye zaman aşımı uygulayacak yetkiye sahip değil.";
  } else {
    const timeoutResult = await member.timeout(60 * 60 * 1000, reason).then(() => true).catch(() => false);

    if (timeoutResult) {
      timeoutApplied = true;
      timeoutDetail = "Kullanıcıya 1 saat zaman aşımı uygulandı.";
    }
  }

  await sendGuardLog(
    message.guild,
    "Yetkisiz @everyone veya @here kullanımı",
    [
      `Kullanıcı: ${userMention(message.author.id)}`,
      `Kanal: ${message.channel}`,
      `Mesaj silindi: ${messageDeleted ? "Evet" : "Hayır"}`,
      `Zaman aşımı: ${timeoutApplied ? "Uygulandı" : "Uygulanamadı"}`,
      `Detay: ${timeoutDetail}`
    ].join("\n")
  );

  return true;
}

async function handleInviteLinkProtection(message: Message<true>): Promise<boolean> {
  const settings = getGuildSettings(message.guild.id);

  if (!settings.protections.inviteLink || !containsInviteLink(message.content)) {
    return false;
  }

  if (await isBypassed(message.guild, message.author.id)) {
    return false;
  }

  return deleteMessageAndLog(
    message,
    "Yetkisiz davet linki paylasimi",
    "Shield guard: davet linki korumasi",
    "Mesajda .gg/ veya davet bağlantısı tespit edildi."
  );
}

async function handleLinkProtection(message: Message<true>): Promise<boolean> {
  const settings = getGuildSettings(message.guild.id);

  if (!settings.protections.linkProtection || !containsGenericLink(message.content)) {
    return false;
  }

  if (containsInviteLink(message.content)) {
    return false;
  }

  if (await isBypassed(message.guild, message.author.id)) {
    return false;
  }

  return deleteMessageAndLog(
    message,
    "Yetkisiz link paylasimi",
    "Shield guard: link korumasi",
    "Mesajda whitelist dışı bir bağlantı tespit edildi."
  );
}

async function handleCapsLockProtection(message: Message<true>): Promise<boolean> {
  const settings = getGuildSettings(message.guild.id);

  if (!settings.protections.capsLock || !hasExcessiveCaps(message.content)) {
    return false;
  }

  if (await isBypassed(message.guild, message.author.id)) {
    return false;
  }

  return deleteMessageAndLog(
    message,
    "Asiri buyuk harf kullanimi",
    "Shield guard: caps lock korumasi",
    "Mesajın büyük bölümü büyük harflerden oluştuğu için otomatik silindi."
  );
}

async function handleMessageProtections(message: Message<true>): Promise<boolean> {
  if (await handleEveryoneHereProtection(message)) {
    return true;
  }

  if (await handleInviteLinkProtection(message)) {
    return true;
  }

  if (await handleLinkProtection(message)) {
    return true;
  }

  if (await handleCapsLockProtection(message)) {
    return true;
  }

  return false;
}

async function handleBotAddProtection(member: GuildMember): Promise<void> {
  const settings = getGuildSettings(member.guild.id);

  if (!settings.protections.botAdd || !member.user.bot) {
    return;
  }

  const auditEntry = await fetchRecentAuditEntry(
    member.guild,
    AuditLogEvent.BotAdd,
    (entry) => entry.targetId === member.id
  );

  const executorId = auditEntry?.executorId ?? null;

  if (!executorId || !shouldHandleAuditAction(`botAdd:${member.guild.id}:${member.id}`)) {
    return;
  }

  await handleProtection(
    member.guild,
    executorId,
    "Yetkisiz bot ekleme",
    `${member.user.tag} isimli bot izinsiz eklendi.`,
    async () => {
      if (member.kickable) {
        await member.kick("Shield guard: yetkisiz bot ekleme").catch(() => null);
        return "Eklenen bot sunucudan atildi.";
      }

      return "Eklenen bot otomatik atilamadi.";
    }
  );
}

async function handleBanAddProtection(ban: any): Promise<void> {
  const settings = getGuildSettings(ban.guild.id);

  if (!settings.protections.banAdd) {
    return;
  }

  const auditEntry = await fetchRecentAuditEntry(
    ban.guild,
    AuditLogEvent.MemberBanAdd,
    (entry) => entry.targetId === ban.user.id
  );

  const executorId = auditEntry?.executorId ?? null;

  if (!executorId || !shouldHandleAuditAction(`ban:${ban.guild.id}:${ban.user.id}`)) {
    return;
  }

  await handleProtection(
    ban.guild,
    executorId,
    "Yetkisiz ban atma",
    `${ban.user.tag} kullanicisi izinsiz banlandi.`,
    async () => {
      await ban.guild.members.unban(ban.user.id, "Shield guard: yetkisiz ban atma").catch(() => null);
      return "Ban geri alindi.";
    }
  );
}

async function handleKickMemberProtection(member: GuildMember | any): Promise<void> {
  const settings = getGuildSettings(member.guild.id);

  if (!settings.protections.kickMember) {
    return;
  }

  const auditEntry = await fetchRecentAuditEntry(
    member.guild,
    AuditLogEvent.MemberKick,
    (entry) => entry.targetId === member.id
  );

  const executorId = auditEntry?.executorId ?? null;

  if (!executorId || !shouldHandleAuditAction(`kick:${member.guild.id}:${member.id}`)) {
    return;
  }

  await handleProtection(
    member.guild,
    executorId,
    "Yetkisiz sunucudan atma",
    `${member.user?.tag ?? member.id} kullanicisi sunucudan izinsiz atildi.`,
    async () => "Sunucudan atilan kullanici otomatik geri getirilemez."
  );
}

async function handleGuildUpdateProtection(oldGuild: Guild, newGuild: Guild): Promise<void> {
  const settings = getGuildSettings(newGuild.id);

  if (!settings.protections.guildUpdate) {
    return;
  }

  const changed =
    oldGuild.name !== newGuild.name ||
    oldGuild.description !== newGuild.description ||
    oldGuild.icon !== newGuild.icon ||
    oldGuild.banner !== newGuild.banner ||
    oldGuild.verificationLevel !== newGuild.verificationLevel ||
    oldGuild.explicitContentFilter !== newGuild.explicitContentFilter ||
    oldGuild.defaultMessageNotifications !== newGuild.defaultMessageNotifications ||
    oldGuild.afkChannelId !== newGuild.afkChannelId ||
    oldGuild.afkTimeout !== newGuild.afkTimeout ||
    oldGuild.systemChannelId !== newGuild.systemChannelId ||
    oldGuild.rulesChannelId !== newGuild.rulesChannelId ||
    oldGuild.publicUpdatesChannelId !== newGuild.publicUpdatesChannelId ||
    oldGuild.safetyAlertsChannelId !== newGuild.safetyAlertsChannelId ||
    oldGuild.premiumProgressBarEnabled !== newGuild.premiumProgressBarEnabled;

  if (!changed) {
    return;
  }

  const executorId = await fetchAuditExecutor(newGuild, AuditLogEvent.GuildUpdate, newGuild.id);

  await handleProtection(
    newGuild,
    executorId,
    "Yetkisiz sunucu guncelleme",
    `${newGuild.name} sunucusunun ayarlari izinsiz degistirildi.`,
    async () => restoreGuildSettings(oldGuild, newGuild, "Shield guard: yetkisiz sunucu guncelleme")
  );
}

async function handleEmojiCreateProtection(emoji: any): Promise<void> {
  const settings = getGuildSettings(emoji.guild.id);

  if (!settings.protections.emojiCreate) {
    return;
  }

  const executorId = await fetchAuditExecutor(emoji.guild, AuditLogEvent.EmojiCreate, emoji.id);

  await handleProtection(
    emoji.guild,
    executorId,
    "Yetkisiz emoji olusturma",
    `${emoji.name} emojisi izinsiz olusturuldu.`,
    async () => {
      await emoji.delete("Shield guard: yetkisiz emoji olusturma").catch(() => null);
      return "Olusturulan emoji silindi.";
    }
  );
}

async function handleEmojiDeleteProtection(emoji: any): Promise<void> {
  const settings = getGuildSettings(emoji.guild.id);

  if (!settings.protections.emojiDelete) {
    return;
  }

  const executorId = await fetchAuditExecutor(emoji.guild, AuditLogEvent.EmojiDelete, emoji.id);

  await handleProtection(
    emoji.guild,
    executorId,
    "Yetkisiz emoji silme",
    `${emoji.name} emojisi izinsiz silindi.`,
    async () => {
      await emoji.guild.emojis.create({
        attachment: emoji.imageURL(),
        name: emoji.name,
        reason: "Shield guard: yetkisiz emoji silme"
      }).catch(() => null);
      return "Silinen emoji geri olusturuldu.";
    }
  );
}

async function handleEmojiUpdateProtection(oldEmoji: any, newEmoji: any): Promise<void> {
  const settings = getGuildSettings(newEmoji.guild.id);

  if (!settings.protections.emojiUpdate || oldEmoji.name === newEmoji.name) {
    return;
  }

  const executorId = await fetchAuditExecutor(newEmoji.guild, AuditLogEvent.EmojiUpdate, newEmoji.id);

  await handleProtection(
    newEmoji.guild,
    executorId,
    "Yetkisiz emoji guncelleme",
    `${newEmoji.name} emojisi izinsiz guncellendi.`,
    async () => {
      await newEmoji.edit({ name: oldEmoji.name, reason: "Shield guard: yetkisiz emoji guncelleme" }).catch(() => null);
      return "Emoji adi eski haline getirildi.";
    }
  );
}

async function handleWebhookProtection(channel: any): Promise<void> {
  const guild = channel.guild;
  const settings = getGuildSettings(guild.id);

  const handlers = [
    { enabled: settings.protections.webhookCreate, type: AuditLogEvent.WebhookCreate, key: "webhookCreate", title: "Yetkisiz webhook olusturma", description: `${channel.name} kanalinda izinsiz webhook olusturuldu.` },
    { enabled: settings.protections.webhookDelete, type: AuditLogEvent.WebhookDelete, key: "webhookDelete", title: "Yetkisiz webhook silme", description: `${channel.name} kanalinda webhook silindi.` },
    { enabled: settings.protections.webhookUpdate, type: AuditLogEvent.WebhookUpdate, key: "webhookUpdate", title: "Yetkisiz webhook guncelleme", description: `${channel.name} kanalinda webhook guncellendi.` }
  ];

  for (const handler of handlers) {
    if (!handler.enabled) {
      continue;
    }

    const auditEntry = await fetchRecentAuditEntry(guild, handler.type, (entry) => {
      const extraChannelId = (entry.extra as any)?.channel?.id ?? null;
      return extraChannelId === channel.id;
    });

    if (!auditEntry?.executorId) {
      continue;
    }

    const actionKey = `${handler.key}:${guild.id}:${auditEntry.targetId ?? channel.id}`;

    if (!shouldHandleAuditAction(actionKey)) {
      continue;
    }

    await handleProtection(
      guild,
      auditEntry.executorId,
      handler.title,
      handler.description,
      async () => {
        if (handler.key === "webhookCreate" && "fetchWebhooks" in channel) {
          const webhooks = await channel.fetchWebhooks().catch(() => null);
          const webhook = webhooks?.get(auditEntry.targetId);

          if (webhook) {
            await webhook.delete("Shield guard: yetkisiz webhook olusturma").catch(() => null);
            return "Olusturulan webhook silindi.";
          }
        }

        return "Webhook islemlerinde otomatik geri alma sinirli.";
      }
    );
  }
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`${readyClient.user.tag} aktif.`);
  console.log(`Prefix: ${config.prefix}`);
  console.log(`Owner ID listesi: ${config.ownerIds.join(", ")}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.inGuild() || message.author.bot) {
    return;
  }

  try {
    const blocked = await handleMessageProtections(message);

    if (blocked) {
      return;
    }

    await handleGuardMessage(message);
  } catch (error) {
    await replyWithContainer(
      message,
      "Beklenmeyen hata",
      [`Komut işlenirken hata oluştu: ${inlineCode(error instanceof Error ? error.message : "Bilinmeyen hata")}`]
    ).catch(() => null);
    console.error("Komut hatası:", error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    await handleGuardInteraction(interaction);
  } catch (error) {
    if (interaction.isRepliable()) {
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({
          components: [createNoticeContainer("Beklenmeyen hata", ["Panel işlemi sırasında hata oluştu."])],
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      } else {
        await interaction.reply({
          components: [createNoticeContainer("Beklenmeyen hata", ["Panel işlemi sırasında hata oluştu."])],
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        }).catch(() => null);
      }
    }

    console.error("Interaction hatası:", error);
  }
});

client.on(Events.GuildCreate, (guild) => {
  updateGuildSettings(guild.id, (current) => ({
    ...createDefaultGuardSettings(),
    ...current
  }));
});

client.on(Events.GuildMemberAdd, async (member) => {
  try {
    await handleBotAddProtection(member);
  } catch (error) {
    console.error("Bot ekleme korumasi hatasi:", error);
  }
});

client.on(Events.GuildBanAdd, async (ban) => {
  try {
    await handleBanAddProtection(ban);
  } catch (error) {
    console.error("Ban korumasi hatasi:", error);
  }
});

client.on(Events.GuildMemberRemove, async (member) => {
  try {
    await handleKickMemberProtection(member);
  } catch (error) {
    console.error("Kick korumasi hatasi:", error);
  }
});

client.on(Events.GuildUpdate, async (oldGuild, newGuild) => {
  try {
    await handleGuildUpdateProtection(oldGuild, newGuild);
  } catch (error) {
    console.error("Sunucu guncelleme korumasi hatasi:", error);
  }
});

client.on(Events.GuildEmojiCreate, async (emoji) => {
  try {
    await handleEmojiCreateProtection(emoji);
  } catch (error) {
    console.error("Emoji olusturma korumasi hatasi:", error);
  }
});

client.on(Events.GuildEmojiDelete, async (emoji) => {
  try {
    await handleEmojiDeleteProtection(emoji);
  } catch (error) {
    console.error("Emoji silme korumasi hatasi:", error);
  }
});

client.on(Events.GuildEmojiUpdate, async (oldEmoji, newEmoji) => {
  try {
    await handleEmojiUpdateProtection(oldEmoji, newEmoji);
  } catch (error) {
    console.error("Emoji guncelleme korumasi hatasi:", error);
  }
});

client.on(Events.WebhooksUpdate, async (channel) => {
  try {
    await handleWebhookProtection(channel);
  } catch (error) {
    console.error("Webhook korumasi hatasi:", error);
  }
});

client.on(Events.GuildRoleCreate, async (role) => {
  const settings = getGuildSettings(role.guild.id);
  if (!settings.protections.roleCreate) {
    return;
  }

  const executorId = await fetchAuditExecutor(role.guild, AuditLogEvent.RoleCreate, role.id);

  await handleProtection(
    role.guild,
    executorId,
    "Yetkisiz rol oluşturma",
    `${role.name} isimli rol izinsiz oluşturuldu.`,
    async () => {
      await role.delete("Shield guard: yetkisiz rol oluşturma").catch(() => null);
      return "Oluşturulan rol silindi.";
    }
  );
});

client.on(Events.GuildRoleDelete, async (role) => {
  const settings = getGuildSettings(role.guild.id);
  if (!settings.protections.roleDelete) {
    return;
  }

  const executorId = await fetchAuditExecutor(role.guild, AuditLogEvent.RoleDelete, role.id);

  await handleProtection(
    role.guild,
    executorId,
    "Yetkisiz rol silme",
    `${role.name} isimli rol izinsiz silindi.`,
    async () => {
      const restored = await restoreDeletedRole(role, "Shield guard: yetkisiz rol silme");
      return `Silinen rol geri oluşturuldu: ${restored}`;
    }
  );
});

client.on(Events.GuildRoleUpdate, async (oldRole, newRole) => {
  const settings = getGuildSettings(newRole.guild.id);
  if (!settings.protections.roleUpdate) {
    return;
  }

  const changed =
    oldRole.name !== newRole.name ||
    oldRole.color !== newRole.color ||
    oldRole.hoist !== newRole.hoist ||
    oldRole.mentionable !== newRole.mentionable ||
    oldRole.permissions.bitfield !== newRole.permissions.bitfield ||
    oldRole.position !== newRole.position ||
    oldRole.unicodeEmoji !== newRole.unicodeEmoji;

  if (!changed) {
    return;
  }

  const executorId = await fetchAuditExecutor(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);

  await handleProtection(
    newRole.guild,
    executorId,
    "Yetkisiz rol güncelleme",
    `${newRole.name} rolünde izinsiz değişiklik yapıldı.`,
    async () => {
      await newRole.edit({
        name: oldRole.name,
        color: oldRole.color,
        hoist: oldRole.hoist,
        mentionable: oldRole.mentionable,
        permissions: oldRole.permissions.bitfield,
        unicodeEmoji: oldRole.unicodeEmoji ?? undefined,
        reason: "Shield guard: yetkisiz rol güncelleme"
      }).catch(() => null);

      await newRole.setPosition(oldRole.position).catch(() => null);
      return "Rol ayarları eski hâline getirildi.";
    }
  );
});

client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
  const settings = getGuildSettings(newMember.guild.id);
  const addedRoles = [...newMember.roles.cache.values()].filter(
    (role) => role.id !== newMember.guild.id && !oldMember.roles.cache.has(role.id)
  );
  const removedRoles = [...oldMember.roles.cache.values()].filter(
    (role) => role.id !== oldMember.guild.id && !newMember.roles.cache.has(role.id)
  );

  const shouldHandleGive = settings.protections.roleGive && addedRoles.length > 0;
  const shouldHandleRemove = settings.protections.roleRemove && removedRoles.length > 0;

  if (!shouldHandleGive && !shouldHandleRemove) {
    return;
  }

  const executorId = await fetchAuditExecutor(
    newMember.guild,
    AuditLogEvent.MemberRoleUpdate,
    newMember.id
  );

  if (!executorId || await isBypassed(newMember.guild, executorId)) {
    return;
  }

  const botMember = await getBotMember(newMember.guild);
  const manageableAdded = botMember
    ? addedRoles.filter((role) => botMember.roles.highest.comparePositionTo(role) > 0 && !role.managed)
    : [];
  const manageableRemoved = botMember
    ? removedRoles.filter((role) => botMember.roles.highest.comparePositionTo(role) > 0 && !role.managed)
    : [];

  const reason = "Shield guard: yetkisiz üye rol değişikliği";
  const revertMessages: string[] = [];

  if (shouldHandleGive && manageableAdded.length > 0) {
    await newMember.roles.remove(
      manageableAdded.map((role) => role.id),
      reason
    ).catch(() => null);
    revertMessages.push(`Eklenen roller geri alındı: ${manageableAdded.map((role) => role.name).join(", ")}`);
  }

  if (shouldHandleRemove && manageableRemoved.length > 0) {
    await newMember.roles.add(
      manageableRemoved.map((role) => role.id),
      reason
    ).catch(() => null);
    revertMessages.push(`Alinan roller geri verildi: ${manageableRemoved.map((role) => role.name).join(", ")}`);
  }

  if (revertMessages.length === 0) {
    return;
  }

  const punishment = await punishMember(newMember.guild, executorId, reason);

  await sendGuardLog(
    newMember.guild,
    "Yetkisiz rol verme/alma",
    [
      `Hedef üye: ${userMention(newMember.id)}`,
      `Yapan: ${userMention(executorId)}`,
      ...revertMessages,
      `Ceza: ${punishment.action}`,
      `Detay: ${punishment.details}`
    ].join("\n")
  );
});

client.on(Events.ChannelCreate, async (channel) => {
  if (!("guild" in channel)) {
    return;
  }

  if (!isGuardedGuildChannel(channel)) {
    return;
  }

  const settings = getGuildSettings(channel.guild.id);
  if (!settings.protections.channelCreate) {
    return;
  }

  const executorId = await fetchAuditExecutor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);

  await handleProtection(
    channel.guild,
    executorId,
    "Yetkisiz kanal oluşturma",
    `${channel.name} isimli kanal izinsiz oluşturuldu.`,
    async () => {
      await channel.delete("Shield guard: yetkisiz kanal oluşturma").catch(() => null);
      return "Oluşturulan kanal silindi.";
    }
  );
});

client.on(Events.ChannelDelete, async (channel) => {
  if (!("guild" in channel)) {
    return;
  }

  if (!isGuardedGuildChannel(channel)) {
    return;
  }

  const settings = getGuildSettings(channel.guild.id);
  if (!settings.protections.channelDelete) {
    return;
  }

  const executorId = await fetchAuditExecutor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);

  await handleProtection(
    channel.guild,
    executorId,
    "Yetkisiz kanal silme",
    `${channel.name} isimli kanal izinsiz silindi.`,
    async () => {
      const restored = await restoreDeletedChannel(channel, "Shield guard: yetkisiz kanal silme");
      return `Silinen kanal geri açıldı: ${restored}`;
    }
  );
});

client.on(Events.ChannelUpdate, async (oldChannel, newChannel) => {
  if (!("guild" in oldChannel) || !("guild" in newChannel)) {
    return;
  }

  if (!isGuardedGuildChannel(oldChannel) || !isGuardedGuildChannel(newChannel)) {
    return;
  }

  if (oldChannel.type !== newChannel.type) {
    return;
  }

  const settings = getGuildSettings(newChannel.guild.id);
  if (!settings.protections.channelUpdate) {
    return;
  }

  const oldData = stringifyComparableData(buildChannelEditData(oldChannel));
  const newData = stringifyComparableData(buildChannelEditData(newChannel));

  if (oldData === newData && oldChannel.rawPosition === newChannel.rawPosition) {
    return;
  }

  const executorId = await fetchAuditExecutor(newChannel.guild, AuditLogEvent.ChannelUpdate, newChannel.id);

  await handleProtection(
    newChannel.guild,
    executorId,
    "Yetkisiz kanal güncelleme",
    `${newChannel.name} kanalında izinsiz değişiklik yapıldı.`,
    async () => {
      await newChannel.edit({
        ...buildChannelEditData(oldChannel),
        reason: "Shield guard: yetkisiz kanal güncelleme"
      } as never).catch(() => null);

      await newChannel.setPosition(oldChannel.rawPosition).catch(() => null);
      return "Kanal ayarları eski hâline getirildi.";
    }
  );
});

client.login(config.token);

