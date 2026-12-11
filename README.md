# AsztroApp 6.0

Asztrológiai hatásnaptár iOS-re, telepíthető webalkalmazásként (PWA). A felhasználó a születési dátumát, pontos idejét és helyét adja meg; a bolygók, az aszcendens és a házak jegyét a backend számolja ki és tárolja el.

## Nézetek

- **Aktuális**: a kiválasztott személy hat fő pontjának (Nap, Aszcendens, Hold, Merkúr, Vénusz, Mars) hatása az adott napon, a következő változás dátumával és színével.
- **Havi**: a kiválasztott év és hónap változásai mind a 12 jegyre, a hónap előtti utolsó és a hónap utáni első változással együtt.
- **Éves**: sorokban a jegyek, oszlopokban a hónapok négy részre bontva (1–6., 7–14., 15–21., 22.–hó vége); a cellában a változás napja és színe. Listaként is megjeleníthető.

## Akadálymentesség

- VoiceOver: minden szín szöveggel is szerepel, a táblázat cellái felolvasható szöveget kapnak („január 7–14.: változás január 10. kék”).
- A betöltés és a hibák élő régióban hangzanak el, a fókusz a találat címére ugrik.
- Dinamikus betűméret (iOS Szövegméret), legalább 44 pontos érintési felületek, sötét mód, csökkentett mozgás.

## Adatvédelem és biztonság

- A frontend mindig csak a kért nap, hónap vagy év adatait kapja meg; a teljes adattábla soha nem kerül ki.
- Belépés e-mail címmel és jelszóval; a jelszó sózott, iterált SHA-256 hash-ként tárolódik. A régi, nyílt szöveges jelszavak az első belépéskor automatikusan hash-re váltanak.
- Munkamenet-token (90 nap), a táblában csak a hash-e szerepel. Kijelentkezéskor érvénytelenné válik.
- Minden kérésnél ellenőrzés, hogy a személy a bejelentkezett fiókhoz tartozik-e. Belépési és regisztrációs próbálkozások korlátozása.
- A service worker csak az alkalmazás vázát tárolja, API-választ soha.
- A tesztadatok (`test/*.json`) nincsenek a repóban.

## Csillagászati számítás és helykeresés

- A képletet a backend helyben számolja (Meeus / Schlyter-algoritmusok, Placidus házak; 66° szélesség fölött Porphyry). Swiss Ephemeris-szel összevetve 300 véletlen eseten a bolygók hibája néhány ívperc alatt marad, az aszcendensé és a házaké 1′ alatt.
- Településkereséshez az ingyenes, kulcs nélküli [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api) szolgál; ez az időzónát is visszaadja, a nyári időszámítást az Apps Script kezeli. Születési adat nem megy külső szolgáltatáshoz, csak a keresett településnév.
- Kiron és Eris nem számolódik (az oszlopok üresek maradnak).

## Telepítés

### Backend (Google Apps Script)

1. Nyisd meg az `asztroapp_adatok_V6` táblát → Bővítmények → Apps Script.
2. Másold be a `backend/Code.gs` és `backend/Astro.gs` tartalmát (két külön fájl), a `backend/appsscript.json` tartalmát pedig a projekt manifestjébe (Projektbeállítások → „appsscript.json” megjelenítése).
3. Futtasd egyszer a `setup()` függvényt. Ez létrehozza a hiányzó oszlopokat és a `sessions` lapot, napi takarító triggert állít be, és feltölti az adat-gyorsítótárat.
4. Telepítés → Telepítések kezelése → a meglévő webalkalmazás szerkesztése → Új verzió. Így az URL nem változik.
5. A hatásadatokat a backend a saját (`asztroapp_adatok_V6`) táblájának `adat_forras` lapjáról olvassa (2022–2027). Másik táblához add meg a `DATA_SPREADSHEET_ID` szkripttulajdonságot. Az 5.3-as verzió továbbra is az `asztroapp_adatok v5.3.29` táblát használja.
6. Ha az `adat_forras` lap változik, futtasd a `refreshSourceCache()` függvényt (vagy várj 6 órát).

### Frontend

A webalkalmazás URL-je a `config.js` fájlban van. A GitHub Pages a `main` ágat szolgálja ki, ez az ág csak összefésülés után kerül élesbe.

## Fejlesztői tesztek

```
node test/backend.test.js <adat_forras.json>
node test/grid.test.js 2027
node test/devserver.js <adat_forras.json>   # http://localhost:5178
```

Az adatfájlok (az `adat_forras` lap JSON-exportja és a minta-táblázat) helyben maradnak, a repóba nem kerülnek.
