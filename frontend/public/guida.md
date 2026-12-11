Il processo per effettuare i calcoli necessita di una serie di dati pre-impostati. Molti di questi sono statici, o abbastanza statici come il Catalogo CPV, Catalogo ATECO, Tabelle TOL. Al contrario gli Indici ISTAT necessitano continuamente di aggiornamenti per far funzionare correttamente il programma.

Prima di procedere alla creazione di una pratica è bene verificare che gli Indici ISTAT in vostro possesso 1) esistano nel database, e 2) abbiano una “Query SDMX” attiva. 

Le query sono delle voci di richiamo all’interno di ISTAT che permettono di prelevare i dati grezzi per uno specifico indice, generalmente collegato ad un codice ATECO o ECOICOP.

La Query viene salvata la prima volta, e poi riutilizzata dalla macchina per le volte successive, ovvero quando sarà necessario reperire gli indici aggiornati.

Per procedere al controllo: andare nella voce di menu (in alto barra nera) **“Indici ISTAT”**. Nel primo blocco compariranno su una riga le 5 macro-sezioni relative alle **TOL** e alle **tabelle D2/D3** della legge 36/2023 (`PPI`, `PPS`, `IR`, `PC/NIC`, `TOL`). Poco sotto un motore di ricerca, possiamo cercare per codice o per nome descrittivo

![](screenshots/sdmx-1.png)

Se il risultato mostra una Icona **“sdmx”** significa che è già presente una query ed è solo sufficiente aggiornare i dati con i tasti funzione posti alla destra.

Il pulsante con la matita permette di modificare la base temporale.  Ovvero per default vengono aggiornati i dati fino al mese precedente, se sono disponibili. Mentre la base di partenza, cioè la data di inizio, è quella impostata al tempo del salvataggio della Query stessa. Tramite questa funzione è possibile espandere questo parametro.

Dall’immagine qui sotto, possiamo vedere la Query per esteso, e poco sotto la strategia, ovvero la data fine del periodo dei dati (tipicamente il mese precedente) e la strategia opposta, ovvero per l’inizio di cattura dei dati. Una volta salvato, è necessario poi premere il tasto aggiorna visto in precedenza per rendere effettive le modifiche.

![](screenshots/sdmx-2.png)

## Cosa succede se non è presente la Query?

Dobbiamo reperirla andando a filtrare opportunamente la base dati di Istat. In alto, come anticipato, ci sono cinque sezioni, che corrispondono alle **TOL** (`145_362_DCSC_INDICITOL_1`) e agli indici delle **tabelle D2 e D3**. Dentro ognuna di esse è presente il pulsante **“Apri EsploraDati”**, il quale ci aprirà una nuova finestra del browser portandoci dentro il database di Istat nella macro-sezione di riferimento corretta.

Utilizziamo il tasto **“Selezioni”** (icona a forma di imbuto) in alto a sinistra, si apre una procedura a passi che può variare a seconda della sezione di riferimento. In linea di massima consiglio di compilarle tutte. Con maggiore attenzione  all’indice ATECO o codice ECOICOP che ci permetterà di ottenere l’indice preciso. Una volta applicati i filtri vedremo a video la tabella con i dati grezzi degli indici, sopra in alto a destra sono presenti tre tasti, il primo con il simbolo “< >” è la Query SDMX.  Copiamo il codice della sezione "Query del dato" generalmente quella più in basso. Si veda l'immagine seguente:

![](screenshots/sdmx-3.png)

Una volta copiata la query, torniamo a RevisionePrezzi, sempre nella pagina **“Indici ISTAT”** dove eravamo in precedenza (e che dovrebbe essere rimasta aperta nel browser). In alto è presente il tasto “Importa Query SDMX”, nella maschera che appare basta incollare e premere “Importa”. La macchina provvederà a scaricare i dati. A seconda della quantità richiesta potrebbe metterci anche qualche minuto.

Per i gruppi ISTAT standard (PPI, PPS, Retribuzioni ATECO, NIC ECOICOP 2, TOL) è inoltre disponibile il pulsante **“Popola query mancanti”**, che mostra un'anteprima delle serie predicibili e salva in DB le query SDMX mancanti senza chiamare ISTAT. Dopo il popolamento è possibile eseguire un **“Test a campione (3)”** per verificare rapidamente lo stato HTTP (`200 OK` vs errore) oppure avviare **“Verifica e scarica in coda”** nel pieno rispetto del limite ISTAT (massimo 3 query al minuto).

Se abbiamo più indici richiesti dal CPV, dobbiamo ripetere la procedura per ognuno di essi. Lo scopo è di avere prima della pratica i dati più “*freschi*” possibile.

## Avvio della procedura di calcolo

Possiamo procedere alla creazione di una nuova pratica sotto “Dashboard” con il tasto **“+ Nuova Pratica”**, che apre una finestra modale dedicata (senza spostare l'elenco delle pratiche esistenti). Dalla stessa Dashboard è inoltre disponibile il tasto **“Duplica”** su ogni pratica per copiarne i dati di apertura e il tipo contratto e ripartire direttamente dal Passo 2.

La prima schermata chiede una serie di dati, per lo più opzionali. Se li compilate questi verranno riportati sulla scheda finale stampabile. Obbligatorio solo il “titolo della pratica”. E’ possibile anche fornire il docx o il pdf della pratica dove sono presenti il CPV, Cig, Cup eccetera, è un servizio sperimentale e potrebbe non funzionare. 

Nota: **Il documento caricato viene elaborato dentro la macchina e non fa uso di servizi esterni.**

![](screenshots/inizio_pratica.jpeg)

La schermata successiva ci porta alla scelta della tipologia di tipo di contratto che stiamo ricalcolando, in questa fase dobbiamo scegliere tra le 4 possibili tipologie. Indicando se si tratta di un contratto di durata e se è ad esecuzione istantanea.

![](screenshots/tipo_contratto.jpeg)


Il passaggio numero due, per **Servizi, Forniture e Misti**, è quello relativo all’indicazione del CPV. Attraverso la procedura possiamo richiamarlo per numero o per descrizione. Se questo ricade dentro la classificazione prevista dalla legge, ovvero le tabelle D2 o D3, **compilerà automaticamente** i codici ATECO dal testo contrattuale. 

Rimarrà in carico all’utente la ripartizione, se i codici sono più di uno, dei pesi in percentuale sulla suddivisione economica del contratto.

Per i contratti di **Lavori**, il passaggio numero due propone la selezione delle **TOL** (Tipologie Omogenee Lavorazioni, obbligatorie per le procedure avviate dalla pubblicazione del D.M. MIT 743/2026). Per bandi o affidamenti precedenti è disponibile l'opzione **“Procedura antecedente al D.M. MIT 743/2026 (senza TOL)”**, che consente di cercare e selezionare una serie ISTAT di riferimento oppure più serie ponderate (con somma dei pesi pari al 100%, se previste nei documenti di gara). In regime Pre-TOL, soglia e percentuale riconosciuta vengono determinate automaticamente in base al mese di aggiudicazione (periodo base):
- **Dal 31/12/2024 al 26/04/2026** (post Correttivo D.Lgs. 209/2024): soglia **3%**, riconoscimento **90%** dell'eccedenza.
- **Dal 01/07/2023 al 30/12/2024** (D.Lgs. 36/2023 testo originario): soglia **5%**, riconoscimento **80%** dell'eccedenza.
- **Fino al 30/06/2023** (vecchio Codice D.Lgs. 50/2016): l'art. 60 D.Lgs. 36/2023 non si applica (prezzari regionali / L. 199/2025 art. 1, c. 490 o clausola art. 106), con possibilità di impostare soglia e percentuale riconosciuta.

![](screenshots/cpv.jpeg)

Il passaggio numero tre chiede l’importo su cui stiamo calcolando la rivalutazione e i riferimenti temporali (i pulsanti calendario sulle date permettono di selezionare rapidamente **anno** e **mese** cliccando sull'intestazione o usando le doppie frecce). È inoltre disponibile l'opzione **"SAL plurimensile: normalizza primo indice a 100 e calcola media del periodo"** (Allegato II.2-bis, Tabella B, punti 3 e 6): quando attiva, il valore dell'indice al periodo base viene normalizzato a **100,00**, i mesi successivi vengono espressi come delta da 100 e il calcolo utilizza la media dell'intera finestra dal periodo base al periodo di confronto. Mentre il passaggio numero quattro è quello del controllo finale in vista del calcolo.

Qui potremo trovarci davanti a due situazioni. Se abbiamo fatto l’approvvigionamento dei dati ISTAT, come spiegato all’inizio della guida, avremo tutto verde, in caso contrario verranno emessi degli allarmi, **NON BLOCCANTI**, che ci avvisano di una o più possibili criticità. Elencandole opportunamente nel merito del problema riscontrato.

Di seguito i due esempi per immagini:

**Esempio con allarmi**
![](screenshots/controllo_error.jpeg)

**Esempio senza allarmi**
![](screenshots/controllo_ok.jpeg)

Alla fine, nell’ultimo passaggio conclusivo, viene chiusa la pratica con l’emissione del calcolo. La scheda andrà a riepilogare tutti i punti emessi, con la massima chiarezza. In particolare, sulla composizione del calcolo con tutti i passaggi matematici.

![](screenshots/calcolo.jpeg)

Sul fondo della schermata sarà possibile stampare o creare un PDF. La scheda una volta chiusa **non è modificabile**, ma rimane consultabile nella sua forma del riepilogo conclusivo, sempre con la possibilità di poter stampare.

Nella dashboard sarà inoltre possibile eliminare la pratica se lo riteniamo necessario.

## Revisione prezzi ricorrente

Per i contratti di durata è possibile attivare la **revisione prezzi ricorrente** (mensile, trimestrale, semestrale o annuale). I periodi sono ancorati al mese di aggiudicazione: per i piani **plurimensili** (trimestrale, semestrale, annuale) — o quando nel wizard è attiva l'opzione *SAL plurimensile (base 100 + media)* — il sistema normalizza automaticamente il primo indice a **100,00**, verifica la presenza dei dati definitivi su tutta la finestra $[t_0, t_{SAL}]$ e calcola ogni ciclo sulla media del periodo, mostrando nello Step 1 lo sviluppo della somma, la tabella mensile e il grafico dell'andamento rispetto alla media e alla soglia di attivazione (`3%` / `5%`).

### Attivazione

Al passo 3 del wizard ("Importi e periodi") è presente il blocco **"Revisione ricorrente"**. Spuntando la casella e scegliendo la frequenza, il piano viene materializzato al salvataggio del calcolo. L'attivazione richiede che **ogni serie ISTAT coinvolta abbia una query SDMX salvata** (vedi sezione "Indici ISTAT"): in caso contrario il piano resta in bozza e viene segnalato in dashboard.

### Cicli

Ogni ciclo ha uno stato: **Pianificato → In attesa dati → Pronto → Calcolato → Approvato** (più **Annullato**). Il sistema crea la bozza alla scadenza; l'approvazione resta umana. Un ciclo approvato è immutabile (la riapertura richiede motivazione e viene tracciata nell'audit log).

Il passo 5 del wizard e la pagina report mostrano il **pannello dei cicli di revisione**, con il riepilogo della revisione maturata, i filtri per **Tutti**, **Passati / Calcolati** e **Futuri / Pianificati**, e la tabella completa con periodo base, periodo di confronto, orizzonte, stato, variazione % e importo revisione. Cliccando su una riga si apre il report dettagliato di quel ciclo, comprensivo dell'intervallo (`dal MM/AAAA al MM/AAAA`) e della tabella **Dettaglio Calcolo Passo-Passo**.

Per i piani **mensili** con almeno **2 cicli calcolati**, sopra la tabella compare il selettore **`Tabella | Andamento`**: la vista **Andamento** mostra un grafico interattivo dell'evoluzione delle variazioni percentuali nel tempo con il **tetto di superamento** (soglia normativa ±3% lavori / ±5% servizi-forniture-misti), la fascia di attenzione (≥ 80% della soglia) per individuare il rischio di sforamento, il margine residuo e la possibilità di cliccare sui punti per aprire il relativo ciclo nel report.

È possibile calcolare un singolo ciclo inserendo l'importo del periodo, approvarlo con il proprio nome (tramite modale), riaprirlo (con motivazione) o annullarlo. Se un ciclo è in stato **In attesa dati** e tutte le serie hanno una query SDMX registrata, è disponibile il pulsante **“Aggiorna”** che scarica i dati aggiornati da ISTAT e avvia automaticamente il ricalcolo del ciclo. Il pulsante **“Calcola tutti i cicli disponibili”** lancia invece un ricalcolo complessivo di tutti i cicli con dati ISTAT definitivi presenti, mostrando il riepilogo in una finestra modale.

### Fascicolo

Dalla dashboard, per le pratiche ricorrenti, il pulsante **"Cicli"** espande la tabella dei cicli (con variazione %) e il pulsante **"Scarica fascicolo PDF"** genera un PDF unico con tutti i cicli; i non approvati portano la filigrana "BOZZA" o "IN ATTESA DATI".

### Aggiornamento automatico degli indici

Un container **scheduler** (avviato automaticamente con Docker Compose) aggiorna ogni giorno gli indici ISTAT per i piani attivi e genera le bozze dei cicli scaduti. L'aggiornamento automatico funziona solo se ogni serie ha una query SDMX salvata; in caso contrario il ciclo resta in "In attesa dati" con segnalazione in dashboard.
