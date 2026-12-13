# Spiritelli Tracker

Web app per tenere traccia degli spiritelli di Fortnite. Funziona senza server: è composta da tre file statici (hostabili su GitHub Pages) e usa **Firebase** (Authentication con Google + Firestore) per login e database.

## File del progetto

| File | Contenuto |
|---|---|
| `index.html` | Struttura della pagina, librerie esterne (SheetJS per import/export, jsPDF per il PDF) e un piccolo script di diagnostica |
| `style.css` | Stile. In cima c'è il blocco `TEMA STAGIONALE` con i colori e le dimensioni da cambiare ad ogni stagione. Il contatore *Posseduti* e il controllo *Ordina per* condividono la stessa classe `.pill` (colori `--pill-bg`, `--pill-text`, `--pill-num`): cambiando quella regola si aggiornano entrambi. Nel tema Bifrost il martello e il fulmine sotto il titolo sono due disegni SVG dentro la regola `header::after` di `style.css`: i loro colori si cambiano direttamente nel codice dei disegni |
| `app.js` | Tutta la logica: Firebase, interfaccia, funzioni admin, amici, PDF, log |
| `import_prova.csv` | File di esempio per l'import (Jonesy e Avventura, varianti base, oro, trucchi, hacker, cacciatore) |

## Configurazione

1. **Firebase:** crea un progetto su console.firebase.google.com e aggiungi un'app Web.
2. **Authentication:** abilita il provider **Google** e, in *Impostazioni > Domini autorizzati*, aggiungi il dominio di GitHub Pages (es. `tuonome.github.io`).
3. **Firestore:** crea il database e incolla le regole riportate più sotto.
4. **`app.js`:** nel blocco `FIREBASE_CONFIG` sostituisci i valori `INCOLLA_QUI` con quelli della tua app web. Cambia solo i valori tra virgolette: non incollare le righe `import` dello snippet della console Firebase.
5. **Admin:** in `app.js` scrivi le email degli admin in `ADMIN_EMAILS`. Devono coincidere con quelle nelle regole Firestore.
6. **Pubblicazione:** carica i file nel repository e attiva *Settings > Pages*.

Le chiavi web di Firebase non sono segrete: la sicurezza è garantita dalle regole Firestore.

### Regole Firestore consigliate

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    function isAdmin() {
      return request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.token.email in ['tuamail@gmail.com'];
    }
    match /sprites/{id} { allow read: if true; allow write: if isAdmin(); }
    match /config/{id}  { allow read: if true; allow write: if isAdmin(); }
    match /log/{id}     { allow read, create: if isAdmin(); }
    match /users/{uid} {
      allow read: if request.auth != null;
      allow write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

Note di sicurezza:
- La lista `ADMIN_EMAILS` in `app.js` serve solo a mostrare i pulsanti admin: chi può davvero scrivere è deciso dalle regole.
- Ogni utente loggato può leggere i documenti `users` (nome, amici, stati): serve per mostrare i nomi degli amici. L'UID funziona quindi da "chiave" per essere aggiunti come amico: condividilo solo con chi vuoi.
- Facoltativo: in Google Cloud > Credenziali puoi limitare la chiave API al tuo dominio e impostare un avviso di budget.

### Icona e schermata Home

L'icona compare sulla scheda del browser e come icona del collegamento quando la pagina viene salvata sulla Home di Android (Chrome: menu ⋮ > *Aggiungi a schermata Home*). Serve questo gruppo di file, da caricare insieme agli altri nello stesso repository:

| File | Uso |
|---|---|
| `favicon.ico`, `favicon-32.png` | scheda del browser |
| `icon-192.png`, `icon-512.png` | icona del collegamento Android (sfondo trasparente) |
| `icon-maskable-512.png` | versione "adattiva" di Android, con margine di sicurezza e sfondo pieno, per i launcher che ritagliano l'icona in cerchio o altre forme |
| `apple-touch-icon.png` | iPhone e iPad |
| `manifest.json` | nome, icone e colori usati da Android per il collegamento |

I collegamenti sono nell'`<head>` di `index.html`. Il colore `#082a38` (barra del browser e sfondo di avvio) è scritto in `manifest.json`, nel tag `theme-color` di `index.html` e come sfondo di `icon-maskable-512.png` e `apple-touch-icon.png`: se un tema stagionale cambia lo sfondo, vanno aggiornati i primi due. Chi ha già salvato la pagina sulla Home deve rimuovere il collegamento e crearlo di nuovo per vedere la nuova icona.

## Come funziona

### Per tutti i visitatori
- L'elenco globale degli spiritelli è visibile anche senza login. Le varianti non possedute appaiono oscurate (il nome della variante resta del suo colore, ben leggibile).
- Ogni spiritello ha una riga con l'avatar e una casella per ogni variante.

### Per gli utenti loggati (Google)
- **Stati:** un click o tap su una variante la fa passare da *non posseduta* a *posseduta* (✓), poi a *incoronata* (👑), poi di nuovo a *non posseduta*. L'utente salva solo il proprio stato.
- **Ordina per:** accanto al filtro (visibile anche senza login) si sceglie il criterio, *Data di aggiunta*, *Rarità* o *Alfabetico*, e con le frecce ▲ (crescente) e ▼ (decrescente) il verso. *Data di aggiunta* segue l'ordine in cui gli spiritelli sono stati aggiunti; per quelli importati da file vale l'ordine delle righe del file. *Rarità* segue l'ordine di `RARITIES` in `app.js` (di default raro, epico, leggendario, mitico); gli spiritelli senza rarità restano sempre in fondo. A parità di criterio si usa l'ordine di aggiunta. L'ordinamento cambia solo la visualizzazione: non modifica i dati, l'esportazione e il PDF.
- **Filtro:** *Tutti* (mostra anche i non disponibili), *Solo disponibili*, *Solo posseduti* (senza i non disponibili), *Solo mancanti* (include i non disponibili). Il filtro agisce sulle singole varianti: in ogni riga restano visibili solo quelle che lo soddisfano. Una variante appena toccata resta visibile finché non si cambia filtro.
- **Non disponibile:** una variante non ancora disponibile mostra un lucchetto al posto del bollino, il nome oscurato e la data di rilascio (o *data da definire*); non si può segnare. Se tutte le varianti di una riga non sono disponibili, la riga (avatar compreso) è oscurata. Le varianti non disponibili non contano nel totale del contatore e non sono tra i *mancanti* del PDF.
- **Contatore:** accanto al filtro mostra *Posseduti: X / Y*. Ogni variante di ogni spiritello conta come un elemento; posseduta e incoronata contano entrambe come possedute, e tra parentesi (👑 N) compare quante sono incoronate. Il conteggio non dipende dal filtro scelto.
- **Amici:** si aggiungono tramite UID (visibile nella finestra *👥 Amici*, dove ci sono anche i pulsanti per condividere il proprio UID su WhatsApp, che apre la chat con il messaggio pronto, e su Discord, che copia il messaggio negli appunti e apre Discord: va incollato nella chat). Sotto ogni variante compaiono i nomi degli amici che la possiedono (incoronata vale come posseduta), in un colore sempre leggibile anche se la variante dell'utente è oscurata.
- **Backup (💾):** la finestra *Backup* permette di esportare e importare la propria checklist in un file `txt`.
  - *Esporta:* scrive una riga per spiritello, nell'ordine della lista globale, con le sole varianti presenti e il loro stato: `Nome | Variante: stato | Variante: stato` (stati: *non posseduto*, *posseduto*, *incoronato*). Il file si chiama `backup_checklist_AAAA-MM-GG_capXstY.txt`: data dell'export e numeri di capitolo e stagione presi dal titolo in `<header><h1>` della pagina (formato `Capitolo 4 Stagione 7` oppure `C4S7`; se non li trova, il nome termina con la data).
  - *Importa:* confronta nomi di spiritelli e di varianti con la lista globale (senza distinguere maiuscole e accenti) e mostra un riepilogo: quanti spiritelli sono conformi e verranno importati, quali non combaciano e verranno scartati, e le eventuali varianti non riconosciute. Solo dopo la conferma scrive i dati. Per gli spiritelli conformi lo stato delle varianti presenti nel file sostituisce quello attuale; tutto il resto della checklist resta com'è. Le righe che iniziano con `#` sono commenti.
- **PDF:** *📄 PDF* esporta la lista personale (incoronati, posseduti e mancanti per ogni spiritello). Si può condividere su WhatsApp o Discord (da smartphone si apre il menu di condivisione; da PC il PDF viene scaricato e si apre l'app) oppure salvare sul dispositivo.

### Per gli admin
- **＋ Spiritello:** crea una riga con nome, URL dell'avatar, rarità e varianti presenti. Con la casella *Non disponibile* si indica la data di rilascio dello spiritello (vuota = a tempo indeterminato) e la data di ogni variante; la spunta *Applica la data a tutte le varianti* copia la data dello spiritello su tutte. Tutte le varianti di uno spiritello non disponibile risultano non disponibili. Alla data di rilascio (data del dispositivo, dalle 00:00; la pagina si aggiorna da sola a mezzanotte) lo spiritello e le sue varianti diventano disponibili in automatico; se la data di una variante è successiva a quella dello spiritello vale la più tarda. Con la data vuota restano non disponibili finché l'admin non toglie la spunta *Non disponibile* dalla modifica (✎), cosa possibile anche prima della data. La spunta resta salvata anche dopo la data: puoi toglierla quando vuoi.
- **✎ / 🗑 su ogni riga:** modifica nome, avatar, rarità (sfondo dell'avatar) e varianti dello spiritello, oppure lo elimina.
- **🎨 Varianti:** le varianti sono globali, cioè hanno lo stesso nome e colore per tutti gli spiritelli.
  - modifica di nome e colore di ogni variante;
  - (la creazione di una nuova variante si fa ora da *Collezioni → ✎ Modifica*, vedi sotto);
  - per ogni variante, spunta *non disp.* e data di rilascio modificabili in qualsiasi momento (vale per tutti gli spiritelli);
  - eliminazione di una variante (viene tolta da tutti gli spiritelli);
  - **riordino con le frecce ▲▼** a sinistra di ogni variante: sposta la variante su o giù e salva subito l'ordine. L'ordine vale per tutti gli spiritelli e non tocca i dati degli utenti.
- **⬆ Importa:** carica un elenco da file `txt`, `csv`, `xlsx` o `ods`.
- **⬇ Esporta:** scarica il database globale in `csv`, `txt`, `xlsx` o `ods`, utile come backup.
- **📜 Log:** mostra le ultime 5 modifiche.

### Formato del file di import
Una riga per spiritello, con campi separati da `;`, tab o virgola:

```
Nome; collezione (oppure -); rarità (oppure -); disponibilità; data di rilascio (oppure -); URL avatar (oppure -); variante1; variante2; ...
```

- **Rarità:** `raro`, `epico`, `leggendario`, `mitico` (senza distinzione tra maiuscole e minuscole). La rarità colora lo sfondo dell'avatar nella pagina principale, con una sfumatura che parte dal colore pieno in alto e si scurisce scendendo (intensità regolabile con `RARITY_FADE` in cima ad `app.js`). Se la cella è vuota, contiene `-` o il testo non è riconosciuto, lo sfondo non c'è. Nome e colore di ogni rarità si cambiano nel blocco `RARITIES` in cima ad `app.js`, dove si possono anche aggiungere o togliere rarità.
- **File vecchi** (senza colonna rarità, `Nome; URL; varianti…`): vengono riconosciuti dall'intestazione (se la seconda cella parla di avatar o URL) oppure dal fatto che la seconda colonna contiene URL. In quel caso le rarità già impostate restano invariate. Con la colonna rarità, invece, il valore del file sostituisce quello attuale.
- **Disponibilità e data di rilascio:** `disponibile` oppure `non disponibile`; la data si scrive `AAAA-MM-GG` o `GG/MM/AAAA` (da Excel vanno bene anche le celle data) ed è letta solo per gli spiritelli non disponibili. Data vuota, `-` o non leggibile = a tempo indeterminato. La disponibilità delle singole varianti e le loro date non fanno parte del file: si gestiscono dalla finestra *Varianti* (e dalla modifica dello spiritello).
- **Formati precedenti:** `Nome; rarità; URL; varianti…` e `Nome; URL; varianti…` vengono ancora riconosciuti (dall'intestazione, oppure dal contenuto della 2ª e 3ª colonna) e lasciano invariate disponibilità e rarità esistenti.
- `-` indica un URL vuoto (nella colonna avatar il vecchio avatar viene mantenuto). Il numero di varianti può essere diverso da riga a riga. La riga di intestazione è facoltativa.
- **Collezione:** gli spiritelli importati entrano nella lista attuale e nella collezione indicata (confronto senza maiuscole/accenti). Se una o più collezioni non esistono (anche per errori di battitura) compare un riepilogo con le nuove collezioni e i loro spiritelli: si può creare tutto e importare, oppure tornare indietro. I file senza la colonna collezione vengono riconosciuti e lasciano invariata la collezione.
- Le varianti del file vengono **aggiunte** a quelle esistenti: nessuna variante viene cancellata e le esistenti mantengono nome, colore e ordine (se erano archiviate tornano attive).
- Gli spiritelli seguono l'**ordine del foglio**, non quello alfabetico.
- La casella *Togli dalla lista attuale gli spiritelli non presenti nel file* (spenta di default) li archivia: spariscono dalla lista ma restano nella loro collezione. Se è spenta restano in fondo all'elenco.

### Log delle modifiche
Visibile solo agli admin. Registra: caricamento di una nuova lista, aggiunta di una variante (nome e colore), modifica ed eliminazione di una variante, aggiunta ed eliminazione di uno spiritello, modifica di uno spiritello (cambio nome, avatar, varianti aggiunte o eliminate).

### Collezioni e archivio
- **📚 Collezioni** (tutti): tendine con le collezioni, dalla più recente (★ attuale, solo quella in cima) alle più vecchie; la collezione attuale non coincide per forza con la lista della home. Ogni spiritello è un pallino con avatar su sfondo di rarità, seguito da un pallino per variante nel suo colore con il nome sotto; oscurati se non posseduti. Un click cambia lo stato come nella lista principale.
- **Lista attuale:** uno spiritello è visibile se è non archiviato (oppure ha raggiunto la *data di aggiunta*) e non ha superato la *data di partenza* alle 15:00 (ora del dispositivo, controllo ogni 30 s). Nessun dato viene cancellato: esce dalla lista e resta nella sua collezione.
- **Admin, da Collezioni:** si spuntano gli spiritelli e *Aggiungi selezionati alla lista attuale* chiede data di aggiunta e di partenza (entrambe facoltative) con riepilogo prima della conferma; *Assegna collezione ai selezionati* sposta spiritelli in una collezione (anche nuova, con conferma). In ogni tendina gli admin hanno ▲▼ (riordino: la prima è l'attuale), *Rinomina* ed *Elimina* (gli spiritelli non vengono eliminati, finiscono in «Senza collezione»). Le nuove collezioni create da import o modifica si aggiungono in cima. Gli spiritelli senza collezione compaiono in «Senza collezione».
- **Ritorni in home:** gli spiritelli di ritorno (da Collezioni) con rilascio entro 7 giorni compaiono in fondo alla lista attuale sotto l'intestazione «Spiritelli di ritorno in arrivo», con bordo tratteggiato, etichetta *↩ Ritorno · dal gg/mm* e varianti bloccate (🔒) con la data. Si distinguono così dai nuovi inediti, che restano in ordine normale con *🔒 rilascio gg/mm*. Non contano nei contatori e non si selezionano; alla data di rilascio entrano normalmente. Aggiungendo spiritelli all'elenco da Collezioni, le loro varianti archiviate vengono ripristinate (il riepilogo le elenca), così in home hanno le varianti.
- **⏳ Ritorni previsti** (tutti): spiritelli programmati per tornare nella lista, cioè archiviati con una *data di aggiunta* futura (si impostano da Collezioni → *Aggiungi selezionati alla lista attuale*). Sono raggruppati per coppia rilascio/partenza, con la stessa vista delle collezioni ma in sola lettura (i bollini mostrano lo stato di chi guarda). Alla data di rilascio entrano da soli nella lista attuale e spariscono dalla schermata. Gli admin possono *Modifica date* (per l'intero gruppo) e *Rimuovi selezionati* (tornano semplicemente nell'archivio).
- **Modifica collezione (admin, ✎ in ogni tendina):** rinomina la collezione e crea una *nuova variante* (colore, nome, eventuale non disponibilità con data di rilascio) che viene aggiunta a tutti gli spiritelli della collezione, anche a quelli già in home. Se il nome è quello di una variante esistente viene riusata. Se nessuno spiritello della collezione è in home la variante nuova va nell'archivio varianti.
- **Varianti di un singolo spiritello (admin):** il pulsante 🎨 su ogni riga di Collezioni permette di aggiungere o togliere varianti a quello spiritello. Lo spiritello è lo stesso dato della home: modificarlo da una parte (✎ in home o 🎨 nelle collezioni) lo modifica anche nell'altra.
- **Importa collezione (admin, da Collezioni):** stesso formato dell'import della home, ma gli spiritelli vanno solo nell'archivio, nella loro collezione, senza entrare nella lista attuale; si aggiungono alla home più avanti con *Aggiungi selezionati alla lista attuale*. Se il file non ha la colonna collezione si scrive il nome nel campo. Le collezioni nuove (con conferma) si aggiungono in cima, quindi diventano l'attuale: se importi una collezione vecchia, riordinala con ▲▼. Gli spiritelli già esistenti vengono aggiornati e restano dove sono; le varianti nuove vengono aggiunte direttamente all'*Archivio varianti* (non compaiono tra quelle principali) e quelle già esistenti, attive o archiviate, restano come sono. Per usarle nella home basta ripristinarle (↩) dall'archivio varianti.
- **Admin, selezione:** il pulsante *☑ Seleziona* mostra un bollino su ogni riga della lista e una barra arancione con *Seleziona tutti* (solo quelli mostrati dal filtro), *📦 Archivia selezionati* (toglie dalla lista attuale, restano nella collezione, con riepilogo), *🗓 Modifica data rilascio/partenza* (con riepilogo), *Deseleziona tutti* e *Smetti di selezionare*. Nella modifica ✎ si impostano collezione e data di partenza del singolo spiritello; se la collezione non esiste viene chiesto di crearla.
- **Varianti:** il pulsante 📦 archivia una variante (nascosta nella lista attuale e nel contatore, visibile nelle collezioni); *Archivio varianti* permette di modificarne nome, colore e disponibilità (le modifiche valgono ovunque) o di ripristinarla.
- **In partenza:** gli spiritelli che partono entro 7 giorni hanno la scritta rossa, un contatore in cima alla lista e un popup rosso all'apertura.

## Struttura dei dati (Firestore)

- `sprites/{id}`: `name`, `avatar`, `rarity` (chiave della rarità, es. `epico`; vuota = nessuna), `na` (non disponibile), `rel` (data di rilascio `AAAA-MM-GG`, vuota = indeterminata), `vrel` (data per ogni variante: chiave variante → data), `variants` (lista di chiavi), `order` (posizione nell'elenco), `col` (chiave collezione), `arch` (archiviato), `from` / `until` (data di aggiunta e di partenza alle 15:00, facoltative)
- `config/variants`: `list`, elenco globale ordinato di `{key, name, color}` più, se non disponibile, `na: true` e `rel`, e `arch: true` se archiviata
- `config/collections`: `list` (`{key, name}`) dalla più vecchia alla più recente; l'ultima è la collezione attuale
- `users/{uid}`: `name`, `friends` (lista di UID), `states` (chiave `idSpiritello__chiaveVariante` con valore 1 = posseduto, 2 = incoronato; assente = non posseduto)
- `log/{id}`: `text`, `ts`, `by`

Gli stati degli utenti usano la chiave della variante, non la sua posizione né il suo nome: cambiare ordine, nome o colore di una variante non altera i dati salvati dagli utenti.

## Cronologia delle modifiche

1. **Prima versione:** interfaccia pubblica con spiritelli oscurati, login Google, stati non posseduto / posseduto / incoronato, varianti con colore globale, amici via UID, PDF con condivisione, funzioni admin (spiritelli, varianti, import ed export in vari formati), stile modificabile da `style.css`.
2. **Filtro corretto:** il filtro *posseduti / mancanti* ora agisce sulle singole varianti e non sull'intero spiritello, perché prima quasi tutte le righe comparivano in entrambi i filtri.
3. **Riordino delle varianti:** nella finestra *Varianti*, con ordine globale salvato (inizialmente a trascinamento, poi sostituito dalle frecce ▲▼ perché il trascinamento non funzionava in modo affidabile). Il nome della variante resta leggibile anche quando è oscurata.
4. **Import e log:** l'import sostituisce le varianti con quelle del nuovo file, mantiene l'ordine del foglio e offre la sostituzione completa dell'elenco. Aggiunta la sezione *Log* con le ultime 5 modifiche. Nella modifica di uno spiritello ora si può cambiare anche il nome.
5. **Diagnostica:** se Firestore non risponde, rifiuta la lettura o `app.js` non parte, la pagina mostra un messaggio d'errore invece del caricamento infinito.

6. **Contatore e condivisione UID:** contatore posseduti/totale accanto al filtro; pulsanti WhatsApp e Discord per condividere il proprio UID nella finestra *Amici*.
7. **Backup checklist:** esportazione e importazione della checklist personale in `txt`, con riepilogo e conferma prima dell'import.
8. **Rarità:** nuova colonna nel formato di import ed export (dopo il nome) e menu nella modifica spiritello. Il colore corrispondente diventa lo sfondo dell'avatar; i colori sono definiti in `RARITIES` in cima ad `app.js`.
9. **Non disponibile:** spiritelli e varianti non ancora rilasciati, con data di rilascio, lucchetto, riga oscurata e nuove colonne nel formato di import ed export.
10. **Disponibilità automatica e filtri:** la data di rilascio rende disponibili spiritelli e varianti in automatico; nuovo filtro *Solo disponibili*; *Solo posseduti* nasconde i non disponibili, *Solo mancanti* li mostra.
11. **Ordina per:** ordinamento per data di aggiunta, rarità o alfabetico, crescente o decrescente.

12. **Collezioni e archivio:** colonna collezione in import/export, finestra *Collezioni*, aggiunta alla lista con date di aggiunta e partenza (rimozione automatica alle 15:00), archiviazione, archivio varianti, import che aggiunge varianti senza cancellarne, avviso rosso per gli spiritelli in partenza. Le regole Firestore non cambiano.

## Risoluzione dei problemi

- **Caricamento infinito:** controlla la console del browser (F12). Cause tipiche: chiavi in `FIREBASE_CONFIG` errate o righe `import` incollate per sbaglio, deploy di GitHub Pages non ancora terminato (scheda *Actions*), regole Firestore che bloccano la lettura.
- **Pulsanti admin assenti:** l'email dell'account deve essere identica in `ADMIN_EMAILS` e nelle regole Firestore.
- **Log vuoto o non salvato:** verifica di aver aggiunto il blocco `match /log/{id}` alle regole.
- **Login Google che non si apre:** controlla che il dominio di GitHub Pages sia tra i *Domini autorizzati* di Authentication.
