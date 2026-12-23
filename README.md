# Revisione Prezzi — Price Revision Calculator for Italian Public Contracts

This project is an MVP web application for calculating **price revision (revisione prezzi)** under **D.Lgs. 36/2023 (Codice dei contratti pubblici)**, Article 60 and Annex II.2-bis. It is designed for Italian contracting authorities, RUP, civil servants, and consultants. The interface and documentation are entirely in Italian.

---

## Panoramica

Il sistema guida l'utente nella compilazione di un dossier di revisione prezzi per appalti pubblici di **servizi, forniture, lavori e misti**, seguendo le regole dell'Allegato II.2-bis del D.Lgs. 36/2023. Versione corrente: **1.5.2** — wizard a 5 passi + gestione multi-SAL lavori (Tabella B / C e Varianti Art. 7) + revisione prezzi ricorrente.

### Funzionalità principali

- **Wizard** — un solo ingresso (`Continua Procedura`, `/cases/:id/wizard-v2`): riepilogo pratica in sola lettura, tipo contratto (lavori/servizi/forniture/**misto**) con flag operativi non bloccanti, date stipula/avvio/termine + durata con derivazione automatica e calendario, importi e periodi, pesi indici, calcolo
- **Mapping CPV → Tabella D** — associazione CPV → indici ISTAT (serie singola o media ponderata, Art. 11 e Allegato II.2-bis), con fallback sui candidati di famiglia (Art. 11.4) e forzatura indice singolo motivata (Art. 11.5)
- **Motore di calcolo Lavori (TOL / Pre-TOL) e Servizi/Forniture (Tabella D / Art. 13)** — supporto completo a **Tabella B** (indice sintetico unico, facoltà espunzione TOL `< 4%`) e **Tabella C** (campi documentali consigliati ex Art. 5 c. 5 — determina, clausola contrattuale, conferma gara, motivazione — CME e ripartizione sicurezza PSC, inclusione obbligatoria TOL $\le 4\%$, doppio indice $IS$ di progetto + $IS_{SAL}$ su ripartizione TOL rendicontate), gestione multi-**SAL** (mensili e plurimensili a media Base 100 con arrotondamento *half-up* alla 4ª cifra decimale), **Varianti in corso d'opera Art. 7** (quantitative lett. a e qualitative lett. b con tutela dei SAL già approvati) e regime **Pre-TOL** con soglie automatiche (`3%/90%`, `5%/80%`, D.Lgs. 50/2016)
- **Trasparenza sui dati ISTAT** — i periodi richiesti senza dato vengono segnalati con i mesi non registrati e il periodo effettivamente usato (fallback)
- **Vincolo sull'ordine dei periodi** — il periodo base deve precedere il confronto; l'inversione è bloccata con messaggio esplicativo (override riservato, non esposto in UI)
- **Report V2 strutturato** — dossier completo (e report Markdown classico) con tabella di calcolo leggibile passo-passo (formula, quota eccedente, coefficiente, dettaglio per componente Art. 13), date/flag di contratto e lotto; pronto per stampa/PDF
- **Revisione prezzi ricorrente** — piani mensili/trimestrali/semestrali/annuali ancorati al mese di aggiudicazione, cicli con stato (pianificato → in attesa dati → pronto → calcolato → approvato), bozza automatica alla scadenza con approvazione umana, fascicolo PDF con filigrana sui non approvati, aggiornamento automatico degli indici ISTAT tramite scheduler sidecar (richiede query SDMX salvata per ogni serie), ricalcolo complessivo dei cicli con dati disponibili
- **Audit logging** — ogni operazione significativa è tracciata (import, svuotamenti, eliminazione query SDMX)
- **Catalogo ISTAT** — gestione indici: import CSV, import da query SDMX asincrono con salvataggio automatico delle query, **strategie riscrittura `startPeriod`/`endPeriod`** (riscarica con `fixed`/`earliest`/`expand_1y`/`expand_5y` per inizio più vecchio e `fixed`/`last_month_end`/`today` per fine), riscarica e gestione provenienza per serie, ricerca per gruppo, svuotamento con doppia conferma; **guardie di integrità** con payload strutturato (`unfiltered_dimensions` + `example_url`) e box esplicativo che indica quali valori si mescolerebbero nella serie esistente; **tooltip ATECO** per `wages_ateco` — la tabella mostra su `ISTAT_WAGES_ATECO_*` (es. `951`) la descrizione ATECO (`[951] Riparazione di computer e di apparecchiature per le comunicazioni`) come `title` nativo su Codice/Nome e come etichetta inline, risolta via `ateco_catalog` con fallback `Tabella D` (`/api/v1/indices/by-group/{group}` e `/api/v1/indices/search` espongono `ateco_label`)
- **UX modali** — tutte le modali SDMX/CSV/svuotamento con `maxHeight:90vh`, scroll interno e header/footer sticky: mai bloccate fuori viewport anche con errori lunghi
- **Cataloghi CPV, ATECO, TOL** — consultazione e ricerca
- **Parser documentale** — alla creazione pratica si può caricare un PDF/DOCX: anteprima dei dati trovati (CIG/CUP/oggetto/CPV/importo/durata/date in italiano normalizzate in ISO, durata calcolata da avvio→termine) e ingresso diretto nel wizard unificato
- **Backup del database** — esportazione e ripristino dal backend (`/api/v1/backup`)
- **Ente predefinito condiviso** — l'ente impostato in Impostazioni vale per tutti gli utenti e tutti i browser e precompila la Stazione Appaltante nel modale "Nuova pratica"

#### Quale percorso?

Le pratiche seguono il **wizard a 5 passi**: 1. Inquadramento (tipo + riepilogo pratica) → 2. CPV/ATECO o TOL → 3. Importi, date e periodi → 4. Pesi indici → 5. Calcolo e report.

### Schermate

![Dashboard pratiche](docs/screenshots/dashboard.png)
*Dashboard — elenco pratiche con ingresso al wizard unificato.*

![Wizard unificato, inquadramento](frontend/public/screenshots/tipo_contratto.jpeg)
*Wizard unificato — riepilogo pratica e tipo di contratto (soglie e coefficienti legali).*

![Catalogo indici ISTAT](docs/screenshots/catalogo-istat.png)
*Catalogo ISTAT — serie storiche con import SDMX/CSV e query salvate.*

![Impostazioni, ente condiviso](docs/screenshots/impostazioni.png)
*Impostazioni — ente predefinito condiviso tra tutti gli utenti e browser.*

### Stack tecnologico

| Layer | Tecnologia |
|-------|-----------|
| Backend | Python 3.15 + FastAPI + SQLAlchemy 2.0 |
| Frontend | React 19 + TypeScript + Vite |
| Database | PostgreSQL 16 (containerizzata) |
| Parser | Python 3.12 + python-docx + pdfplumber |
| Container | Docker Compose (5 servizi: backend, frontend, parser, db, scheduler) |
| Linting | ruff (regole E/F) |

---

## Immagini Docker (GitHub Container Registry)

Le immagini Docker sono pubblicate automaticamente su GitHub Container Registry per ogni push su `main` e per ogni tag `v*`:

| Servizio | Immagine |
|----------|----------|
| backend | `ghcr.io/tosolini/revisioneprezzi/backend` |
| frontend | `ghcr.io/tosolini/revisioneprezzi/frontend` |
| parser | `ghcr.io/tosolini/revisioneprezzi/parser` |

### Con immagini pre-built (consigliato)

```bash
git clone https://github.com/tosolini/revisioneprezzi.git && cd revprezzi
cp .env.example .env
docker compose up -d
make migrate
make seed
open http://localhost:3000
```

### Build locale per sviluppo

```bash
git clone https://github.com/tosolini/revisioneprezzi.git && cd revprezzi
cp .env.example .env
docker compose -f docker-compose-build.yml build
docker compose -f docker-compose-build.yml up -d
make migrate
make seed
open http://localhost:3000
```

**Nota:** L'applicazione è progettata per reti locali private. I container Docker espongono le porte solo su `127.0.0.1`. Non esporre su reti pubbliche o Internet.

### Comandi disponibili

| Comando | Descrizione |
|---------|------------|
| `make up` | Avvia i servizi in background |
| `make down` | Ferma i servizi |
| `make build` | Build locale con `docker-compose-build.yml` |
| `make rebuild` | reBuild locale con `docker-compose-build.yml` e restart |
| `make migrate` | Applica le migrazioni Alembic |
| `make migrate-new name="..."` | Genera una nuova migrazione Alembic (autogenerate) |
| `make seed` | Popola i cataloghi (`scripts/seed_catalogs.py`) |
| `make sync-indices csv=...` | Sincronizza gli indici da un CSV ISTAT via CLI |
| `make shell` | Shell dentro il container backend |
| `make db-shell` | `psql` sul database |
| `make test` | Esegue i test pytest |
| `make test-coverage` | Test con copertura (`--cov=app`) |
| `make lint` | Esegue ruff (regole E/F) |
| `make logs` | Log del backend |
| `make restart` | Riavvia il backend |
| `make trivy-scan` / `make trivy-scan-all` | Scan di sicurezza delle immagini |
| `make setup` | `up` + `seed` in un comando |

---

## Struttura del progetto

```
revprezzi/
├── backend/          # API FastAPI (Python)
│   ├── alembic/      # Migrazioni Alembic (versions/)
│   ├── app/
│   │   ├── api/v1/   # Endpoint REST
│   │   ├── core/     # Configurazione, database, health
│   │   ├── models/   # ORM SQLAlchemy (24 tabelle)
│   │   ├── schemas/  # Pydantic request/response
│   │   ├── services/ # Business logic
│   │   ├── rules/    # Regole YAML (classificazione, indici, parametri)
│   │   ├── reporting/# Template report
│   │   ├── data/     # Dati di runtime (cache SDMX, stato import)
│   │   └── wizard/   # Configurazione wizard
│   ├── seeds/        # Config dataflow ISTAT
│   ├── scripts/      # Utility (seed_catalogs, import_tabella_d, sync_indices, import_cpv)
│   └── tests/        # Test pytest
├── frontend/         # SPA React + TypeScript
│   └── src/
│       ├── pages/    # 11 pagine (wizard, cataloghi, report, etc.)
│       └── components/ # Componenti riutilizzabili
├── parser/           # Servizio parsing documenti (V2)
│   └── app/
│       ├── extractors/  # DOCX e PDF
│       └── patterns.py  # Regex per contratti pubblici
├── docs/             # Documentazione e piani di sviluppo
├── source/           # Documenti normativi originali
├── docker-compose.yml
├── Makefile
└── .env.example
```

### Servizi Docker

| Servizio | Porta | Ruolo |
|----------|-------|-------|
| `backend` | `:8000` | API FastAPI + documentazione Swagger |
| `frontend` | `:3000` | SPA React servita da nginx |
| `parser` | `:8002` | Parsing documentale (V2) |
| `db` | `:5433` | PostgreSQL 16 |

Tutti i servizi sono vincolati a `127.0.0.1`.

---

## API

Una volta avviato, esplora la documentazione interattiva:

- **Swagger UI:** http://localhost:8000/docs
- **OpenAPI JSON:** http://localhost:8000/openapi.json

Endpoint principali:

| Metodo | Path | Descrizione |
|--------|------|-------------|
| GET | `/health` | Health check |
| POST | `/api/v1/cases` | Crea nuova pratica |
| POST | `/api/v1/cases/{id}/extract` | Estrae dati da PDF/DOCX (CIG/CUP/oggetto/CPV/importo/durata/date ISO) |
| GET/PUT | `/api/v1/cases/{id}/practice-meta` | Lotto e operatore economico della pratica |
| PUT | `/api/v1/cases/{id}/wizard-v2` | Salva stato wizard |
| POST | `/api/v1/classify` | Classifica CPV → Tabella D |
| POST | `/api/v1/calculation/v2/calculate` | Calcola revisione (serie singola o composita) |
| POST | `/api/v1/calculation/v2/calculate/multi-component` | Calcolo multi-componente (Art. 13) |
| POST | `/api/v1/calculation/v2/coverage` | Copertura periodi per serie (periodo usato, mesi mancanti) |
| POST | `/api/v1/report/v2/cases/{id}/calculation` | Salva il risultato di calcolo per il report |
| GET | `/api/v1/report/v2/cases/{id}` | Report strutturato (V2) |
| GET | `/api/v1/indices` | Elenco serie ISTAT |
| GET | `/api/v1/indices/search` | Ricerca serie (nome/codice/gruppo) — per `wages_ateco` include `ateco_label` con descrizione ATECO |
| GET | `/api/v1/indices/by-group/{group}` | Serie di un gruppo — per `wages_ateco` ogni serie include `ateco_label` (tooltip `[951] …`) |
| POST | `/api/v1/indices/import-csv` | Importa osservazioni da CSV ISTAT |
| POST | `/api/v1/indices/import-sdmx` | Avvia import da query SDMX (asincrono, ritorna `job_id`; body: `url` + `end_period_strategy`[`fixed`/`last_month_end`/`today`] + `start_period_strategy`[`fixed`/`earliest`/`expand_1y`/`expand_5y`]) |
| GET | `/api/v1/indices/import-jobs/{id}` | Stato dell'import SDMX (esito al termine; `error` con `unfiltered_dimensions` + `example_url` se dimensioni non filtrate) |
| GET/PUT/DELETE | `/api/v1/indices/saved-queries/{id}` | Legge/aggiorna/elimina una query SDMX salvata (GET ritorna `end_period_strategy` + `start_period_strategy`; PUT valida entrambi) |
| POST | `/api/v1/indices/saved-queries/{id}/run` | Riesegue (riscarica) una query SDMX salvata applicando **entrambe** le strategie (`startPeriod` più vecchio + `endPeriod` aggiornato) e ritorna `resolved_meta` con `startPeriod`/`endPeriod` riscritti |
| DELETE | `/api/v1/indices/{series_id}/observations` | Svuota un indice (osservazioni, serie conservata) |
| GET | `/api/v1/tol/list` | Elenco TOL |
| GET/PUT | `/api/v1/settings` | Preferenze utente |
| GET/POST | `/api/v1/backup/export` · `/api/v1/backup/import` | Backup e ripristino del database |

---

## Import da query SDMX (databrowser ISTAT)

Dalla pagina **Indici ISTAT** → **“Importa Query SDMX”** si incolla l'URL *Data* della sezione
**Query SDMX** di `esploradati.istat.it/databrowser` e l'app importa le osservazioni nel catalogo.

- **Asincrono**: Istat può impiegare anche 5-10 minuti sulle query con dimensioni non filtrate;
  l'import gira in background (tetto 10 minuti) e la pagina mostra lo stato fino all'esito. Le modali restano usabili anche con errori lunghi (`maxHeight:90vh` + scroll interno, header/footer sticky).
- **Rate limit Istat**: 5 query/minuto per IP con blocco 1-2 giorni oltre soglia. L'app lo rispetta
  con un limiter condiviso tra interfaccia e script CLI (`sync_indices.py`).
- **Riscrittura automatica periodi**: `endPeriod` con strategie `fixed`/`last_month_end`/`today` (già esistente, invariata) e **nuovo** `startPeriod` con `fixed`/`earliest` (2000)/`expand_1y`/`expand_5y` per rendere l'inizio più vecchio senza toccare l'URL a mano; entrambe applicate su **Riscarica** e preservate alla creazione.
- **Correzione automatica frequenza**: se la frequenza richiesta non ha dati (es. annuale), l'app
  verifica le alternative e importa da sola quella disponibile (es. `A→M`), segnalandolo.
- **Guardie di integrità**: query che mescolerebbero più popolazioni nella stessa serie
  (dimensioni non filtrate es. `DATA_TYPE`, `SEX`, `PROF_STATUS_EMP` per ATECO 95.1, o frequenze miste) vengono rifiutate con **payload strutturato** (`message` + `unfiltered_dimensions` + `suggestion` + `example_url` + `truncated_values`) e **box rosso esplicativo** (“Query troppo ampia: filtri mancanti — ISTAT ha restituito dati con più valori per … che verrebbero mescolati nella serie esistente”) + URL filtrato d'esempio copiabile; se ISTAT risponde `NULL` per quel singolo filtro il box suggerisce di provare un altro valore.
**Svuotamento indice**: espandendo un indice compare **“Svuota indice”** — un modal a doppia
conferma elimina tutte le osservazioni della serie (la serie resta vuota e re-importabile) e
l'operazione viene registrata nell'audit log.

### Query SDMX salvate e provenienza dati

Ogni import SDMX riuscito **salva automaticamente la query** (URL normalizzata, dataflow, chiave, `end_period_strategy` + **nuovo** `start_period_strategy`) e la collega alle serie toccate: la provenienza del dato resta visibile nel catalogo. Sulla riga di una serie con query salvata compaiono:

- **Chip `SDMX`** accanto al nome, con il dataflow in tooltip;
- **`⟳` Riscarica dati** — riesegue la query salvata (job in background, banner di stato con contatori al termine) applicando **entrambe** le strategie: `endPeriod` (già `last_month_end`/`today`/`fixed`) e **nuovo** `startPeriod` (`earliest`→2000, `expand_1y`/`expand_5y` per inizio più vecchio, `fixed` per non toccare); se una frequenza richiesta non ha dati l'app la corregge da sola e la variante corretta viene salvata come query dedicata;
- **`✎` Aggiorna o elimina query** — modifica l'URL (ri-validato) e **le due strategie** (`end_period_strategy` + `start_period_strategy` con preview `startPeriod=2000-01-01`/`2019-01-01` e `endPeriod=2026-07-31`) oppure elimina la provenienza con doppia conferma; **la cancellazione non tocca serie né osservazioni** (l'evento è tracciato nell'audit log). La modale è scrollabile con header/footer sticky.

L'"Aggiorna" salva solo URL e strategie: per ri-scaricare i dati si usa il pulsante **Riscarica**. Una serie può mostrare la più recente tra più query che l'hanno popolata nel tempo (es. varianti di frequenza). Le nuove query ereditano `end_period_strategy=last_month_end` e `start_period_strategy=fixed` di default.
---

## Trasparenza del calcolo: copertura periodi e ordine base/confronto

- **Mesi non registrati da ISTAT**: quando un periodo richiesto non ha osservazioni definitive, il
  calcolo usa la più vicina disponibile (fallback). Nello step Calcolo (e nel report) viene
  segnalato chiaramente — es. *“Periodo di confronto (agosto 2026): il calcolo non ha registrato
  luglio 2026, agosto 2026; è partito dall'osservazione di giugno 2026”*. L'endpoint
  `/calculation/v2/coverage` espone la stessa informazione per ogni serie componente.
- **Ordine dei periodi**: il **periodo base** (data aggiudicazione) deve essere antecedente o uguale
  al **periodo di confronto** (data rilevazione); l'inversione restituirebbe una variazione col
  segno errato. Il wizard blocca il passaggio con un messaggio esplicativo e le API rispondono
  `422`. Esiste un override esplicito di richiesta (`force_inverted_periods`) per allineamenti
  puntuali, ma non è esposto in alcuna interfaccia.

## Novità nella 1.5.2

- **Tabella C — Riferimento clausola contrattuale (`clause_reference`), campi documentali non bloccanti e hardening:**
  - Aggiunto campo `clause_reference` (`contract_context`, migrazione Alembic `k6f7a8b9c0d1`, `wizard_v2`, `works_sal_service`, `report_v2`, `CaseWizardV2.tsx`, `ReportV2View.tsx`, `reportPdf.ts`).
  - Resi **consigliati e non bloccanti** ai fini del calcolo e dell'avanzamento al Passo 3 i 4 campi documentali ex Art. 5, c. 5 (`determina_reference`, `clause_reference`, `tender_docs_tabella_c_explicit`, `tabella_c_motivation`), con nota informativa dedicata nell'interfaccia. Resta bloccante il peso TOL `0%` in Tabella C.
  - **Hardening validazione:** aggiunti vincoli `max_length` Pydantic (`255` per `clause_reference` / `determina_reference`, `1000` per `tabella_c_motivation`) e `maxLength` sugli `<input>` frontend per restituire `HTTP 422` invece di `DataError` (`HTTP 500`).
- **Stima manuale SAL e Grafico Multi-SAL:**
  - In `SalTolBreakdownInput.tsx`, il pulsante *"Copia pesi progetto (stima manuale)"* è nascosto in presenza di CME e protetto da conferma esplicita (`window.confirm`) in assenza di CME.
  - In `WorksSalChart.tsx`, rimosso il fallback silenzioso da `project_synthetic_monthly_points` (`IS` di progetto) a `synthetic_monthly_points` (`IS_SAL`) per i SAL Tabella C, con avviso esplicito sui SAL legacy.
- **Documentazione e igiene repository:** aggiornati `README.md` e `frontend/public/guida.md`; aggiornati `.gitignore` (copia duplicata locale) e `Makefile` (rimossi vecchi default commentati su `OMLX_API_KEY`).

## Novità nella 1.5.1

- **Revisione prezzi ricorrente Servizi, Forniture e Misti (Art. 12, c. 1 e Tabella D, punti 6–7):**
  - I cicli periodici (mensili, trimestrali, semestrali, annuali) utilizzano il confronto puntuale (`I_t` vs `I_0`) rispetto al mese di aggiudicazione (`revision_plan_service.py`, `CaseWizardV2.tsx`), riservando la media aritmetica plurimensile a Base 100 ai SAL lavori.
  - Allineate le etichette e i dettagli di calcolo in API, report Markdown/HTML e PDF (`calculation_v2.py`, `revision_calculation_v2.py`, `report_v2.py`, `report.md.j2`, `CalculationResultSection.tsx`, `ReportV2View.tsx`, `reportPdf.ts`): distinzione tra *Data avvio lavori* e *Data avvio esecuzione* e tra *SAL plurimensile* (lavori) e *Media periodo (normalizzazione base 100)*, con relativi test aggiornati (`test_report_v2_helpers.py`, `test_revision_cycles.py`).
- **Guida utente e caching documentazione:**
  - Aggiunto il rendering del codice inline (`` `...` ``) in `MarkdownDocPage.tsx` e convertite le formule LaTeX residue in `frontend/public/guida.md` in simboli Unicode/codice inline leggibili.
  - Configurato `Cache-Control: no-cache, must-revalidate` per i file `.md` in `frontend/nginx.conf` e `{ cache: 'no-cache' }` nel fetch della documentazione.

## Novità nella 1.5.0

- **Workflow completo Lavori TOL — Tabella B / Tabella C, Multi-SAL e Varianti Art. 7:**
  - **Metodologia alternativa Tabella C (Art. 5, c. 5):** scelta al Passo 2 (non modificabile dopo l'approvazione dei SAL), campi documentali **consigliati e non bloccanti** (estremi determina, riferimento clausola contrattuale `clause_reference`, conferma previsione in gara e motivazione — stampati nel Report Web/PDF senza incidere sul calcolo, con limiti `max_length` validati lato API), importazione **CME** e ripartizione costi sicurezza **PSC**, inclusione obbligatoria di tutte le TOL anche $\le 4\%$ nell'indice di progetto $IS$ e ripartizione per SAL (`SalTolBreakdownInput.tsx`, modalità `cme_items`, `amounts` o `weights` con conferma esplicita per la stima manuale *"Copia pesi progetto"* in assenza di CME) per il calcolo di $IS_{SAL}$ al netto degli oneri di sicurezza. Il grafico Multi-SAL mantiene separata la curva continua $IS$ di progetto senza ripiegare su punti $IS_{SAL}$ legacy.
  - **Gestione multi-SAL Lavori (`/cases/{id}/works-sals`, `WorksSalPanel.tsx`):** creazione/modifica/calcolo/approvazione/riapertura/annullamento di SAL mensili e plurimensili a Base 100, grafico andamento SAL (`WorksSalChart.tsx`), aggiornamento SDMX con ricalcolo e migrazione guidata delle pratiche lavori legacy.
  - **Varianti in corso d'opera (`/cases/{id}/works-variants`, `WorksVariantsPanel.tsx`):** varianti quantitative (Art. 7, c. 1, lett. a) e qualitative (Art. 7, c. 1, lett. b) con applicazione automatica ai SAL successivi all'approvazione, override opzionale per SAL e invarianza dei SAL già approvati (Art. 7, c. 2).
  - **Hardening & Qualità:** pinning versione Trivy (`0.77.0`) nel `Makefile`, ottimizzazione query DB in `report_v2.py` (eliminazione N+1), validazione `allow_inf_nan=False` e limiti payload in `schemas/works_sal.py`, sanitizzazione HTML in `NotesEditor.tsx` e security header HTTP in `frontend/nginx.conf`.
  - **Documentazione:** aggiornate `README.md` e `frontend/public/guida.md` con la guida passo-passo alle pratiche TOL e alle relative varianti operative.

## Novità nella 1.4.1

- **Normalizzazione a Base 100 e Media Plurimensile SAL (Allegato II.2-bis, Tabella B, punti 3 e 6):**
  - Nei calcoli SAL plurimensili (`averaging_mode="plurimensile_mean"`, attivo automaticamente sui cicli ricorrenti `quarterly`/`semiannual`/`annual` e selezionabile nello Step 3 del wizard anche per piani mensili o calcoli singoli), il primo indice al periodo base ($t_0$) viene normalizzato a **100,00**, ogni periodo successivo viene espresso in base 100 rispetto a $t_0$ ($\tilde{I}_t = \frac{I_t}{I_0} \times 100$, previo raccordo `IndexBaseLink` se applicabile) e la variazione è calcolata sulla **media aritmetica** dell'intera finestra $[t_0, t_{SAL}]$.
  - Nei piani plurimensili, `cycle_strict_check` e `scheduler_service` verificano la presenza di dati ISTAT definitivi su **tutta la finestra** $[t_0, t_{SAL}]$ prima di consentire il calcolo del ciclo.
- **Esplicitazione calcolo e grafico con soglia:**
  - Lo Step 1 di *Dettaglio Calcolo Passo-Passo* mostra la formula e lo sviluppo esplicito della media su tutti i mesi della finestra, accompagnato dalla tabella di dettaglio mese per mese (UI e PDF) e da un **grafico interattivo** (`PlurimensileTrendChart.tsx`) con curva mensile in base 100, linea tratteggiata della media e tetto di riferimento della soglia di attivazione (`+3%` / `+5%`).
- **Persistenza stato Wizard V2:** aggiunti `averaging_mode`, `recurrent_enabled` e `recurrent_frequency` a `WizardV2State` così i cicli ricorrenti ereditano correttamente la modalità base 100 + media.

## Novità nella 1.4.0

- **Regimi temporali Lavori Pre-TOL (D.M. MIT 743/2026):** soglia e coefficiente di riconoscimento risolti automaticamente in base alla data di aggiudicazione (`base_period`): `3% / 90%` (dal 31/12/2024 al 26/04/2026, Correttivo D.Lgs. 209/2024), `5% / 80%` (dal 01/07/2023 al 30/12/2024, D.Lgs. 36/2023 originario), e avviso normativo con parametri personalizzabili per gare fino al 30/06/2023 (D.Lgs. 50/2016).
- **Approvvigionamento ISTAT Costi di Costruzione (base 2021):** aggiunte al catalogo e mappate su SDMX (`145_361_DF_DCSC_FABBRESID_1_7` e `145_361_DF_DCSC_FABBRESID_1_8`) le serie ufficiali `ISTAT_CC_CAPANNONE_2021`, `ISTAT_CC_FABBRESID_2021` e `ISTAT_CC_TRONCOSTRAD_2021`.
- **Cicli ricorrenti e UI Report:** migliorata la modale dei cicli di revisione e la visualizzazione dei risultati di calcolo nel report.

## Novità nella 1.3.9

- **Riferimento TOL e catalogo completo nel Catalogo ISTAT**: aggiunta la 5ª card **TOL — Tipologie omogenee di lavorazioni** (`145_362_DCSC_INDICITOL_1`) accanto a `PPI`, `PPS`, `IR` e `PC/NIC` nella barra EsploraDati su una singola riga (`IstatCatalog.tsx`, `istatExplorer.ts`), con link diretto alla tabella ISTAT e template SDMX `M.IT.INDTOL_CST_2022.N.{code}` (`startPeriod=2022-01-01`).
- **Mapping SDMX e auto-seed per tutte le 20 TOL (`FABABB101..120`)**: corretti `sdmx_backfill.py` (dimensioni `INDTOL_CST_2022.N.` e mapping `TOL.1..3` → `BUIL_ART_NOHEPROT`, `BUIL_ART_HEPROT`, `ARC_RES_HE`), `auto_seed.py` (`classification_ref="tol"` per `FABABB101..120`) e `istat_data_config.yaml`, con test dedicati in `test_sdmx_backfill.py`.
- **Aggiornamento guida utente**: aggiornata `frontend/public/guida.md` con le 5 sezioni EsploraDati (incluso TOL) e il relativo gruppo per il popolamento automatico delle query.

## Novità nella 1.3.8

- **Lavori Pre-TOL multi-indice ponderati**: per le procedure di lavori antecedenti al D.M. MIT 743/2026 (`works_pre_tol`), il wizard (`CaseWizardV2.tsx`) consente di selezionare una serie ISTAT singola oppure più serie ponderate (somma pesi 100%, ripartizione equa rapida, verifica copertura periodi per singola serie) e mostra un avviso normativo non bloccante (art. 60, c. 3, lett. a, D.Lgs. 36/2023) se vengono selezionati indici tipici di servizi/forniture (NIC, PPI/PPS, retribuzioni orarie).
- **Report V2 multi-indice Pre-TOL**: `report_v2.py` genera la tabella `Classificazione` (`PRE_TOL`) con una riga per ciascun indice ISTAT configurato, relativo peso percentuale e importo proporzionale (retrocompatibile con pratiche a indice singolo); aggiornati i test API in `test_api.py` e la guida utente (`frontend/public/guida.md`).

## Novità nella 1.3.7

- **Favicon e icona navbar**: aggiunta l'icona vettoriale SVG ([`frontend/public/favicon.svg`](frontend/public/favicon.svg)) collegata in `index.html` e mostrata davanti a *Revisione Prezzi* nella barra di navigazione principale (`Layout.tsx`).
- **Ordine menu principale**: spostata la voce **Indici ISTAT** subito dopo **Dashboard** nella navbar.
- **Contrasto tema scuro in Indici ISTAT**: corretti i colori di pulsanti (`Importa Query SDMX`, `Importa CSV`, `+ Importa Query SDMX`, `Annulla`) e link al Registro SDMX in `IstatCatalog.tsx` per garantire leggibilità in dark mode.

## Novità nella 1.3.6

- **Eliminazione pratiche con cicli/risultati collegati**: introdotto `_delete_cases` in `cases.py` per sciogliere la chiave esterna circolare `revision_cycle <-> revision_result` prima della cancellazione singola o in blocco delle bozze (`POST /api/v1/cases/delete-drafts`).
- **Pulizia cicli obsoleti e diagnostica dati mancanti**: `ensure_cycles` elimina i cicli non approvati non più coerenti con `anchor_period` o frequenza; `cycle_strict_check` e `RevisionCyclesPanel.tsx` indicano con precisione serie e periodo (base/confronto) mancanti in stato `waiting_data`.
- **Metadati copertura periodi e UX lavori pre-TOL**: `/api/v1/calculation/v2/coverage` arricchisce ogni serie con nome, frequenza, etichette ATECO/ECOICOP, conteggio e intervallo delle osservazioni definitive; `CaseWizardV2.tsx` mostra questi dettagli nella ricerca serie e nel riepilogo per lavori antecedenti al D.M. MIT 743/2026 (`works_pre_tol`).
- **Tooling di sviluppo**: aggiunto `pytest-cov==7.1.0` in `backend/requirements.txt` (ripristinato `make test-coverage`), aggiunto `make help` come target predefinito nel `Makefile` e aggiornato `.gitignore` per `.venv*/`, `.ruff_cache/`, `.coverage.*` e `coverage.xml`.

## Novità nella 1.3.5

- **Scheduler settimanale distribuito**: distribuzione dei controlli sui piani di revisione su slot giornalieri/orari settimanali, indice su `revision_plan` (`status`, `schedule`) e gestione migliorata del target datetime in `run_once`.

## Novità nella 1.3.4

- **Tabella indici ISTAT e pesi sempre visibile alla selezione del periodo ricorrente**: corretto il bug in `report_v2.py` per cui selezionando un periodo di un piano ricorrente (`?cycle=...`) scompariva la tabella delle componenti ISTAT e dei relativi pesi (sia per cicli non ancora calcolati sia per cicli calcolati con metodo `weighted_values`/`weighted_average`). Aggiornati `ReportV2View.tsx` e `reportPdf.ts` per mostrare `N/A` quando i valori di periodo non sono ancora disponibili.

## Novità nella 1.3.3

- **Grafico andamento variazioni nei cicli mensili**: nel pannello `RevisionCyclesPanel` (report e passo 5 del wizard), quando il piano è **mensile** e sono presenti almeno **2 cicli calcolati**, è disponibile la tab **`Andamento`** accanto a **`Tabella`** (`CycleVariationChart.tsx`) con la curva delle variazioni percentuali, la linea del tetto di superamento (`+Soglia%`, e `-Soglia%` adattiva per variazioni negative), fascia di attenzione (≥ 80% soglia), riepilogo picco/margine residuo, tooltip su hover e selezione diretta del ciclo al click.

## Novità nella 1.3.2

- **Media ponderata delle variazioni nei cicli (Tabella D punto 7)**: `revision_plan_service.py` ora usa `weighted_variations` per i cicli di contratti `services`, `supplies` e `mixed` (preservando `weighted_values` per `works`/TOL), onora l'override `indices_config` in `calculate_cycle` e `cycle_strict_check`, e mostra i pesi delle componenti ISTAT nel report dei singoli cicli e nello Step 1 del dettaglio passo-passo.

## Novità nella 1.3.1

- **Fix catalogo TOL e flusso Lavori (`works`)**: aggiunto il popolamento automatico idempotente in `auto_seed.py` di `tol_master` (20 TOL Tabella A.1) e `tol_index_series` (`FABABB101`–`FABABB120`), risolto il blocco allo step 2 e step 4 del wizard per i contratti di lavori e aggiunto stato vuoto esplicito in `TolSelector`.
- **Lavori antecedenti al D.M. MIT 743/2026 (senza TOL)**: aggiunta al passo 2 per `Lavori` l'opzione *"Procedura antecedente al D.M. MIT 743/2026 (senza TOL)"*, con ricerca e selezione diretta della serie ISTAT di riferimento, verifica copertura periodi, calcolo V2 e sezione dedicata nel report (`PRE_TOL`).
- **Modale "Nuova pratica" in Dashboard**: la creazione di una nuova pratica ora si apre in una finestra modale con backdrop sfocato, header/footer fissi e corpo scrollabile, evitando spostamenti della lista sottostante e clic accidentali su altre pratiche.
- **Calendario rapido Anno/Mese al Passo 3**: potenziato `CalendarPopup` su tutte e tre le date contrattuali con selezione rapida di **Mese** (griglia 3×4 `Gen`–`Dic`), **Anno** (griglia a blocchi di 12 anni), frecce `«`/`»` (±1 anno) e pulsante **Oggi**.
- **Duplica pratica**: aggiunto il pulsante **Duplica** in Dashboard e l'endpoint `POST /api/v1/cases/{id}/duplicate` per copiare i dati di apertura e Passo 1 e ripartire direttamente dal Passo 2.

## Novità nella 1.3.0

- **Pannello cicli passati e futuri nel Report**: introdotto il componente condiviso `RevisionCyclesPanel` nella schermata report e allo step 5 del wizard, con riepilogo della revisione maturata, filtri (`Tutti`, `Passati / Calcolati`, `Futuri / Pianificati`), tabella completa dei cicli con stato, variazione % e importo revisione €, e selezione rapida del report per singolo ciclo.
- **Trasparenza calcolo e intervallo nei cicli**:
  - Ripristinato il **Dettaglio Calcolo Passo-Passo** nei report dei singoli cicli (salvataggio JSON degli `steps` in `RevisionResult.formula_detail` + fallback su `snapshot_json`).
  - Reso esplicito l'intervallo di confronto **dal MM/AAAA al MM/AAAA** sotto *Periodo Confronto (Rilevazione)* sia nel report web che nell'export PDF.
- **Aggiornamento ISTAT diretto dal ciclo**: sui cicli *In attesa dati* con query SDMX registrate è disponibile il pulsante **Aggiorna**, che scarica gli indici da ISTAT e avvia automaticamente il ricalcolo del ciclo.
- **Fix "Popola query mancanti", chiave PPI e Test a campione**:
  - Corretto il dataflow PPI (`145_360_DF_DCSC_PREZZPIND_1_4`) con chiave completa a 6 dimensioni (`M.IT.IND_PRIC_2021.N.{D|E|T}.{codice}`) e auto-upgrade su HTTP 422 delle query legacy a 3 dimensioni (sia su esecuzione singola che in batch).
  - Gestito il gruppo `"altro"` (`classification_ref IS NULL`), conteggio delle sole serie mappabili, anteprima `dry_run`, **Test a campione (max 3 query)** per verifica HTTP 200 e coda sequenziale rate-limited (`POST /api/v1/indices/saved-queries/run-batch`, max 3 query/minuto).
- **Build Docker riproducibili e sicurezza**: `frontend/Dockerfile` aggiornato a `npm ci` su `package-lock.json`, `pull: true` e `no-cache` sui tag `v*` in `.github/workflows/docker.yml`, fix XSS escaping sul template report e aggiornamento dipendenze Dependabot (`FastAPI 0.165.0`, `SQLAlchemy 2.0.58`, `Pydantic 2.14.4`, `httpx 0.29.0`, `pyyaml 6.0.4`, `pdfmake 0.3.15`, `Tiptap 3.35.0`, `react-router 8.5.3`).

## Novità nella 1.2.9

- **Formattazione numerica e valutaria italiana uniforme**: corretti tutti i formati numerici americani (`,` per le migliaia e `.` per i decimali) nei passaggi di calcolo (`revision_calculation_v2`, `calculation_service`, `base_link_service`), nel report Markdown (`report.md.j2`), nel report visuale V2, nell'export PDF/Fascicolo (`reportPdf.ts`), nelle card risultato, nella dashboard cicli e nelle viste wizard/catalogo, tramite helper condivisi (`format_it.py` e `formatters.ts`) con normalizzazione retrocompatibile in lettura per le pratiche già salvate nel database.
- **Scheduler sidecar in sviluppo locale**: aggiunto il bind-mount `./backend:/app` e i log unbuffered (`-u` / `PYTHONUNBUFFERED=1`) per il servizio `scheduler` in `docker-compose.yml` e `docker-compose-build.yml`.
- **Aggiornamento dipendenze**: allineamento librerie backend e frontend (FastAPI `0.165.0`, SQLAlchemy `2.0.58`, Pydantic `2.14.4`, `react-router 8.5.2`, Tiptap `3.34.0`, `pdfmake 0.3.14`).

## Novità nella 1.2.8

- **Correzione query SDMX per le retribuzioni contrattuali ISTAT (IR / Wages ATECO)**: corretto il formato della chiave dimensionale del dataflow `155_358_DF_DCSC_RETRATECO1_7` conformemente al DSD ufficiale ISTAT. La chiave include ora tutte le 6 dimensioni obbligatorie `M.IT.WAGE_E_2021.N.10.{code}`, risolvendo l'errore HTTP 422 ("Not enough key values in query, expecting 6 got 4").
- **Migrazione e allineamento Registro SDMX**: aggiornate automaticamente tramite migrazione Alembic (`c3d4e5f6a7b8`) tutte le 382 query preesistenti nel database per le serie ATECO retribuzioni.
- **Estensione "Popola query mancanti"**: aggiunta la possibilità di rigenerare e sovrascrivere le query salvate (`overwrite=True`) da interfaccia e CLI script, con pulizia automatica delle query orfane non più collegate ad alcuna serie.

## Novità nella 1.2.7

- **Raccordo basi ISTAT (Base 2015 → Base 2025 per PC/NIC)**: risolto il disallineamento di ~20 punti tra 12/2025 e 01/2026 derivante dal ribasamento decennale europeo (Reg. UE 2024/3159 e 2025/1182). Attivata la tabella `index_base_link` popolata con i 221 coefficienti ufficiali ISTAT per tutte le serie ECOICOP 2.
- **Calcolo a cavallo 2025/2026 continuo e coerente**: quando il periodo base è nel 2025 (Base 2015) e il confronto nel 2026 (Base 2025), il calcolatore applica automaticamente il coefficiente di raccordo ($I_{T1}^{(\text{omog})} = I_{T1} \times C_{\text{raccordo}}$), eliminando la falsa variazione negativa (-18%) e garantendo variazioni continue e positive (+0,8%) conformi ai bollettini ISTAT sia su serie singole che su indici compositi e multi-componente.
- **Evidenza nei report e PDF**: banner informativo in ReportView e nota metodologica formale nell'export PDF per gli atti di liquidazione del RUP e revisori dei conti.
- **Analisi metodologica documentata**: analisi statistica e normativa dettagliata disponibile in `docs/analisi_disallineamento_nic_2025_2026.md`.

## Novità nella 1.2.5

- **Rimozione percorso V1 a 7 passi**: resta il solo wizard a 5 passi. Eliminati route, endpoint (`/wizard/*`, `/wizard-v2/version`, `delete-drafts`) e logiche di resume a doppia versione; il report legge solo blob wizard, colonne pratica e KV step 0. Le 3 pratiche storiche con risposte legacy sono state migrate (CIG/CUP/stazione/lotto/operatore nelle sedi canoniche).
- **Report coerente**: importi, periodi, tipo contratto e serie sempre dalla stessa fonte del calcolo salvato (prima i fallback legacy potevano mostrare valori di sessioni precedenti).

## Novità nella 1.2.4

- **Descrizioni ECOICOP in corsivo**: sotto ogni titolo serie NIC compare la descrizione italiana ISTAT (es. *Istruzione non definita per livello*) in catalogo Indici, wizard step 4, report web e PDF. Nuova tabella `ecoicop_catalog` popolata con una sola chiamata alla codelist `CL_ECOICOP_2` (`POST /api/v1/ecoicop/import`); da lì in poi zero traffico ISTAT.
- **Fix mapping PC**: il codice ECOICOP `105` non risolve più alla serie `1050` (match esatto prima del prefisso).
- **Ordinamento osservazioni**: la colonna Periodo nelle serie ISTAT è cliccabile (ascendente/discendente, default ascendente).

## Novità nella 1.2.3

- **NIC base 2025**: dataflow `167_745_DF_DCSP_NIC1B2025_6` (ECOICOP 2), chiave SDMX a 5 dimensioni `M.IT.85.4.{codice}`, set nuovo dal 2026-01; rimosso il dataflow base 2015 dallo sync.
- **Registro query SDMX**: conteggio cliccabile con elenco serie collegate e link all'indice ISTAT.
- **CUP multipli**: campo a 255 caratteri con validazione (15 alfanumerici, normalizzazione `CUP1, CUP2`); errori 422 leggibili su tutti i campi, mai più 500 su overflow; fix salvataggio CUP/stazione/note in modifica pratica.
- **Date contratto**: confronto precompilato dal termine; coerenza avvio/durata/termine a precisione mese.
- **Stampa/PDF**: export PDF client-side con pdfmake (pulsanti Stampa / Scarica PDF), CSS di stampa condiviso anti-taglio, header cache nginx (index.html no-cache, asset immutable).

## Novità nella 1.2.0

- **Wizard unificato**: le pratiche nuove entrano direttamente nel wizard a 5 passi (`Continua Procedura`); niente più scelta rapido/completo né anagrafiche duplicate. Riepilogo pratica in sola lettura, tipo contratto esteso al **misto**, flag di durata/istantanea come dato operativo non bloccante, date stipula/avvio/termine + durata con derivazione automatica e calendario con auto-avanzamento GG/MM/AAAA.
- **Dettaglio pratica**: modifica di tutti i dati iniziali in bozza (titolo, CIG/CUP, stazione, lotto, operatore, note); "Vedi report" solo a procedura completata; date con ora e minuti.
- **Report completo**: lotto, flag e date anche nel report; tabella di calcolo leggibile (formula, quota eccedente, coefficiente, dettaglio Art. 13).
- **Parser documentale**: date italiane normalizzate in ISO, durata calcolata da avvio→termine, pattern tolleranti per CIG/CUP/oggetto/importo.
- **Sicurezza**: runtime non-root su tutti i servizi, `pip`/`setuptools` e tool di build fuori dalle immagini prod, healthcheck; scan Trivy senza HIGH/CRITICAL sul frontend e senza secret nel repo.

---

## Licenza

Uso interno per pubbliche amministrazioni e professionisti del settore.

## Contributi

Segnala bug o proponi nuove funzionalità via [GitHub Issues](.github/ISSUE_TEMPLATE/).

Autore: [Walter Tosolini](https://www.tosolini.info)
