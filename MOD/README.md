# MOD Bot

Discord.js v14 ve TypeScript ile yazılmış gelişmiş moderasyon botu.

## Özellikler

- `.` prefix tabanlı moderasyon sistemi
- `ban`, `kick`, `timeout`, `untimeout`
- `warn`, `warnings`, `unwarn`
- `clear`, `sil`, `lock`, `unlock`, `slowmode`
- `nickname`, `modlog`, `case`
- Otomatik mod-log kaydı
- JSON tabanlı uyarı ve vaka depolama
- Owner ID desteği
- Container Builder v2 görünümü

## Kurulum

1. `.env.example` dosyasını `.env` olarak kopyala.
2. `BOT_TOKEN` ve `OWNER_IDS` alanlarını doldur.
4. `npm install`
5. `npm run build`
6. `npm start`

## Komutlar

- `.help`
- `.ban @uye sebep`
- `.kick @uye sebep`
- `.timeout @uye 10m sebep`
- `.untimeout @uye sebep`
- `.warn @uye sebep`
- `.warnings @uye`
- `.unwarn 3 sebep`
- `.clear 25`
- `.clear 25 @uye`
- `.sil 25`
- `.sil 25 @uye`
- `.lock #kanal sebep`
- `.unlock #kanal sebep`
- `.slowmode 10 #kanal sebep`
- `.nickname @uye "Yeni Ad" sebep`
- `.nickname @uye - sebep`
- `.modlog set #kanal`
- `.modlog reset`
- `.modlog info`
- `.case 4`

## Notlar

- Bot rolü hedef kullanıcılardan ve yönetilecek rollerden yukarıda olmalıdır.
- Tüm komutlar sabit olarak `.` prefix ile çalışır.
- Çok kelimeli takma adlar için tırnak kullanabilirsin.
