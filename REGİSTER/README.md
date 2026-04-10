# Register Bot

Discord.js v14 ve TypeScript ile hazırlanmış butonlu kayıt rol botudur.
Komutlar `.` prefix ile çalışır.

## Kurulum

1. `.env.example` dosyasını `.env` olarak kopyalayın.
2. `BOT_TOKEN` ve `OWNER_IDS` değerlerini doldurun.
3. `npm install`
4. `npm run dev`

İstersen yalnızca TypeScript izlemek için `npm run watch` kullanabilirsin.

## Komutlar

- `.rol-ayarla @erkekRol @kizRol`: Erkek ve kız rolünü belirler.
- `.panel olustur`: Butonlu rol panelini oluşturur.

## Notlar

- Komutlar yalnızca `.env` içindeki `OWNER_IDS` listesinde bulunan kullanıcılar tarafından kullanılabilir.
- Panel butonlarına kullanıcılar basarak rolü doğrudan kendileri alabilir.
- Panel kapatma butonu yalnızca bot sahibi tarafından kullanılabilir.
