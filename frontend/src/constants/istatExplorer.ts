export const EXPLORER_URLS = {
  PPI: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/DCSC_PREZZPIND_1",
  PPS: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/DCSC_PREZPRODSERV_1/",
  IR: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0500LAB,1.0/LAB_EMPLWAGE/LAB_EMPL_NATLABCONT/DCSC_RETRATECO1/IT1,155_358_DF_DCSC_RETRATECO1_7,1.0",
  PC: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/PRI_CONWHONAT/DCSP_NIC1B2025/IT1,167_745_DF_DCSP_NIC1B2025_6,1.0",
  TOL: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/DCSC_INDICITOL/IT1,145_362_DCSC_INDICITOL_1,1.0",
} as const
export const EXPLORER_LEAF_URLS = {
  PPI: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/DCSC_PREZZPIND_1/IT1,145_360_DF_DCSC_PREZZPIND_1_4,1.0",
  PPS: "https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/DCSC_PREZPRODSERV_1/IT1,145_376_DF_DCSC_PREZPRODSERV_1_7,1.0",
  IR: EXPLORER_URLS.IR,
  PC: EXPLORER_URLS.PC,
  TOL: EXPLORER_URLS.TOL,
} as const
export type ExplorerIndexType = "PPI" | "PPS" | "IR" | "PC" | "TOL"
export const EXPLORER_LABELS: Record<ExplorerIndexType, string> = {
  PPI: "PPI — Prezzi produzione industria",
  PPS: "PPS — Prezzi produzione servizi (BtoB)",
  IR: "IR — Retribuzioni contrattuali",
  PC: "PC/NIC — Prezzi al consumo",
  TOL: "TOL — Tipologie omogenee di lavorazioni",
}
export const DATAFLOW_BY_TYPE: Record<ExplorerIndexType, string> = {
  PPI: "145_360_DF_DCSC_PREZZPIND_1_4",
  PPS: "145_376_DF_DCSC_PREZPRODSERV_1_7",
  IR: "155_358_DF_DCSC_RETRATECO1_7",
  PC: "167_745_DF_DCSP_NIC1B2025_6",
  TOL: "145_362_DCSC_INDICITOL_1",
}
export function extractCodeForTemplate(query: string): string {
  const q = query.trim()
  if (!q) return ''
  // Se la query include ISTAT_* con underscore, estrai il segmento codice finale
  if (q.toUpperCase().startsWith('ISTAT_') && q.includes('_')) {
    const parts = q.split('_').filter(Boolean)
    if (parts.length > 0) {
      const tokens = parts
        .map(p => p.match(/^[0-9A-Za-z]+/)?.[0]?.toUpperCase() || '')
        .filter(Boolean)
      if (tokens.length > 0) {
        const last = tokens[tokens.length - 1]
        // Caso speciale PPI: suffisso mercato D, T, E dopo il codice numerico (es. ISTAT_PPI_263_D?x)
        if (['D', 'T', 'E'].includes(last) && tokens.length >= 3 && /^[0-9]+$/.test(tokens[tokens.length - 2])) {
          return tokens[tokens.length - 2].slice(0, 6)
        }
        return last.slice(0, 6)
      }
    }
  }
  // Preserva codici TOL con underscore (es. PAV_BITCONG)
  if (q.includes('_')) {
    return q.replace(/[^0-9A-Za-z_]/g, '').slice(0, 40).toUpperCase()
  }
  // Altrimenti normalizza la stringa digitata a soli caratteri alfanumerici (uppercase)
  return q.replace(/[^0-9A-Za-z]/g, '').slice(0, 6).toUpperCase()
}

export function sdmxTemplateFor(indexType: ExplorerIndexType, code: string, freq: "M" | "Q" = indexType === "PPS" ? "Q" : "M"): string {
  const df = DATAFLOW_BY_TYPE[indexType]
  const prefix = indexType === "PPS" ? "Q" : "M"
  // NIC/PC: set nuovo base 2025 (ECOICOP 2) dal 2026-01 — DATA_TYPE 85, MEASURE 4
  // TOL: base 2022 dal 2022-01 — DATA_TYPE INDTOL_CST_2022, ADJUSTMENT N
  const start = indexType === "PC" ? "2026-01-01" : indexType === "TOL" ? "2022-01-01" : "2024-01-01"
  const sanitized = indexType === "TOL"
    ? code.replace(/[^0-9A-Za-z_]/g, '').slice(0, 40).toUpperCase()
    : code.replace(/[^0-9A-Za-z]/g, '').slice(0, 6).toUpperCase()
  const safeCode = sanitized || (
    indexType === "PC" ? "01111"
    : indexType === "IR" ? "0011"
    : indexType === "TOL" ? "PAV_BITCONG"
    : "263"
  )
  const key =
    indexType === "IR"
      ? `${prefix}.IT.WAGE_E_2021.N.10.${safeCode}`
      : indexType === "PPS"
        ? `${prefix}.IT.N.${safeCode}`
        : indexType === "PC"
          ? `${prefix}.IT.85.4.${safeCode}`
          : indexType === "TOL"
            ? `${prefix}.IT.INDTOL_CST_2022.N.${safeCode}`
            : `${prefix}.IT.IND_PRIC_2021.N.D.${safeCode}`
  return `https://esploradati.istat.it/SDMXWS/rest/data/IT1,${df},1.0/${key}/ALL/?detail=full&startPeriod=${start}&endPeriod=2026-03-31&dimensionAtObservation=TIME_PERIOD`
}
