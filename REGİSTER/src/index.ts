import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  Client,
  ContainerBuilder,
  Events,
  GatewayIntentBits,
  Message,
  MessageFlags,
  TextDisplayBuilder,
  inlineCode
} from "discord.js";
import { config } from "./config.js";
import { getGuildSettings, updateGuildSettings } from "./storage.js";
import type { PendingRegisterPanel } from "./types.js";

const PREFIX = ".";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const pendingPanels = new Map<string, PendingRegisterPanel>();

function isOwner(userId: string): boolean {
  return config.ownerIds.includes(userId);
}

function createPanelToken(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function createPanelButtons(token: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`register:male:${token}`)
      .setLabel("Erkek")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`register:female:${token}`)
      .setLabel("Kız")
      .setStyle(ButtonStyle.Primary)
  );
}

function createPanelContainer(token: string) {
  return new ContainerBuilder()
    .setAccentColor(0x2b2d31)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## Kayıt Rol Paneli")
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Aşağıdaki butonlardan birine basarak kayıt rolünü anında alabilirsin."
      )
    )
    .addActionRowComponents(createPanelButtons(token));
}

function createNoticeContainer(title: string, lines: string[]) {
  const container = new ContainerBuilder().setAccentColor(0x2b2d31);

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${title}`)
  );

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

async function replyToInteractionWithContainer(
  interaction: ButtonInteraction,
  title: string,
  lines: string[]
) {
  await interaction.reply({
    components: [createNoticeContainer(title, lines)],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
  });
}

function parseCommand(message: Message<true>) {
  if (!message.content.startsWith(PREFIX)) {
    return null;
  }

  const withoutPrefix = message.content.slice(PREFIX.length).trim();

  if (!withoutPrefix) {
    return null;
  }

  const [name, ...args] = withoutPrefix.split(/\s+/);

  return {
    name: name.toLowerCase(),
    args: args.map((arg) => arg.toLowerCase())
  };
}

function getRoleIdsFromContent(content: string): string[] {
  return [...content.matchAll(/<@&(\d+)>/g)].map((match) => match[1]);
}

async function handlePrefixCommand(message: Message<true>): Promise<void> {
  const command = parseCommand(message);

  if (!command) {
    return;
  }

  if (!isOwner(message.author.id)) {
    await replyWithContainer(message, "Yetki Hatası", [
      "Bu komutları yalnızca bot sahibinin kullanmasına izin verildi."
    ]);
    return;
  }

  if (command.name === "rol-ayarla") {
    const roleIds = getRoleIdsFromContent(message.content);

    if (roleIds.length < 2) {
      await replyWithContainer(message, "Hatalı Kullanım", [
        `Kullanım: ${inlineCode(".rol-ayarla @erkekRol @kizRol")}`
      ]);
      return;
    }

    const [maleRoleId, femaleRoleId] = roleIds;
    const maleRole = await message.guild.roles.fetch(maleRoleId).catch(() => null);
    const femaleRole = await message.guild.roles.fetch(femaleRoleId).catch(() => null);

    if (!maleRole || !femaleRole) {
      await replyWithContainer(message, "Rol Hatası", [
        "Belirtilen rollerden en az biri sunucuda bulunamadı."
      ]);
      return;
    }

    updateGuildSettings(message.guild.id, () => ({
      maleRoleId,
      femaleRoleId
    }));

    await replyWithContainer(message, "Kayıt Rolleri Güncellendi", [
      `Erkek Rolü: ${maleRole}`,
      `Kız Rolü: ${femaleRole}`,
      `Aktif komutlar: ${inlineCode(".rol-ayarla")} ve ${inlineCode(".panel olustur")}`
    ]);
    return;
  }

  if (command.name === "panel" && command.args[0] === "olustur") {
    const settings = getGuildSettings(message.guild.id);

    if (!settings.maleRoleId || !settings.femaleRoleId) {
      await replyWithContainer(message, "Eksik Ayar", [
        `Önce ${inlineCode(".rol-ayarla @erkekRol @kizRol")} komutunu kullanmalısın.`
      ]);
      return;
    }

    const token = createPanelToken();
    const panelData: PendingRegisterPanel = {
      guildId: message.guild.id,
      createdBy: message.author.id,
      createdAt: Date.now()
    };

    pendingPanels.set(token, panelData);

    await message.reply({
      components: [createPanelContainer(token)],
      flags: MessageFlags.IsComponentsV2
    });
    return;
  }
}

async function handleRegisterButton(interaction: ButtonInteraction): Promise<void> {
  const [namespace, action, token] = interaction.customId.split(":");

  if (namespace !== "register" || !action || !token) {
    return;
  }

  if (!interaction.inGuild() || !interaction.guildId) {
    await replyToInteractionWithContainer(interaction, "Kullanım Hatası", [
      "Bu buton yalnızca sunucu içinde kullanılabilir."
    ]);
    return;
  }

  const guild = interaction.guild;

  if (!guild) {
    await replyToInteractionWithContainer(interaction, "Sunucu Hatası", [
      "Sunucu bilgisi alınamadı."
    ]);
    return;
  }

  const panel = pendingPanels.get(token);

  if (!panel) {
    await replyToInteractionWithContainer(interaction, "Panel Hatası", [
      "Bu panel geçersiz veya süresi dolmuş."
    ]);
    return;
  }

  if (panel.guildId !== interaction.guildId) {
    await replyToInteractionWithContainer(interaction, "Panel Hatası", [
      "Bu panel farklı bir sunucu için oluşturulmuş."
    ]);
    return;
  }

  const member = await guild.members.fetch(interaction.user.id).catch(() => null);

  if (!member) {
    await replyToInteractionWithContainer(interaction, "Üye Hatası", [
      "Sunucu üyesi bilgisi alınamadı."
    ]);
    return;
  }

  const settings = getGuildSettings(interaction.guildId);
  const maleRoleId = settings.maleRoleId;
  const femaleRoleId = settings.femaleRoleId;

  if (!maleRoleId || !femaleRoleId) {
    await replyToInteractionWithContainer(interaction, "Eksik Ayar", [
      `Kayıt rolleri eksik. Önce ${inlineCode(".rol-ayarla")} komutunu kullanmalısın.`
    ]);
    return;
  }

  const rolesToRemove = [maleRoleId, femaleRoleId];
  let targetRoleId = "";
  let responseText = "";

  if (action === "male") {
    targetRoleId = maleRoleId;
    responseText = "Erkek rolü verildi.";
  } else if (action === "female") {
    targetRoleId = femaleRoleId;
    responseText = "Kız rolü verildi.";
  } else {
    await replyToInteractionWithContainer(interaction, "Panel Hatası", [
      "Geçersiz panel işlemi."
    ]);
    return;
  }

  try {
    await member.roles.remove(
      rolesToRemove.filter((roleId) => roleId !== targetRoleId && member.roles.cache.has(roleId))
    );

    if (!member.roles.cache.has(targetRoleId)) {
      await member.roles.add(targetRoleId);
    }
  } catch {
    await replyToInteractionWithContainer(interaction, "Rol Hatası", [
      "Rol işlemi tamamlanamadı.",
      "Bot rolünün hedef rollerden yukarıda olduğundan emin olmalısın."
    ]);
    return;
  }

  await replyToInteractionWithContainer(interaction, "İşlem Tamamlandı", [responseText]);
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`${readyClient.user.tag} olarak giriş yapıldı.`);
  console.log(`Aktif komutlar: ${inlineCode(".rol-ayarla")} ve ${inlineCode(".panel olustur")}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.inGuild() || message.author.bot) {
    return;
  }

  try {
    await handlePrefixCommand(message);
  } catch (error) {
    await replyWithContainer(message, "Beklenmeyen Hata", [
      `Bir hata oluştu. ${inlineCode("Konsolu kontrol et.")}`
    ]).catch(() => null);
    console.error("Prefix komut hatası:", error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isButton()) {
      await handleRegisterButton(interaction);
    }
  } catch (error) {
    const message = `Beklenmeyen bir hata oluştu. ${inlineCode("Konsolu kontrol et.")}`;

    if (interaction.isRepliable()) {
      if (interaction.replied || interaction.deferred) {
        await interaction
          .followUp({
            components: [createNoticeContainer("Beklenmeyen Hata", [message])],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          })
          .catch(() => null);
      } else {
        await interaction
          .reply({
            components: [createNoticeContainer("Beklenmeyen Hata", [message])],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
          })
          .catch(() => null);
      }
    }

    console.error("Interaction hatası:", error);
  }
});

client.login(config.token);
