# Shield Guard Bot

Discord.js v14 + TypeScript ile yazılmış gelişmiş bir guard bottur.

## Özellikler

- Rol verme koruması
- Rol alma koruması
- Rol oluşturma koruması
- Rol silme koruması
- Rol güncelleme koruması
- Kanal oluşturma koruması
- Kanal silme koruması
- Kanal güncelleme koruması
- Owner ID mantığı
- Güvenli kullanıcı listesi
- Log kanalı ayarı
- Ceza modu: `ban`, `kick`, `derank`
- Tek komutla açılan butonlu yönetim paneli

## Kurulum

1. `.env.example` dosyasını `.env` olarak kopyala.
2. `BOT_TOKEN` ve `OWNER_IDS` alanlarını doldur.
3. `npm install`
4. `npm run build`
5. `npm start`

## Kullanım

- Sunucuda sadece `.guard` yaz.
- Açılan panelden bütün ayarları butonlar ve seçim menüleri ile yönet.
- Yazılı alt komut yoktur.

## Yetki Mantığı

- `.guard` panelini sadece `.env` içindeki `OWNER_IDS` ve sunucu sahibi açabilir.
- Koruma tarafında sadece `OWNER_IDS`, güvenli kullanıcı listesi ve botun kendisi bypass edilir.
