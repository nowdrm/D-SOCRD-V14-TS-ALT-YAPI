import "dotenv/config";

const token = process.env.BOT_TOKEN?.trim();
const ownerIds = (process.env.OWNER_IDS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

if (!token) {
  throw new Error("BOT_TOKEN tanımlanmadı.");
}

if (ownerIds.length === 0) {
  throw new Error("OWNER_IDS tanımlanmadı.");
}

export const config = {
  token,
  ownerIds
};
