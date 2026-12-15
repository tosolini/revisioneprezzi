"""Auto-seed catalogs at startup: idempotent, logs changes."""

import csv
import logging
from datetime import date, datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models import (
    FamilyDefinition,
    FamilyMapping,
    IndexBaseLink,
    IndexObservation,
    IndexSeries,
    NormativeParam,
    TolIndexSeries,
    TolMaster,
)

_SEEDS_DIR = Path(__file__).resolve().parents[2] / "seeds"
_LOG = logging.getLogger("auto_seed")


def _log(msg: str) -> None:
    _LOG.info("[auto-seed] %s", msg)


def _seed_family_definitions(db: Session) -> None:
    definitions = [
        FamilyDefinition(
            id="consumer_or_supply",
            label="Indice prezzi al consumo / ECOICOP",
            description="Forniture riconducibili a paniere di consumo ISTAT",
        ),
        FamilyDefinition(
            id="ppi",
            label="Prezzi alla produzione industria (PPI)",
            description="Forniture riconducibili a settore produttivo ATECO",
        ),
        FamilyDefinition(
            id="ppi_services",
            label="Prezzi alla produzione servizi B2B",
            description="Servizi riconducibili a prezzi alla produzione servizi",
        ),
        FamilyDefinition(
            id="labour_index",
            label="Retribuzioni contrattuali orarie",
            description="Servizi a prevalente contenuto di manodopera",
        ),
    ]
    changes = 0
    for d in definitions:
        existing = db.query(FamilyDefinition).filter_by(id=d.id).first()
        if existing:
            if existing.label != d.label or existing.description != d.description:
                existing.label = d.label
                existing.description = d.description
                changes += 1
        else:
            db.add(d)
            changes += 1
    if changes:
        db.commit()
        _log(f"family_definitions: {changes} upserted")


def _seed_family_mappings(db: Session) -> None:
    path = _SEEDS_DIR / "family_mappings.csv"
    if not path.exists():
        _log(f"SKIP family_mappings: {path} not found")
        return
    changes = 0
    with open(path) as f:
        reader = csv.DictReader(f)
        for row in reader:
            existing = db.query(FamilyMapping).filter_by(cpv_pattern=row["cpv_pattern"]).first()
            if existing:
                if (
                    existing.family != row["family"]
                    or existing.strength != row["strength"]
                    or existing.mapping_note != row.get("mapping_note")
                ):
                    existing.family = row["family"]
                    existing.strength = row["strength"]
                    existing.mapping_note = row.get("mapping_note")
                    changes += 1
            else:
                db.add(
                    FamilyMapping(
                        id=row["cpv_pattern"],
                        cpv_pattern=row["cpv_pattern"],
                        family=row["family"],
                        strength=row["strength"],
                        mapping_note=row.get("mapping_note"),
                    )
                )
                changes += 1
    if changes:
        db.commit()
        _log(f"family_mappings: {changes} upserted")


def _seed_normative_params(db: Session) -> None:
    params = [
        NormativeParam(
            id="activation_threshold",
            value=5.0,
            unit="percent",
            description="Soglia di attivazione della revisione prezzi",
            source="D.Lgs. 36/2023 art. 60",
        ),
        NormativeParam(
            id="recognition_rate",
            value=80.0,
            unit="percent",
            description="Percentuale riconoscibile della variazione eccedente la soglia",
            source="D.Lgs. 36/2023 art. 60",
        ),
    ]
    changes = 0
    for p in params:
        existing = db.query(NormativeParam).filter_by(id=p.id).first()
        if existing:
            if (
                existing.value != p.value
                or existing.unit != p.unit
                or existing.description != p.description
                or existing.source != p.source
            ):
                existing.value = p.value
                existing.unit = p.unit
                existing.description = p.description
                existing.source = p.source
                changes += 1
        else:
            db.add(p)
            changes += 1
    if changes:
        db.commit()
        _log(f"normative_params: {changes} upserted")


def _seed_index_series(db: Session) -> None:
    path = _SEEDS_DIR / "index_series.csv"
    if not path.exists():
        _log(f"SKIP index_series: {path} not found")
        return
    changes = 0
    with open(path) as f:
        reader = csv.DictReader(f)
        for row in reader:
            existing = db.query(IndexSeries).filter_by(id=row["id"]).first()
            if not existing:
                db.add(
                    IndexSeries(
                        id=row["id"],
                        name=row["name"],
                        source=row["source"],
                        normative_category=row.get("normative_category"),
                        classification_ref=row.get("classification_ref"),
                        frequency=row.get("frequency"),
                    )
                )
                changes += 1
    if changes:
        db.commit()
        _log(f"index_series: {changes} inserted")


def _seed_observations(db: Session) -> None:
    path = _SEEDS_DIR / "istat_observations_sample.csv"
    if not path.exists():
        _log(f"SKIP observations: {path} not found")
        return
    changes = 0
    with open(path) as f:
        reader = csv.DictReader(f)
        for row in reader:
            series_id = row["series_id"].strip()
            series = db.query(IndexSeries).filter(IndexSeries.id == series_id).first()
            if not series:
                continue
            ref_period = date.fromisoformat(row["ref_period"].strip())
            existing = (
                db.query(IndexObservation)
                .filter(
                    IndexObservation.series_id == series_id,
                    IndexObservation.ref_period == ref_period,
                )
                .first()
            )
            if not existing:
                db.add(
                    IndexObservation(
                        series_id=series_id,
                        ref_period=ref_period,
                        value=float(row["value"]),
                        is_definitive=row["is_definitive"].strip().lower() in ("true", "1"),
                        notes=row.get("notes", "").strip() or None,
                    )
                )
                changes += 1
    if changes:
        db.commit()
        _log(f"observations: {changes} inserted")


def _seed_index_base_links(db: Session) -> None:
    path = _SEEDS_DIR / "index_base_links.csv"
    if not path.exists():
        _log(f"SKIP index_base_links: {path} not found")
        return
    changes = 0
    with open(path) as f:
        reader = csv.DictReader(f)
        for row in reader:
            from_id = row["from_series_id"].strip()
            to_id = row["to_series_id"].strip()
            coeff = float(row["coefficient"].strip())
            ref_period = date.fromisoformat(row["reference_period"].strip())
            source = row.get("source", "").strip() or None

            for sid in (from_id, to_id):
                if not db.query(IndexSeries).filter_by(id=sid).first():
                    suffix = sid.removeprefix("ISTAT_NIC_ECOICOP2_")
                    db.add(
                        IndexSeries(
                            id=sid,
                            name=f"Prezzi al consumo NIC - {suffix}",
                            source="ISTAT",
                            normative_category="services",
                            classification_ref="nic_ecoicop2",
                            frequency="monthly",
                        )
                    )
                    db.flush()

            existing = (
                db.query(IndexBaseLink)
                .filter_by(from_series_id=from_id, to_series_id=to_id)
                .first()
            )
            if existing:
                if (
                    abs(float(existing.coefficient) - coeff) > 0.0001
                    or existing.reference_period != ref_period
                    or existing.source != source
                ):
                    existing.coefficient = coeff
                    existing.reference_period = ref_period
                    existing.source = source
                    changes += 1
            else:
                db.add(
                    IndexBaseLink(
                        from_series_id=from_id,
                        to_series_id=to_id,
                        coefficient=coeff,
                        reference_period=ref_period,
                        source=source,
                    )
                )
                changes += 1
    if changes:
        db.commit()
        _log(f"index_base_links: {changes} upserted")


_TOL_MASTER_SEED: list[tuple[str, int, str, str, bool, str]] = [
    (
        "TOL.1",
        1,
        "Opere edili su edifici e manufatti non soggetti a tutela dei beni culturali",
        (
            "Riguarda la nuova costruzione, la manutenzione, la ristrutturazione o il "
            "consolidamento di edifici civili e industriali non soggetti a tutela dei "
            "beni culturali quali, in via esemplificativa, le residenze, le carceri, le "
            "scuole, le caserme, gli uffici, i teatri, gli ospedali, gli stadi, gli "
            "edifici per le industrie, gli edifici per parcheggi, le stazioni ferroviarie "
            "e metropolitane e gli edifici aeroportuali. Include, in via esemplificativa "
            "e non esaustiva: infissi e rivestimenti interni ed esterni, pavimentazioni, "
            "massetti e sottofondi, solai (esclusi quelli interamente in cemento armato), "
            "altri manufatti in materie plastiche, materiali vetrosi e simili, murature e "
            "tramezzature comprensive di intonacatura, rasatura, tinteggiatura, "
            "verniciatura, opere di finitura quali isolamenti termici e acustici, "
            "controsoffittature, barriere al fuoco e opere di impermeabilizzazione, "
            "facciate continue e coperture in alluminio, apparecchi di appoggio in gomma."
        ),
        False,
        "Esclude: impianti, strutture in legno/acciaio/c.a., scavi, demolizioni",
    ),
    (
        "TOL.2",
        2,
        "Opere edili su edifici e manufatti soggetti a tutela dei beni culturali",
        (
            "Riguarda la manutenzione, la ristrutturazione o il consolidamento di edifici "
            "civili e industriali soggetti a tutela dei beni culturali quali, in via "
            "esemplificativa, le residenze, le carceri, le scuole, gli ospedali, le "
            "caserme, gli uffici, i teatri, gli stadi, gli edifici per le industrie, gli "
            "edifici per parcheggi, le stazioni ferroviarie e metropolitane e gli edifici "
            "aeroportuali. Include, in via esemplificativa e non esaustiva: infissi e "
            "rivestimenti interni ed esterni, pavimentazioni, massetti e sottofondi, "
            "solai (esclusi quelli interamente in cemento armato), altri manufatti in "
            "materie plastiche, materiali vetrosi e simili, murature e tramezzature "
            "comprensive di intonacatura, rasatura, tinteggiatura, verniciatura, opere di "
            "finitura quali isolamenti termici e acustici, controsoffittature, barriere "
            "al fuoco e opere di impermeabilizzazione, facciate continue e coperture in "
            "alluminio, apparecchi di appoggio in gomma."
        ),
        False,
        "Beni culturali tutelati. Esclude: impianti, strutture, scavi, demolizioni",
    ),
    (
        "TOL.3",
        3,
        (
            "Scavi archeologici, restauri specialistici di beni del patrimonio culturale "
            "e di interesse storico"
        ),
        (
            "Riguarda gli scavi archeologici e le attività strettamente connesse da "
            "eseguirsi sia in aree dichiarate di interesse culturale sia in aree non "
            "dichiarate, condotti secondo normativa vigente. Per scavi archeologici si "
            "intendono anche quelli preparatori alla nuova costruzione, alla "
            "ristrutturazione, al restauro ed alla manutenzione da progettarsi, eseguirsi "
            "ed effettuarsi da imprese in possesso dei requisiti e della manodopera "
            "specializzata, secondo normativa vigente. Sono altresì inclusi gli scavi "
            "archeologici subacquei. Riguarda interventi relativi alla conservazione, "
            "alla diagnostica, al monitoraggio, alla manutenzione e al restauro di beni "
            "culturali di qualsiasi genere e materiale in tutti i tipi di contesto - "
            "museale, archeologico, di cantiere e/o laboratorio - effettuati da imprese "
            "qualificate e mano d'opera specializzata secondo la normativa vigente."
        ),
        True,
        "Richiede imprese qualificate e manodopera specializzata",
    ),
    (
        "TOL.4",
        4,
        (
            "Lavori di movimento terra, demolizioni, opere di protezione ambientale, "
            "ingegneria naturalistica e opere a verde"
        ),
        (
            "Riguarda lo scavo e i movimenti terra di qualsiasi genere, trincee e "
            "rilevati, ripristino, modifica e bonifica di volumi di terra, realizzati "
            "qualunque sia la natura del terreno da scavare, ripristinare e bonificare, i "
            "campionamenti di terreni e le analisi chimiche, le demolizioni in genere, "
            "compreso lo smontaggio di impianti, la demolizione completa di edifici e il "
            "taglio di strutture in cemento armato, le attività di raccolta dei materiali "
            "di risulta ed il loro conferimento, la realizzazione delle cunette, "
            "caditoie, canalette in terra o in calcestruzzo direttamente relazionate con "
            "i movimenti terra, la realizzazione del verde urbano, compresi gli arredi "
            "urbani e le opere a verde."
        ),
        True,
        "Include demolizioni, bonifiche, verde urbano. Rifiuti: TOL.20",
    ),
    (
        "TOL.5",
        5,
        "Pavimentazioni in conglomerato bituminoso",
        (
            "Riguarda la nuova costruzione, la manutenzione o la ristrutturazione di "
            "pavimentazioni in conglomerato bituminoso. Include in via esemplificativa e "
            "non esaustiva: le pavimentazioni stradali, di piazzali e marciapiedi, le "
            "impermeabilizzazioni a base di materiali bituminosi di impalcati, la "
            "segnaletica orizzontale."
        ),
        False,
        "Include segnaletica orizzontale. Esclude: pavimentazioni c.a., strutture, scavi",
    ),
    (
        "TOL.6",
        6,
        "Strutture, opere di ingegneria e manufatti in acciaio",
        (
            "Riguarda la produzione in stabilimenti industriali, il montaggio in situ e "
            "più in generale la nuova costruzione, la manutenzione e la ristrutturazione "
            "di strutture, opere di ingegneria e manufatti realizzati in acciaio, "
            "compresi gli edifici in carpenteria pesante e leggera, ponti, viadotti e "
            "profilati, lavorazioni e trattamenti protettivi delle strutture in acciaio, "
            "i dispositivi strutturali quali, in via esemplificativa e non esaustiva, "
            "qualsiasi tipologia di giunti di dilatazione, di apparecchi di appoggio, di "
            "dispositivi di ancoraggio e di ritegni antisismici, compresi elementi quali "
            "rotaie, paraurti ferroviari, dispositivi di sicurezza stradale in acciaio, "
            "segnaletica stradale verticale, tralicci e pali, recinzioni, lamiere per "
            "copertura chiusini, canalette, passerelle portacavi, canali di gronda, "
            "portali stradali e ferroviari, reti paramassi, scale, tubi in acciaio di "
            "qualsiasi tipologia e applicazione."
        ),
        True,
        "Include carpenteria, dispositivi strutturali, tensostrutture",
    ),
    (
        "TOL.7",
        7,
        "Strutture, opere di ingegneria e manufatti in calcestruzzo armato, anche prefabbricato",
        (
            "Riguarda la nuova costruzione, la manutenzione o la ristrutturazione di "
            "strutture, opere di ingegneria e manufatti realizzati in cemento armato "
            "normale o precompresso, gettato in opera o prefabbricato, in elevazione o in "
            "fondazione, comprese le casseforme, l'acciaio di armatura e le reti "
            "d'acciaio elettrosaldate, compresi elementi particolari quali ad esempio, in "
            "via esemplificativa e non esaustiva, pavimentazioni in calcestruzzo, "
            "cunicoli, pozzetti, cordoli, tubi prefabbricati, traverse ferroviarie, "
            "barriere stradali tipo New Jersey ed altri profili redirettivi in "
            "calcestruzzo anche per gallerie stradali, blocchi di fondazione per pali, "
            "apparecchi di appoggio in gomma, pannelli di calcestruzzo prefabbricato, "
            "canalette ecc. Riguarda altresì la realizzazione di opere atte a migliorare "
            "la capacità resistente e la duttilità delle strutture in cemento armato o in "
            "muratura mediante l'applicazione di materiali compositi fibrorinforzati "
            "(FRP)."
        ),
        True,
        "Include c.a. normale e precompresso, prefabbricati, FRP. Esclude: fondazioni speciali",
    ),
    (
        "TOL.8",
        8,
        "Strutture, opere di ingegneria e manufatti in legno",
        (
            "Riguarda la nuova costruzione, la manutenzione o la ristrutturazione di "
            "strutture, opere di ingegneria e manufatti realizzati interamente o nella "
            "maggior parte in legno, compresi elementi particolari quali ad esempio, in "
            "via esemplificativa e non esaustiva, strutture portanti, tamponature, "
            "infissi, rivestimenti, pareti, coperture, la impermeabilizzazione o "
            "copertura con tegole o similari, scale, pavimenti, pannellature, ecc. Si "
            "includono anche la eventuale verniciatura e/o protezione esterna o interna "
            "del legno."
        ),
        True,
        "Strutture e manufatti prevalentemente in legno, incluse finiture",
    ),
    (
        "TOL.9",
        9,
        "Gallerie e opere d'arte nel sottosuolo realizzate con metodo tradizionale",
        (
            "Riguarda la nuova costruzione attraverso il metodo di scavo tradizionale e "
            "la manutenzione, la ristrutturazione e la messa in sicurezza delle opere "
            "d'arte in sotterraneo, qualsiasi sia il loro grado di importanza. Comprende "
            "in via esemplificativa gallerie naturali, trafori, passaggi sotterranei, "
            "tunnel, rivestimenti primari e definitivi, impermeabilizzazioni, strati "
            "separatori, segnaletica di emergenza, perforazioni e iniezioni, infilaggi "
            "sub orizzontali, armatura metallica e conglomerato cementizio per opere di "
            "sostegno e consolidamento, le centine e le opere di finitura."
        ),
        False,
        "Metodo tradizionale. Esclude: impianti, pavimentazioni bituminose",
    ),
    (
        "TOL.10",
        10,
        "Gallerie e opere d'arte nel sottosuolo realizzate con metodo meccanizzato",
        (
            "Riguarda la nuova costruzione attraverso il metodo di scavo meccanizzato. "
            "Comprende in via esemplificativa gallerie naturali, trafori, passaggi "
            "sotterranei, tunnel, rivestimenti, impermeabilizzazioni, strati separatori, "
            "segnaletica di emergenza, perforazioni e iniezioni, infilaggi sub "
            "orizzontali, armatura metallica e conglomerato cementizio per opere di "
            "sostegno e consolidamento, opere di finitura, ecc."
        ),
        False,
        "Metodo meccanizzato. Esclude: impianti, pavimentazioni bituminose",
    ),
    (
        "TOL.11",
        11,
        "Acquedotti, gasdotti, opere di irrigazione e fognature",
        (
            "Riguarda la costruzione, la manutenzione o la ristrutturazione di interventi "
            "a rete, gli acquedotti, le fognature, i gasdotti, gli oleodotti, le torri "
            "piezometriche, la rete di distribuzione all'utente finale, che siano "
            "necessari per attuare il \"servizio idrico integrato\" ovvero per trasportare "
            "ai punti di utilizzazione fluidi aeriformi o liquidi. Include, in via "
            "esemplificativa e non esaustiva: la fornitura e la posa in opera delle "
            "tubazioni e dei manufatti idraulici in materiale plastico e di tutte le "
            "componenti accessorie, gli impianti elettromeccanici di sollevamento, "
            "realizzate all'aperto e/o in galleria."
        ),
        False,
        "Include tubazioni plastiche. Esclude: impianti interni, strutture, scavi",
    ),
    (
        "TOL.12",
        12,
        "Opere marittime e lavori di dragaggio, opere fluviali e di difesa del suolo",
        (
            "Riguarda la costruzione, la manutenzione o la ristrutturazione di interventi "
            "comunque realizzati, in acque dolci e salate, che costituiscono terminali "
            "per la mobilità su \"acqua\" ovvero opere di difesa del territorio dalle "
            "stesse acque dolci o salate, compresa la pulizia o bonifica idraulica. "
            "Include, in via esemplificativa e non esaustiva: scavi in alveo, scavi per "
            "l'apertura di nuovi canali, formazione di rilevati arginali, realizzazione "
            "di scogliere e relativi strati di base e a protezione delle fondazioni, le "
            "perforazioni, le iniezioni di miscele di acqua e cemento e le tubazioni in "
            "resina per interventi di consolidamento, la fornitura e la posa in opera di "
            "gabbioni metallici, le lavorazioni finalizzate alla difesa e/o bonifica del "
            "mare e dei fiumi."
        ),
        False,
        "Include scavi in alveo, gabbioni. Esclude: impianti, strutture in acciaio/c.a.",
    ),
    (
        "TOL.13",
        13,
        (
            "Impianti per la produzione, trasformazione e distribuzione di energia "
            "elettrica in alta e media tensione, per la trazione elettrica e "
            "l'illuminazione pubblica"
        ),
        (
            "Riguarda la costruzione, la manutenzione o la ristrutturazione degli "
            "interventi a rete che sono necessari per la produzione, distribuzione ad "
            "alta e media tensione e per la trasformazione e distribuzione a bassa "
            "tensione all'utente finale di energia elettrica, gli impianti fotovoltaici, "
            "gli impianti eolici, geotermici e gli impianti di cogenerazione; la "
            "costruzione, la manutenzione e la ristrutturazione degli impianti di "
            "pubblica illuminazione, da realizzare all'esterno degli edifici; la "
            "costruzione, la manutenzione o ristrutturazione degli impianti per la "
            "trazione elettrica di qualsiasi ferrovia, metropolitana o linea tranviaria."
        ),
        False,
        "Include fotovoltaico, eolico, illuminazione pubblica. Esclude: tralicci, pali",
    ),
    (
        "TOL.14",
        14,
        "Impianti elettrici, tecnologici, radiotelefonici e antintrusione",
        (
            "Riguarda la fornitura, l'installazione, la manutenzione o la "
            "ristrutturazione di un insieme di impianti elettrici, tecnologici, "
            "antintrusione, antincendio (esclusa la parte idraulica), telefonici, "
            "radiotelefonici, televisivi nonché di reti di trasmissione dati e simili, "
            "per fabbricati e per la sicurezza in galleria. Include, in via "
            "esemplificativa e non esaustiva: le cabine, gli armadi, i quadri elettrici, "
            "i cavi, le centraline di controllo a distanza, i rilevatori gas, le "
            "videocamere, gli apparecchi illuminanti da interno, i gruppi di continuità, "
            "ecc."
        ),
        True,
        "Per edifici e gallerie. Esclude: impianti meccanici/termici",
    ),
    (
        "TOL.15",
        15,
        "Impianti meccanici, termici, di condizionamento, idrico sanitari e trasportatori",
        (
            "Riguarda la fornitura, l'installazione, la manutenzione o la "
            "ristrutturazione di impianti meccanici, idrosanitari, del gas, antincendio "
            "(solo la parte idraulica), termici e per il condizionamento del clima, "
            "pneumatici e di sollevamento e trasporto, per fabbricati e per la sicurezza "
            "in galleria. Include, in via esemplificativa e non esaustiva: le tubazioni "
            "in materiale plastico di adduzione e di scarico, i raccordi, le valvole, le "
            "pompe, le caldaie, i condizionatori, i sistemi di ventilazione dell'aria, i "
            "filtri, i sanitari, le cassette di scarico, gli idranti, gli ascensori, le "
            "scale mobili, ecc."
        ),
        True,
        "Impianti meccanici, termici, idraulici per edifici e gallerie",
    ),
    (
        "TOL.16",
        16,
        "Impianti di potabilizzazione e depurazione",
        (
            "Riguarda la fornitura, l'installazione, la manutenzione o la "
            "ristrutturazione di impianti di potabilizzazione e depurazione. Include, in "
            "via esemplificativa e non esaustiva: le tubazioni in materiale plastico di "
            "adduzione e di scarico, i raccordi, le valvole, le pompe, i filtri, la "
            "ghiaia e sabbia, le centrifughe, le coclee, i ventilatori, ecc."
        ),
        False,
        "Impianti specifici per trattamento acque",
    ),
    (
        "TOL.17",
        17,
        "Impianti di segnalamento, sicurezza del traffico e telecomunicazioni",
        (
            "Riguarda la nuova costruzione, la manutenzione o la ristrutturazione di "
            "impianti di telecomunicazioni e gli impianti automatici per la segnaletica "
            "luminosa e la sicurezza del traffico stradale, ferroviario, metropolitano o "
            "tranviario, aeroportuale, compreso il rilevamento e l'elaborazione delle "
            "informazioni. Include, in via esemplificativa e non esaustiva: le tecnologie "
            "hardware e software di elaborazione dei dati per il controllo a distanza, i "
            "sistemi di radiotrasmissione dei dati, i quadri, gli apparecchi di "
            "segnalazione luminosa, i pannelli a messaggio variabile, i sistemi di "
            "automazione e manovra elettrica, i sistemi di alimentazione, i sistemi di "
            "monitoraggio e diagnostica, i cavi elettrici e di trasmissione dati, le "
            "canalizzazioni."
        ),
        False,
        "Segnaletica e sicurezza traffico. Esclude: tralicci, pali, fondazioni",
    ),
    (
        "TOL.18",
        18,
        "Armamento ferroviario",
        (
            "Riguarda la nuova costruzione, la manutenzione o la ristrutturazione "
            "dell'armamento ferroviario. Include, in via esemplificativa e non esaustiva: "
            "binari, rotaie, traverse, pietrisco, ballast, scambi, deviatoi, apparecchi "
            "di dilatazione, giunzioni, sistemi di fissaggio, dispositivi antivibranti, "
            "attraversamenti pedonali, ecc."
        ),
        False,
        "Specifico per armamento ferroviario. Rifiuti: TOL.20",
    ),
    (
        "TOL.19",
        19,
        "Opere di fondazione speciale, indagini geologiche e geotecniche",
        (
            "Riguarda la nuova costruzione, la manutenzione o la ristrutturazione di "
            "fondazioni profonde e speciali di qualsiasi tipo, le indagini geologiche, "
            "geognostiche e geotecniche preliminari e durante l'esecuzione delle opere. "
            "Include, in via esemplificativa e non esaustiva: pali di fondazione di "
            "qualsiasi tipo e tecnologia, diaframmi, micropali, consolidamenti del "
            "terreno, jet-grouting, tiranti, chiodature, palificate, paratie, berlinesi, "
            "soil-nailing, sondaggi geognostici, prove penetrometriche, carotaggi, prove "
            "di carico, monitoraggio geotecnico, ecc."
        ),
        True,
        "Fondazioni profonde e indagini. Rifiuti: TOL.20",
    ),
    (
        "TOL.20",
        20,
        "Conferimento rifiuti a impianto di smaltimento o recupero",
        (
            "Riguarda il conferimento a impianto di smaltimento o recupero dei rifiuti "
            "prodotti dalle lavorazioni. Gli oneri relativi alla componente rifiuti si "
            "intendono sempre ricompresi all'interno delle singole TOL, ad eccezione "
            "delle TOL 4, 9, 10, 18 e 19. Per queste cinque TOL, il progettista valuta "
            "l'elemento di costo relativo ai rifiuti, facendo riferimento alla TOL 20, e "
            "individuandone il relativo peso percentuale."
        ),
        True,
        "Solo per TOL 4, 9, 10, 18, 19 quando rifiuti sono elemento di costo significativo",
    ),
]


def _seed_tol_catalog(db: Session) -> None:
    """Idempotently seed tol_master and tol_index_series (FABABB101..120)."""
    master_changes = 0
    series_changes = 0
    valid_from = datetime(2023, 1, 1, tzinfo=timezone.utc)

    for code, seq, short_desc, full_desc, is_spec, notes in _TOL_MASTER_SEED:
        existing = db.query(TolMaster).filter_by(code=code).first()
        if existing:
            if (
                existing.sequence != seq
                or existing.short_description != short_desc
                or existing.full_description != full_desc
                or existing.is_specialized != is_spec
                or existing.notes != notes
            ):
                existing.sequence = seq
                existing.short_description = short_desc
                existing.full_description = full_desc
                existing.is_specialized = is_spec
                existing.notes = notes
                master_changes += 1
        else:
            db.add(
                TolMaster(
                    code=code,
                    sequence=seq,
                    short_description=short_desc,
                    full_description=full_desc,
                    is_specialized=is_spec,
                    notes=notes,
                )
            )
            master_changes += 1

    if master_changes:
        db.commit()
        _log(f"tol_master: {master_changes} upserted")

    for code, seq, short_desc, _, _, _ in _TOL_MASTER_SEED:
        series_id = f"FABABB{100 + seq:03d}"
        idx_series = db.query(IndexSeries).filter_by(id=series_id).first()
        if not idx_series:
            db.add(
                IndexSeries(
                    id=series_id,
                    name=f"{code} - {short_desc}",
                    source="MIT/ISTAT",
                    normative_category="TOL",
                    classification_ref="tol",
                    frequency="monthly",
                )
            )
            series_changes += 1
        elif idx_series.classification_ref != "tol":
            idx_series.classification_ref = "tol"
            if not idx_series.normative_category:
                idx_series.normative_category = "TOL"
            series_changes += 1

        existing_series = (
            db.query(TolIndexSeries).filter_by(tol_code=code, series_id=series_id).first()
        )
        if not existing_series:
            db.add(
                TolIndexSeries(
                    tol_code=code,
                    series_id=series_id,
                    valid_from=valid_from,
                    is_active=True,
                )
            )
            series_changes += 1

    if series_changes:
        db.commit()
        _log(f"tol_index_series: {series_changes} inserted")


def auto_seed() -> None:
    """Idempotent seed of all catalog data. Safe to call on every startup."""
    _log("starting…")
    db = SessionLocal()
    try:
        _seed_family_definitions(db)
        _seed_family_mappings(db)
        _seed_normative_params(db)
        _seed_index_series(db)
        _seed_observations(db)
        _seed_index_base_links(db)
        _seed_tol_catalog(db)
        _log("done")
    except Exception as exc:
        _log(f"ERROR: {exc}")
        raise
    finally:
        db.close()
