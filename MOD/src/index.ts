import {
  ChannelType,
  Client,
  ContainerBuilder,
  Events,
  GatewayIntentBits,
  GuildMember,
  Message,
  MessageFlags,
  NewsChannel,
  PermissionFlagsBits,
  TextChannel,
  TextDisplayBuilder,
  channelMention,
  time,
  userMention
} from "discord.js";
import { config } from "./config.js";
import {
  addCase,
  addWarning,
  createDefaultGuildState,
  getCase,
  getGuildState,
  removeWarning,
  setLogChannel,
  updateGuildState
} from "./storage.js";

const PREFIX = ".";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const commandPermissions: Record<string, bigint | null> = {
  help: null,
  ban: PermissionFlagsBits.BanMembers,
  kick: PermissionFlagsBits.KickMembers,
  timeout: PermissionFlagsBits.ModerateMembers,
  untimeout: PermissionFlagsBits.ModerateMembers,
  warn: PermissionFlagsBits.ModerateMembers,
  warnings: PermissionFlagsBits.ModerateMembers,
  unwarn: PermissionFlagsBits.ModerateMembers,
  clear: PermissionFlagsBits.ManageMessages,
  sil: PermissionFlagsBits.ManageMessages,
  lock: PermissionFlagsBits.ManageChannels,
  unlock: PermissionFlagsBits.ManageChannels,
  slowmode: PermissionFlagsBits.ManageChannels,
  nickname: PermissionFlagsBits.ManageNicknames,
  modlog: PermissionFlagsBits.ManageGuild,
  case: PermissionFlagsBits.ModerateMembers
};

type ParsedCommand = {
  name: string;
  args: string[];
};

function isOwner(userId: string): boolean {
  return config.ownerIds.includes(userId);
}

function createNoticeContainer(title: string, lines: string[], color = 0x5865f2): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(color);

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}`));

  for (const line of lines) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(line));
  }

  return container;
}

async function replyWithContainer(
  message: Message<true>,
  title: string,
  lines: string[],
  color?: number
): Promise<void> {
  await message.reply({
    components: [createNoticeContainer(title, lines, color)],
    flags: MessageFlags.IsComponentsV2
  });
}

async function replySuccess(message: Message<true>, description: string): Promise<void> {
  await replyWithContainer(message, "İşlem Tamamlandı", [description], 0x57f287);
}

async function replyError(message: Message<true>, description: string): Promise<void> {
  await replyWithContainer(message, "İşlem Başarısız", [description], 0xed4245);
}

async function replyInfo(message: Message<true>, title: string, description: string): Promise<void> {
  await replyWithContainer(message, title, description.split("\n"), 0x5865f2);
}

function ensureGuildState(guildId: string): void {
  updateGuildState(guildId, (current) => ({
    ...createDefaultGuildState(),
    ...current
  }));
}

function normalizeReason(reason: string): string {
  return reason.trim() || "Sebep belirtilmedi.";
}

function tokenize(input: string): string[] {
  const matches = input.match(/"[^"]+"|'[^']+'|`[^`]+`|\S+/g) ?? [];

  return matches.map((token) => {
    const first = token[0];
    const last = token[token.length - 1];

    if ((first === "\"" || first === "'" || first === "`") && first === last) {
      return token.slice(1, -1);
    }

    return token;
  });
}

function parseCommand(message: Message<true>): ParsedCommand | null {
  if (!message.content.startsWith(PREFIX)) {
    return null;
  }

  const raw = message.content.slice(PREFIX.length).trim();

  if (!raw) {
    return null;
  }

  const parts = tokenize(raw);
  const [name, ...args] = parts;

  if (!name) {
    return null;
  }

  return {
    name: name.toLowerCase(),
    args
  };
}

function parseDuration(value: string): number | null {
  const match = value.trim().toLowerCase().match(/^(\d+)(s|m|h|d|w)$/);

  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  const unit = match[2];
  const unitMap: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000
  };

  const result = amount * unitMap[unit];
  return result <= 28 * 24 * 60 * 60 * 1000 ? result : null;
}

function formatDuration(ms: number): string {
  const units = [
    { label: "gün", value: 24 * 60 * 60 * 1000 },
    { label: "saat", value: 60 * 60 * 1000 },
    { label: "dakika", value: 60 * 1000 },
    { label: "saniye", value: 1000 }
  ];

  for (const unit of units) {
    if (ms >= unit.value) {
      const amount = Math.floor(ms / unit.value);
      return `${amount} ${unit.label}`;
    }
  }

  return `${Math.max(1, Math.floor(ms / 1000))} saniye`;
}

function extractId(token: string | undefined): string | null {
  if (!token) {
    return null;
  }

  const match = token.match(/\d{16,20}/);
  return match?.[0] ?? null;
}

function hasCommandAccess(message: Message<true>, commandName: string): boolean {
  if (!message.member) {
    return false;
  }

  if (isOwner(message.author.id)) {
    return true;
  }

  const requiredPermission = commandPermissions[commandName];

  if (requiredPermission === undefined) {
    return false;
  }

  if (requiredPermission === null) {
    return true;
  }

  return message.member.permissions.has(requiredPermission);
}

function canActOnTarget(actor: GuildMember, target: GuildMember): boolean {
  return actor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

async function resolveMember(message: Message<true>, token: string | undefined): Promise<GuildMember | null> {
  const mentioned = message.mentions.members?.first();

  if (mentioned) {
    return mentioned;
  }

  const id = extractId(token);

  if (!id) {
    return null;
  }

  return message.guild.members.fetch(id).catch(() => null);
}

async function resolveTextChannel(message: Message<true>, token: string | undefined): Promise<TextChannel | null> {
  if (!token) {
    return null;
  }

  const mentioned = message.mentions.channels.first();

  if (mentioned?.type === ChannelType.GuildText) {
    return mentioned as TextChannel;
  }

  const id = extractId(token);

  if (!id) {
    return null;
  }

  const channel = await message.guild.channels.fetch(id).catch(() => null);
  return channel?.type === ChannelType.GuildText ? (channel as TextChannel) : null;
}

async function resolveLockChannel(
  message: Message<true>,
  token: string | undefined
): Promise<TextChannel | NewsChannel | null> {
  if (!token) {
    return null;
  }

  const mentioned = message.mentions.channels.first();

  if (mentioned?.type === ChannelType.GuildText || mentioned?.type === ChannelType.GuildAnnouncement) {
    return mentioned as TextChannel | NewsChannel;
  }

  const id = extractId(token);

  if (!id) {
    return null;
  }

  const channel = await message.guild.channels.fetch(id).catch(() => null);

  if (channel?.type === ChannelType.GuildText || channel?.type === ChannelType.GuildAnnouncement) {
    return channel as TextChannel | NewsChannel;
  }

  return null;
}

function getCurrentTextChannel(message: Message<true>): TextChannel | null {
  return message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;
}

function getCurrentLockChannel(message: Message<true>): TextChannel | NewsChannel | null {
  if (message.channel.type === ChannelType.GuildText || message.channel.type === ChannelType.GuildAnnouncement) {
    return message.channel as TextChannel | NewsChannel;
  }

  return null;
}

async function sendModLog(
  message: Message<true>,
  action: Parameters<typeof addCase>[1],
  targetId: string | null,
  reason: string,
  details: string[]
): Promise<number> {
  const moderationCase = addCase(message.guild.id, action, message.author.id, targetId, reason, details);
  const state = getGuildState(message.guild.id);
  const logChannelId = state.logChannelId ?? config.defaultLogChannelId;

  if (logChannelId) {
    const channel = await message.guild.channels.fetch(logChannelId).catch(() => null);

    if (channel?.isTextBased() && !channel.isDMBased()) {
      await channel.send({
        components: [
          createNoticeContainer(
            `Moderasyon Kaydı #${moderationCase.id}`,
            [
              `İşlem: **${action}**`,
              `Yetkili: ${userMention(message.author.id)}`,
              `Hedef: ${targetId ? userMention(targetId) : "Yok"}`,
              `Sebep: ${reason}`,
              ...details.map((line) => `• ${line}`)
            ],
            0x5865f2
          )
        ],
        flags: MessageFlags.IsComponentsV2
      }).catch(() => null);
    }
  }

  return moderationCase.id;
}

async function ensureModerationTarget(
  message: Message<true>,
  target: GuildMember | null,
  actionText: string,
  allowSelf = false
): Promise<GuildMember | null> {
  if (!target) {
    await replyError(message, "Hedef üye bulunamadı.");
    return null;
  }

  const botMember = message.guild.members.me ?? (await message.guild.members.fetchMe().catch(() => null));
  const actor = message.member;

  if (!botMember || !actor) {
    await replyError(message, "Bot üye bilgisi alınamadı.");
    return null;
  }

  if (!allowSelf && target.id === message.author.id) {
    await replyError(message, "Kendine bu işlemi uygulayamazsın.");
    return null;
  }

  if (target.id === message.guild.ownerId) {
    await replyError(message, "Sunucu sahibine işlem uygulayamazsın.");
    return null;
  }

  if (target.id === botMember.id) {
    await replyError(message, "Botun kendisine işlem uygulanamaz.");
    return null;
  }

  if (!isOwner(message.author.id) && !canActOnTarget(actor, target)) {
    await replyError(message, `${actionText} için hedef kullanıcı senden yukarıda veya seninle eşit.`);
    return null;
  }

  if (!canActOnTarget(botMember, target)) {
    await replyError(message, "Bot rolü hedef üyeden yukarıda olmadığı için işlem yapılamıyor.");
    return null;
  }

  return target;
}

async function handleHelp(message: Message<true>): Promise<void> {
  await replyWithContainer(
    message,
    "MOD Komutları",
    [
      `Prefix: \`${PREFIX}\``,
      "`.ban @uye sebep`",
      "`.kick @uye sebep`",
      "`.timeout @uye 10m sebep`",
      "`.untimeout @uye sebep`",
      "`.warn @uye sebep`",
      "`.warnings @uye`",
      "`.unwarn 3 sebep`",
      "`.clear 25`",
      "`.clear 25 @uye`",
      "`.sil 25`",
      "`.sil 25 @uye`",
      "`.lock #kanal sebep`",
      "`.unlock #kanal sebep`",
      "`.slowmode 10 #kanal sebep`",
      "`.nickname @uye \"Yeni Ad\" sebep`",
      "`.nickname @uye - sebep`",
      "`.modlog set #kanal`",
      "`.modlog reset`",
      "`.modlog info`",
      "`.case 4`"
    ],
    0x5865f2
  );
}

async function handleBan(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.ban @uye sebep`");
    return;
  }

  const target = await ensureModerationTarget(message, await resolveMember(message, args[0]), "ban");

  if (!target) {
    return;
  }

  const reason = normalizeReason(args.slice(1).join(" "));
  await target.ban({ reason: `${reason} | Yetkili: ${message.author.tag}` });
  const caseId = await sendModLog(message, "ban", target.id, reason, []);

  await replySuccess(message, `${userMention(target.id)} kullanıcısı yasaklandı. Vaka: **#${caseId}**`);
}

async function handleKick(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.kick @uye sebep`");
    return;
  }

  const target = await ensureModerationTarget(message, await resolveMember(message, args[0]), "kick");

  if (!target) {
    return;
  }

  const reason = normalizeReason(args.slice(1).join(" "));
  await target.kick(`${reason} | Yetkili: ${message.author.tag}`);
  const caseId = await sendModLog(message, "kick", target.id, reason, []);

  await replySuccess(message, `${userMention(target.id)} sunucudan atıldı. Vaka: **#${caseId}**`);
}

async function handleTimeout(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 2) {
    await replyError(message, "Kullanım: `.timeout @uye 10m sebep`");
    return;
  }

  const target = await ensureModerationTarget(message, await resolveMember(message, args[0]), "timeout");

  if (!target) {
    return;
  }

  const durationMs = parseDuration(args[1]);

  if (!durationMs) {
    await replyError(message, "Geçerli bir süre gir. Örnek: `10m`, `2h`, `3d`, `1w`.");
    return;
  }

  const reason = normalizeReason(args.slice(2).join(" "));
  await target.timeout(durationMs, `${reason} | Yetkili: ${message.author.tag}`);
  const caseId = await sendModLog(message, "timeout", target.id, reason, [
    `Süre: ${formatDuration(durationMs)}`,
    `Bitiş: ${time(Math.floor((Date.now() + durationMs) / 1000), "F")}`
  ]);

  await replySuccess(
    message,
    `${userMention(target.id)} kullanıcısına ${formatDuration(durationMs)} timeout verildi. Vaka: **#${caseId}**`
  );
}

async function handleUntimeout(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.untimeout @uye sebep`");
    return;
  }

  const target = await ensureModerationTarget(message, await resolveMember(message, args[0]), "untimeout");

  if (!target) {
    return;
  }

  const reason = normalizeReason(args.slice(1).join(" "));
  await target.timeout(null, `${reason} | Yetkili: ${message.author.tag}`);
  const caseId = await sendModLog(message, "untimeout", target.id, reason, []);

  await replySuccess(message, `${userMention(target.id)} kullanıcısının timeout'u kaldırıldı. Vaka: **#${caseId}**`);
}

async function handleWarn(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 2) {
    await replyError(message, "Kullanım: `.warn @uye sebep`");
    return;
  }

  const target = await ensureModerationTarget(message, await resolveMember(message, args[0]), "warn");

  if (!target) {
    return;
  }

  const reason = normalizeReason(args.slice(1).join(" "));
  const warning = addWarning(message.guild.id, target.id, message.author.id, reason);
  const caseId = await sendModLog(message, "warn", target.id, reason, [`Uyarı ID: ${warning.id}`]);

  await replySuccess(
    message,
    `${userMention(target.id)} kullanıcısına uyarı eklendi. Uyarı ID: **${warning.id}**, Vaka: **#${caseId}**`
  );
}

async function handleWarnings(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.warnings @uye`");
    return;
  }

  const target = await resolveMember(message, args[0]);

  if (!target) {
    await replyError(message, "Uyarıları gösterilecek üye bulunamadı.");
    return;
  }

  const warnings = getGuildState(message.guild.id).warnings.filter((warning) => warning.userId === target.id);

  if (warnings.length === 0) {
    await replySuccess(message, `${userMention(target.id)} için kayıtlı uyarı bulunmuyor.`);
    return;
  }

  const lines = warnings.slice(-10).flatMap((warning) => [
    `**#${warning.id}**`,
    `Yetkili: ${userMention(warning.moderatorId)}`,
    `Tarih: ${time(Math.floor(warning.createdAt / 1000), "F")}`,
    `Sebep: ${warning.reason}`,
    " "
  ]);

  lines.push(`Toplam uyarı: **${warnings.length}**`);

  await replyWithContainer(message, `${target.user.username} Uyarıları`, lines, 0x5865f2);
}

async function handleUnwarn(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.unwarn 3 sebep`");
    return;
  }

  const warningId = Number(args[0]);

  if (!Number.isInteger(warningId) || warningId <= 0) {
    await replyError(message, "Geçerli bir uyarı ID'si yazmalısın.");
    return;
  }

  const note = normalizeReason(args.slice(1).join(" "));
  const warning = removeWarning(message.guild.id, warningId);

  if (!warning) {
    await replyError(message, `#${warningId} numaralı uyarı bulunamadı.`);
    return;
  }

  const caseId = await sendModLog(message, "unwarn", warning.userId, note, [
    `Silinen uyarı ID: ${warning.id}`,
    `Orijinal sebep: ${warning.reason}`
  ]);

  await replySuccess(message, `#${warningId} numaralı uyarı silindi. Vaka: **#${caseId}**`);
}

async function handleClear(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.clear 25` veya `.clear 25 @uye`");
    return;
  }

  const channel = getCurrentTextChannel(message);

  if (!channel) {
    await replyError(message, "Bu komut yalnızca yazı kanalında kullanılabilir.");
    return;
  }

  const amount = Number(args[0]);

  if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
    await replyError(message, "Silinecek mesaj sayısı 1 ile 100 arasında olmalı.");
    return;
  }

  const target = args[1] ? await resolveMember(message, args[1]) : null;
  const fetched = await channel.messages.fetch({ limit: 100 });
  const selected = target
    ? fetched.filter((entry) => entry.author.id === target.id).first(amount)
    : fetched.first(amount);

  if (selected.length === 0) {
    await replyError(message, "Silinecek uygun mesaj bulunamadı.");
    return;
  }

  const deleted = await channel.bulkDelete(selected, true);
  const reason = target ? `${target.user.tag} mesaj temizliği` : "Toplu mesaj temizliği";
  const caseId = await sendModLog(message, "clear", target?.id ?? null, reason, [
    `Kanal: ${channelMention(channel.id)}`,
    `Silinen mesaj: ${deleted.size}`
  ]);

  await replySuccess(message, `${deleted.size} mesaj silindi. Vaka: **#${caseId}**`);
}

async function handleLock(message: Message<true>, args: string[], lockState: boolean): Promise<void> {
  const maybeChannel = args[0] ? await resolveLockChannel(message, args[0]) : null;
  const channel = maybeChannel ?? getCurrentLockChannel(message);

  if (!channel) {
    await replyError(message, "Yalnızca duyuru veya yazı kanalları destekleniyor.");
    return;
  }

  const reason = normalizeReason((maybeChannel ? args.slice(1) : args).join(" "));

  await channel.permissionOverwrites.edit(
    channel.guild.roles.everyone,
    { SendMessages: lockState ? false : null },
    { reason: `${reason} | Yetkili: ${message.author.tag}` }
  );

  const caseId = await sendModLog(message, lockState ? "lock" : "unlock", null, reason, [
    `Kanal: ${channelMention(channel.id)}`
  ]);

  await replySuccess(
    message,
    `${channelMention(channel.id)} kanalı ${lockState ? "kilitlendi" : "açıldı"}. Vaka: **#${caseId}**`
  );
}

async function handleSlowmode(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.slowmode 10 #kanal sebep`");
    return;
  }

  const seconds = Number(args[0]);

  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 21600) {
    await replyError(message, "Slowmode süresi 0 ile 21600 saniye arasında olmalı.");
    return;
  }

  const maybeChannel = args[1] ? await resolveTextChannel(message, args[1]) : null;
  const channel = maybeChannel ?? getCurrentTextChannel(message);

  if (!channel) {
    await replyError(message, "Slowmode yalnızca yazı kanalında kullanılabilir.");
    return;
  }

  const reason = normalizeReason((maybeChannel ? args.slice(2) : args.slice(1)).join(" "));
  await channel.setRateLimitPerUser(seconds, `${reason} | Yetkili: ${message.author.tag}`);
  const caseId = await sendModLog(message, "slowmode", null, reason, [
    `Kanal: ${channelMention(channel.id)}`,
    `Süre: ${seconds} saniye`
  ]);

  await replySuccess(
    message,
    `${channelMention(channel.id)} için slowmode ${seconds} saniye olarak ayarlandı. Vaka: **#${caseId}**`
  );
}

async function handleNickname(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.nickname @uye \"Yeni Ad\" sebep` veya `.nickname @uye - sebep`");
    return;
  }

  const target = await ensureModerationTarget(message, await resolveMember(message, args[0]), "nickname", true);

  if (!target) {
    return;
  }

  const nicknameToken = args[1];
  const nickname = !nicknameToken || nicknameToken === "-" ? null : nicknameToken;
  const reason = normalizeReason(args.slice(2).join(" "));

  await target.setNickname(nickname, `${reason} | Yetkili: ${message.author.tag}`);
  const caseId = await sendModLog(message, "nickname", target.id, reason, [
    `Yeni takma ad: ${nickname ?? "Sıfırlandı"}`
  ]);

  await replySuccess(message, `${userMention(target.id)} için takma ad güncellendi. Vaka: **#${caseId}**`);
}

async function handleModLog(message: Message<true>, args: string[]): Promise<void> {
  const action = args[0]?.toLowerCase();

  if (!action) {
    await replyError(message, "Kullanım: `.modlog set #kanal`, `.modlog reset`, `.modlog info`");
    return;
  }

  if (action === "set") {
    const channel = args[1] ? await resolveLockChannel(message, args[1]) : null;

    if (!channel) {
      await replyError(message, "Ayarlanacak log kanalını etiketlemelisin.");
      return;
    }

    setLogChannel(message.guild.id, channel.id);
    const caseId = await sendModLog(message, "modlog", null, "Log kanalı güncellendi.", [
      `Yeni kanal: ${channelMention(channel.id)}`
    ]);

    await replySuccess(message, `Mod-log kanalı ${channelMention(channel.id)} olarak ayarlandı. Vaka: **#${caseId}**`);
    return;
  }

  if (action === "reset") {
    setLogChannel(message.guild.id, null);
    await replySuccess(message, "Mod-log kanalı sıfırlandı. Varsayılan kanal varsa o kullanılacak.");
    return;
  }

  if (action === "info") {
    const state = getGuildState(message.guild.id);
    const channelId = state.logChannelId ?? config.defaultLogChannelId;
    await replySuccess(
      message,
      channelId ? `Aktif mod-log kanalı: ${channelMention(channelId)}` : "Henüz log kanalı ayarlanmadı."
    );
    return;
  }

  await replyError(message, "Geçerli modlog alt komutları: `set`, `reset`, `info`");
}

async function handleCase(message: Message<true>, args: string[]): Promise<void> {
  if (args.length < 1) {
    await replyError(message, "Kullanım: `.case 4`");
    return;
  }

  const caseId = Number(args[0]);

  if (!Number.isInteger(caseId) || caseId <= 0) {
    await replyError(message, "Geçerli bir vaka numarası yazmalısın.");
    return;
  }

  const moderationCase = getCase(message.guild.id, caseId);

  if (!moderationCase) {
    await replyError(message, `#${caseId} numaralı vaka bulunamadı.`);
    return;
  }

  await replyWithContainer(
    message,
    `Vaka #${moderationCase.id}`,
    [
      `İşlem: **${moderationCase.action}**`,
      `Yetkili: ${userMention(moderationCase.moderatorId)}`,
      `Hedef: ${moderationCase.targetId ? userMention(moderationCase.targetId) : "Yok"}`,
      `Sebep: ${moderationCase.reason}`,
      `Tarih: ${time(Math.floor(moderationCase.createdAt / 1000), "F")}`,
      ...(moderationCase.details.length > 0
        ? ["Detaylar:", ...moderationCase.details.map((detail) => `• ${detail}`)]
        : ["Detay yok."])
    ],
    0x5865f2
  );
}

async function dispatchCommand(message: Message<true>, parsed: ParsedCommand): Promise<void> {
  const { name, args } = parsed;

  if (!(name in commandPermissions)) {
    return;
  }

  if (!hasCommandAccess(message, name)) {
    await replyError(message, "Bu komutu kullanmak için yeterli yetkin yok.");
    return;
  }

  ensureGuildState(message.guild.id);

  if (name === "help") {
    await handleHelp(message);
    return;
  }

  if (name === "ban") {
    await handleBan(message, args);
    return;
  }

  if (name === "kick") {
    await handleKick(message, args);
    return;
  }

  if (name === "timeout") {
    await handleTimeout(message, args);
    return;
  }

  if (name === "untimeout") {
    await handleUntimeout(message, args);
    return;
  }

  if (name === "warn") {
    await handleWarn(message, args);
    return;
  }

  if (name === "warnings") {
    await handleWarnings(message, args);
    return;
  }

  if (name === "unwarn") {
    await handleUnwarn(message, args);
    return;
  }

  if (name === "clear" || name === "sil") {
    await handleClear(message, args);
    return;
  }

  if (name === "lock") {
    await handleLock(message, args, true);
    return;
  }

  if (name === "unlock") {
    await handleLock(message, args, false);
    return;
  }

  if (name === "slowmode") {
    await handleSlowmode(message, args);
    return;
  }

  if (name === "nickname") {
    await handleNickname(message, args);
    return;
  }

  if (name === "modlog") {
    await handleModLog(message, args);
    return;
  }

  if (name === "case") {
    await handleCase(message, args);
  }
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`${readyClient.user.tag} aktif.`);
  console.log(`Aktif prefix: ${PREFIX}`);
});

client.on(Events.GuildCreate, (guild) => {
  ensureGuildState(guild.id);
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.inGuild() || message.author.bot) {
    return;
  }

  const parsed = parseCommand(message);

  if (!parsed) {
    return;
  }

  try {
    await dispatchCommand(message, parsed);
  } catch (error) {
    console.error("Prefix komut hatası:", error);

    const detail = error instanceof Error ? error.message : "Bilinmeyen hata oluştu.";
    await replyError(message, `İşlem sırasında hata oluştu: ${detail}`).catch(() => null);
  }
});

client.login(config.token);
