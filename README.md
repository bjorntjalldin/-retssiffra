# Årets siffra – livespel för Teams-möten

Deltagarna öppnar en länk på mobilen eller datorn, skriver sitt namn och gissar en siffra per runda. Servern räknar ut vem som var närmast och visar en topplista. Spelledaren styr allt från `/host` och delar den skärmen i Teams.

## Så är det byggt

| Del | Fil | Vad den gör |
|---|---|---|
| Spelarvy | `public/index.html` | Gå med, gissa, se svar och placering |
| Spelledarvy | `public/host.html` | PIN-skyddad. Starta, visa svar, nästa runda, slutresultat, nollställ |
| Server | `netlify/functions/api.mjs` | Netlify Function. Sparar spelare och gissningar i Netlify Blobs |
| Frågor och svar | `netlify/functions/questions.mjs` | Rätt svar ligger bara på servern och visas först när spelledaren avslöjar dem |

Ingen databas eller annan tjänst behövs. Netlify Blobs ingår i Netlify.

## Deploya – alternativ A: GitHub + Netlify (rekommenderas)

1. Skapa ett **privat** repo på GitHub, t.ex. `arets-siffra`, och ladda upp hela den här mappen (inte `node_modules`).
2. Netlify → **Add new site → Import an existing project → GitHub** → välj repot.
3. Build-inställningar: lämna build command tomt. Publish directory `public` och functions directory `netlify/functions` läses från `netlify.toml`.
4. **Site configuration → Environment variables → Add a variable**: `HOST_PIN` = en kod bara spelledaren känner till, t.ex. sex siffror.
5. **Deploy**. Byt gärna namn på sajten under *Site configuration → Change site name*, t.ex. `avonova-arets-siffra`. Det blir länken deltagarna ser.
6. Om du satte `HOST_PIN` efter första deployen: **Deploys → Trigger deploy** så att den nya variabeln läses in.

## Deploya – alternativ B: Netlify CLI

```bash
npm install -g netlify-cli
cd "Arets siffra spel"
npm install
netlify login
netlify init                         # skapa en ny sajt
netlify env:set HOST_PIN 123456      # byt till din kod
netlify deploy --prod
```

Dra-och-släpp (Netlify Drop) fungerar **inte**, eftersom den inte bygger serverfunktioner.

## Testa före mötet (5 minuter)

1. Öppna `https://<din-sajt>.netlify.app/host` och logga in med PIN.
2. Öppna `https://<din-sajt>.netlify.app` på mobilen och gå med som testspelare.
3. Kör en runda: **Starta spelet → gissa på mobilen → Visa svaret**.
4. Tryck **Nollställ** när du är klar så att testspelaren försvinner.

## Under mötet

1. Dela fönstret med `/host` i Teams. Klistra in sajtlänken i chatten.
2. Vänta tills alla har gått med (namnen syns på skärmen), tryck **Starta spelet**.
3. Varje runda: läs frågan, låt nedräkningen gå (20–45 s, välj i listan), tryck **Visa svaret** och sedan **Runda X**. Mellanslag fungerar som huvudknapp.
4. Efter runda 10: **Visa slutresultat**.

Regler i spelet: i varje runda får den som är närmast rätt svar 3 poäng, näst närmast 2 poäng och tredje närmast 1 poäng (över eller under spelar ingen roll; vid exakt samma avstånd placeras den som svarade först högst). Flest poäng totalt vinner. Vid lika poäng avgör lägst genomsnittlig avvikelse.

## Uppdatera siffrorna

Ändra `answer` (och vid behov `fun` och `source`). Frågor med `answer: null` hoppas över automatiskt tills siffran är ifylld. Ändra i `netlify/functions/questions.mjs` och deploya igen. Med GitHub räcker det att spara ändringen i repot.

## Säkerhet och data

- Sajten är publik för den som har länken. Den är märkt `noindex` så att sökmotorer inte listar den.
- Rätt svar skickas inte till webbläsaren förrän spelledaren visar dem.
- Spelet sparar bara deltagarnas namn och gissningar. Inget annat samlas in.
- Siffrorna är interna, icke-finansiella volymer. Ta ner sajten efter mötet (*Site configuration → Delete site*) eller tryck **Nollställ**.
