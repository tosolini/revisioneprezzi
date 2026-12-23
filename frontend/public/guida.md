Il processo per effettuare i calcoli necessita di una serie di dati pre-impostati. Molti di questi sono statici, o abbastanza statici come il Catalogo CPV, Catalogo ATECO, Tabelle TOL. Al contrario gli Indici ISTAT necessitano continuamente di aggiornamenti per far funzionare correttamente il programma.

Prima di procedere alla creazione di una pratica è bene verificare che gli Indici ISTAT in vostro possesso 
1) esistano nel database, e 
2) abbiano una “Query SDMX” attiva. 

Le query sono delle voci di richiamo all’interno di ISTAT che permettono di prelevare i dati grezzi per uno specifico indice, generalmente collegato ad un codice ATECO o ECOICOP.

La Query viene salvata la prima volta, e poi riutilizzata dalla macchina per le volte successive, ovvero quando sarà necessario reperire gli indici aggiornati.

Per procedere al controllo: andare nella voce di menu (in alto barra nera) **“Indici ISTAT”**. Nel primo blocco compariranno su una riga le 5 macro-sezioni relative alle **TOL** e alle **tabelle D2/D3** della legge 36/2023 (`PPI`, `PPS`, `IR`, `PC/NIC`, `TOL`). Poco sotto un motore di ricerca, possiamo cercare per codice o per nome descrittivo

![](screenshots/sdmx-1.png)

Se il risultato mostra una Icona **“sdmx”** significa che è già presente una query ed è solo sufficiente aggiornare i dati con i tasti funzione posti alla destra.

Il pulsante con la matita permette di modificare la base temporale.  Ovvero per default vengono aggiornati i dati fino al mese precedente, se sono disponibili. Mentre la base di partenza, cioè la data di inizio, è quella impostata al tempo del salvataggio della Query stessa. Tramite questa funzione è possibile espandere questo parametro.

Dall’immagine qui sotto, possiamo vedere la Query per esteso, e poco sotto la strategia, ovvero la data fine del periodo dei dati (tipicamente il mese precedente) e la strategia opposta, ovvero per l’inizio di cattura dei dati. Una volta salvato, è necessario poi premere il tasto aggiorna visto in precedenza per rendere effettive le modifiche.

![](screenshots/sdmx-2.png)

## Cosa succede se non è presente la Query?

Dobbiamo reperirla andando a filtrare opportunamente la base dati di Istat. In alto, come anticipato, ci sono cinque sezioni, che corrispondono alle **TOL** e agli indici delle **tabelle D2 e D3**. Dentro ognuna di esse è presente il pulsante **“Apri EsploraDati”**, il quale ci aprirà una nuova finestra del browser portandoci dentro il database di Istat nella macro-sezione di riferimento corretta.

Utilizziamo il tasto **“Selezioni”** (icona a forma di imbuto) in alto a sinistra, si apre una procedura a passi che può variare a seconda del tipo di riferimento. In linea di massima consiglio di compilarle tutte. Con maggiore attenzione  all’indice ATECO o codice ECOICOP che ci permetterà di ottenere l’indice preciso. Una volta applicati i filtri vedremo a video la tabella con i dati grezzi degli indici, sopra in alto a destra sono presenti tre tasti, il primo con il simbolo “< >” è la Query SDMX.  Copiamo il codice della sezione "Query del dato" generalmente quella più in basso. Si veda l'immagine seguente:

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

Rimarrà in carico all’utente la ripartizione, se i codici sono più di uno, dei pesi in percentuale sulla suddivisione economica del contratto. Per contratti **Misti** con componente **Lavori + Servizi/Forniture** (Art. 1, c. 4), gestire le due componenti tramite pratiche separate (Lavori 3%/90% su TOL/SAL e Servizi/Forniture 5%/80% su CPV/Tabella D). Per CPV presenti in Tabella D è inoltre disponibile l'opzione **"Deroga motivata (Art. 11, c. 5)"** per scegliere un indice alternativo previsto nei documenti di gara.

Per i contratti di **Lavori**, il passaggio numero due propone la selezione delle **TOL** (Tipologie Omogenee Lavorazioni della Tabella A: 9 TOL specializzate e 11 TOL generali, obbligatorie per le procedure avviate dalla pubblicazione del D.M. MIT 743/2026). Per `TOL.4`, `TOL.9`, `TOL.10`, `TOL.18` e `TOL.19`, il sistema ricorda al progettista di valutare la componente rifiuti tramite `TOL.20` (Art. 4, c. 4). Per bandi o affidamenti precedenti è disponibile l'opzione **“Procedura antecedente al D.M. MIT 743/2026 (senza TOL)”**, che consente di cercare e selezionare una serie ISTAT di riferimento oppure più serie ponderate (con somma dei pesi pari al 100%). In regime Pre-TOL, soglia e percentuale riconosciuta vengono determinate automaticamente in base alla **data di avvio della procedura** (Art. 16 — o in subordine dal mese di aggiudicazione):
- **Dal 31/12/2024 al 26/04/2026** (post Correttivo D.Lgs. 209/2024): soglia **3%**, riconoscimento **90%** dell'eccedenza.
- **Dal 01/07/2023 al 30/12/2024** (D.Lgs. 36/2023 testo originario): soglia **5%**, riconoscimento **80%** dell'eccedenza.
- **Fino al 30/06/2023** (vecchio Codice D.Lgs. 50/2016): l'art. 60 D.Lgs. 36/2023 non si applica (prezzari regionali / L. 199/2025 art. 1, c. 490 o clausola art. 106), con possibilità di impostare soglia e percentuale riconosciuta.

![](screenshots/cpv.jpeg)

Il passaggio numero tre varia in base alla natura dell'appalto:
- **Per i Lavori (TOL e Pre-TOL — Allegato II.2-bis, Tabella B o alternativa Tabella C):** al Passo 2 (per gare con indici TOL) è possibile scegliere tra **Metodologia ordinaria — Tabella B** (Art. 5, c. 4: indice sintetico unico di progetto, con facoltà di escludere le TOL `< 4%`) e **Metodologia alternativa — Tabella C** (Art. 5, c. 5: motivata nella determina a contrarre e non modificabile in esecuzione; richiede l'inclusione di **tutte** le TOL anche ≤ 4% nell'indice di progetto `IS` per verificare la soglia ± 3%, e il calcolo di uno specifico indice `IS_SAL` sulle sole TOL rendicontate in ciascun SAL al netto degli oneri di sicurezza). Al Passo 3 si inserisce l'**Importo contrattuale lavori** e il **Mese di aggiudicazione (Base 100)** che fissa a **100,00** tutti gli indici coinvolti (salvo termine massimo ex Allegato I.3 in caso di proroga/sospensione). Ciascun importo `SAL_cp,x` è inserito comprensivo degli oneri di sicurezza e al lordo di recuperi e trattenute (Tabella B, p. 2 lett. b / Tabella C, p. 1 lett. f). Facoltativamente è possibile precompilare subito la **1ª SAL**. Nel passaggio 5 / **Report**, è possibile inserire, modificare, calcolare, approvare e stampare qualsiasi numero di **SAL** (mensili su singolo mese o plurimensili sulla media aritmetica a Base 100 dei soli mesi della specifica SAL, con arrotondamento del coefficiente alla 4ª cifra decimale *half-up*).
- **Varianti in corso d'opera (Lavori TOL — Art. 7 Allegato II.2-bis):** dal pannello SAL è possibile registrare varianti **quantitative** (lett. a: ferme le TOL di progetto, rideterminazione dei soli pesi) o **qualitative** (lett. b: integrazione di nuove TOL e rideterminazione dei pesi), con data di approvazione, estremi atto ed eventuale nuovo importo contrattuale. Il nuovo indice sintetico si applica ai SAL successivi all'approvazione della variante (mantenendo invariate le somme già approvate sui SAL precedenti ai sensi dell'Art. 7, c. 2).
- **Per Servizi, Forniture e Misti (Tabella D / Art. 13):** si inserisce l'importo assoggettabile (relativo alle prestazioni da eseguire dopo l'attivazione della clausola), il periodo base e il periodo di confronto, con possibilità di attivare la modalità **Art. 13 lett. e)** per multi-CPV oppure la **revisione prezzi ricorrente** (cicli periodici puntuali fino a fine contratto, Tabella D punti 6–7).

Al passaggio numero quattro viene effettuato il controllo finale sulla copertura delle serie ISTAT prima dell'apertura del Report.

Qui potremo trovarci davanti a due situazioni. Se abbiamo fatto l’approvvigionamento dei dati ISTAT, come spiegato all’inizio della guida, avremo tutto verde, in caso contrario verranno emessi degli allarmi, **NON BLOCCANTI**, che ci avvisano di una o più possibili criticità. Elencandole opportunamente nel merito del problema riscontrato.

Di seguito i due esempi per immagini:

**Esempio con allarmi**
![](screenshots/controllo_error.jpeg)

**Esempio senza allarmi**
![](screenshots/controllo_ok.jpeg)

Alla fine, nell’ultimo passaggio conclusivo, viene chiusa la pratica con l’emissione del calcolo. La scheda andrà a riepilogare tutti i punti emessi, con la massima chiarezza. In particolare, sulla composizione del calcolo con tutti i passaggi matematici.

![](screenshots/calcolo.jpeg)

Sul fondo della schermata sarà possibile stampare, scaricare il PDF oppure cliccare **«Modifica Pratica»** per tornare allo step 1 del wizard con i dati già precompilati, modificarli e ripetere il calcolo. La pratica resta **Completata** se non vengono apportate modifiche ai dati; se un campo viene modificato torna automaticamente in **Bozza** e viene risalvata come chiusa al termine del quinto passaggio.

Nella dashboard sarà inoltre possibile eliminare la pratica se lo riteniamo necessario.

## Guida passo-passo: Pratiche Lavori (TOL) e varianti operative

Questa sezione riepiloga il flusso completo per una pratica di **Lavori** ai sensi dell'Allegato II.2-bis del D.Lgs. 36/2023 e del D.M. MIT 743/2026, evidenziando tutte le **varianti operative** disponibili in fase di impostazione ed esecuzione.

### Passo 0 — Verifica indici TOL nel Catalogo ISTAT
1. Apri **Indici ISTAT** dalla barra superiore e verifica la sezione **TOL (`145_362_DCSC_INDICITOL_1`)** (20 serie `FABABB101`–`FABABB120`).
2. Se mancano query SDMX, usa **Popola query mancanti** e poi **Verifica e scarica in coda** (oppure **Aggiorna** sulle singole serie) così da avere tutte le osservazioni definitive fino all'ultimo mese pubblicato.

### Passo 1 — Creazione pratica e Inquadramento
1. Dalla **Dashboard** clicca **+ Nuova Pratica** (oppure **Duplica** su una pratica simile), inserisci almeno il titolo e opzionalmente CIG/CUP/Stazione Appaltante/Lotto/Operatore o carica un PDF/DOCX per il pre-riempimento locale.
2. Nel **Passo 1** seleziona **Lavori** (`3%` soglia di attivazione / `90%` riconoscimento dell'eccedenza) e compila le date contrattuali (stipula, avvio esecuzione, termine, durata).
   - *Nota contratti Misti (Art. 1, c. 4):* se l'appalto comprende sia Lavori sia Servizi/Forniture, crea **due pratiche distinte** (una Lavori 3%/90% su TOL/SAL e una Servizi/Forniture 5%/80% su CPV/Tabella D).

### Passo 2 — Regime normativo, scelta TOL e Metodologia (Tabella B vs Tabella C)
Al **Passo 2** scegli la variante operativa applicabile alla gara:

1. **Regime ordinario TOL (gare dalla pubblicazione del D.M. MIT 743/2026)**
   - Seleziona una o più **TOL** della Tabella A (9 specializzate + 11 generali) e imposta i relativi pesi percentuali (somma **100%**).
   - **Allerta rifiuti `TOL.20` (Art. 4, c. 4):** se selezioni `TOL.4`, `TOL.9`, `TOL.10`, `TOL.18` o `TOL.19`, il sistema mostra un promemoria con il tasto rapido **+ Aggiungi TOL.20** per valutare gli oneri rifiuti.
   - **Scelta della metodologia (Art. 5, Allegato II.2-bis):**
     - **Metodologia ordinaria — Tabella B (Art. 5, c. 4):** calcola un unico indice sintetico di progetto `IS`. È facoltà del progettista **escludere le TOL con peso `< 4%`** (Art. 4, c. 3, lett. b), riproporzionando i pesi restanti.
     - **Metodologia alternativa — Tabella C (Art. 5, c. 5):** prevede 4 campi documentali **consigliati ma non bloccanti** (estremi determina a contrarre, riferimento alla clausola contrattuale es. Art. CSA, spunta di previsione nei documenti iniziali di gara e motivazione). Non incidono sui numeri del calcolo (consentendo di procedere al Passo 3 anche per simulazioni), ma vengono salvati e stampati nel Report Web/PDF per la conformità formale. La scelta della metodologia **non è modificabile dopo l'approvazione dei SAL**. In Tabella C **non è ammessa l'espunzione delle TOL ≤ 4%**: tutte le TOL di progetto partecipano all'indice `IS` per la verifica della soglia ± 3%, mentre la revisione di ciascun SAL usa un secondo indice `IS_SAL` calcolato sulle sole TOL effettivamente rendicontate nel SAL.

2. **Variante Pre-TOL (“Procedura antecedente al D.M. MIT 743/2026 (senza TOL)”)**
   - Attiva la spunta dedicata per bandi o affidamenti anteriori al D.M. MIT 743/2026.
   - Scegli una serie ISTAT di riferimento oppure più serie ponderate (somma **100%**), come i costi di costruzione (`ISTAT_CC_*`).
   - La **data di avvio della procedura** (o in subordine il mese di aggiudicazione) imposta automaticamente soglia e riconoscimento (`3% / 90%` dal 31/12/2024; `5% / 80%` dal 01/07/2023 al 30/12/2024; avviso D.Lgs. 50/2016 con parametri personalizzabili fino al 30/06/2023).

### Passo 3 e Passo 4 — Base 100, Importi e Controllo copertura
1. Al **Passo 3** inserisci l'**Importo contrattuale lavori (€)** e il **Mese di aggiudicazione (Base 100)**, che normalizza a **100,00** tutti gli indici coinvolti (salvo eventuale termine massimo ex Allegato I.3). Facoltativamente puoi precompilare la **1ª SAL** (`SAL_cp,x` comprensivo degli oneri di sicurezza e al lordo di recuperi/trattenute).
2. Al **Passo 4** verifica lo stato della copertura ISTAT: eventuali avvisi su mesi mancanti o provvisori non bloccano la creazione della pratica, ma segnalano cosa aggiornare prima del calcolo definitivo.

### Passo 5 / Report — Gestione multi-SAL (Mensile vs Plurimensile)
Nel **Pannello SAL Lavori** (accessibile da Passo 5, Report o Dashboard → **SAL**) gestisci l'avanzamento dell'intero appalto:
1. **Aggiungi SAL (`+ Aggiungi SAL`):** indica etichetta, **Mese inizio** e **Mese fine** di maturazione e importo `SAL_cp,x (€)`.
   - **Variante SAL mensile** (`Mese inizio == Mese fine`, Tabella B p. 6.a): confronta l'indice del singolo mese a Base 100 rispetto al mese di aggiudicazione.
   - **Variante SAL plurimensile** (≥ 2 mesi, Tabella B p. 6.b): calcola automaticamente la **media aritmetica a Base 100** su tutti i mesi della finestra SAL (richiede dati definitivi per *tutti* i mesi della finestra), con arrotondamento del coefficiente alla 4ª cifra decimale (*half-up*).
   - **Solo Tabella C — Ripartizione TOL nel SAL:** per ogni SAL compila il riquadro **Ripartizione TOL rendicontate nel SAL (netto costi sicurezza)** scegliendo tra **Voci CME** (se è stato importato il computo al Passo 2), **Importi TOL (€)** o **Stima manuale (%)** (contrassegnata come stima non analitica nei report). In assenza di CME è disponibile il pulsante **“Copia pesi progetto (stima manuale)”**, protetto da conferma esplicita. Il motore calcola sia `IS` di progetto (che determina l'attivazione oltre ± 3%: se `IS` è entro soglia, la revisione resta non attiva anche se `IS_SAL` supera ± 3%) sia `IS_SAL` per quantificare l'importo revisionale. Nel **grafico Multi-SAL**, la curva continua rappresenta esclusivamente l'indice mensile `IS` di progetto (eventuali SAL legacy privi dei punti `IS` vengono segnalati con un avviso anziché mescolare punti `IS_SAL`).
2. **Stati e azioni sul SAL:**
   - **In attesa dati** → clicca **Aggiorna SDMX e ricalcola** quando escono i nuovi indici ISTAT; **Ricalcola tutte** aggiorna tutti i SAL non approvati.
   - **Calcolata** → verifica la scheda e clicca **Approva** inserendo il nominativo del responsabile. Un SAL approvato è **immutabile** (la riapertura richiede motivazione registrata in audit log). È inoltre disponibile **Annulla** con causale.
   - *(Pratiche pre-refactor)* Se apri una vecchia pratica lavori con calcolo singolo, usa il pulsante di conversione in gestione **multi-SAL (Tabella B)** per continuare ad aggiungere nuovi SAL.

### Varianti in corso d'opera (Art. 7 Allegato II.2-bis)
Dal pannello **Varianti in corso d’opera (Art. 7)** (nella sezione SAL per pratiche TOL) clicca **+ Registra Variante**:
1. **Variante quantitativa (Art. 7, c. 1, lett. a):**
   - Mantiene ferme le TOL della configurazione precedente (in Tabella C le TOL esistenti restano bloccate) e consente di **rideterminare i pesi** (somma 100%) e l'eventuale **nuovo importo contrattuale**.
2. **Variante qualitativa (Art. 7, c. 1, lett. b):**
   - Richiede l'aggiunta di **almeno una nuova TOL** rispetto alla configurazione precedente, oltre alla rideterminazione dei pesi (somma 100%) e dell'eventuale nuovo importo contrattuale.
3. **Applicazione ai SAL:**
   - Compila **Data approvazione** ed estremi dell'atto. La variante si applica automaticamente ai SAL successivi alla data di approvazione; se necessario, in creazione/modifica SAL puoi forzare manualmente la configurazione applicata (**Forza variante / Originaria**).
   - I SAL già **Approvati** restano invariati (Art. 7, c. 2); quelli non ancora approvati vengono ricalcolati automaticamente con il nuovo indice sintetico.

## Revisione prezzi ricorrente (Servizi, Forniture e Misti)

Per i contratti di durata di **Servizi, Forniture e Misti** è possibile attivare la **revisione prezzi ricorrente** (mensile, trimestrale, semestrale o annuale), ancorata al mese del provvedimento di aggiudicazione (`I_0`) e calcolata a ogni scadenza di rilevazione con confronto puntuale (`I_t` vs `I_0`) ai sensi dell'Art. 12, comma 1 e della Tabella D (punti 6–7) dell'Allegato II.2-bis (soglia di attivazione `5%` e riconoscimento `80%`, o i parametri configurati per il contratto). Per i **Lavori** (TOL e Pre-TOL), invece, i singoli avanzamenti **SAL** vengono aggiunti e calcolati dinamicamente dalla scheda **Report** o dalla Dashboard (pulsante **“SAL”**): per i SAL **plurimensili** dei lavori (Tabella B, punti 3 e 6 / Tabella C), il sistema normalizza il primo indice a **100,00**, verifica la presenza dei dati definitivi su tutta la finestra `[t_0, t_SAL]` e calcola la media del periodo rispetto alla soglia (`3%`).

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
