export interface CrossRefEntry {
  id: string
  title: string
  body: string
}

export interface CrossRefIndex {
  entries: Map<string, CrossRefEntry>
}

function stripMarkdownInline(text: string): string {
  return text
    .replace(/\\\*/g, '*')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim()
}

export function buildCrossRefIndex(md: string): CrossRefIndex {
  const entries = new Map<string, CrossRefEntry>()
  const lines = md.split('\n')

  let currentArt: number | null = null
  let currentComma: number | null = null
  let inTables = false

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed) continue

    if (/^\*\*TABELLA\s+[A-D]\*\*$/i.test(trimmed)) {
      inTables = true
      currentArt = null
      currentComma = null
      continue
    }

    const artMatch = trimmed.match(/^\*\*Articolo\s+(\d+)\.?\*\*$/)
    if (artMatch) {
      inTables = false
      currentArt = Number(artMatch[1])
      currentComma = null

      let subtitle = ''
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const next = lines[j].trim()
        if (!next) continue
        const subMatch = next.match(/^\*([^*]+)\*$/)
        if (subMatch) subtitle = subMatch[1].trim()
        break
      }

      entries.set(`art-${currentArt}`, {
        id: `art-${currentArt}`,
        title: subtitle ? `Articolo ${currentArt} — ${subtitle}` : `Articolo ${currentArt}`,
        body: '',
      })
      continue
    }

    if (currentArt === null || inTables) continue

    const commaMatch = trimmed.match(/^(\d+)\.\s+([\s\S]+)$/)
    if (commaMatch) {
      currentComma = Number(commaMatch[1])
      const text = stripMarkdownInline(commaMatch[2])
      const commaId = `art-${currentArt}-c-${currentComma}`

      entries.set(commaId, {
        id: commaId,
        title: `Articolo ${currentArt}, comma ${currentComma}`,
        body: text,
      })

      const artEntry = entries.get(`art-${currentArt}`)
      if (artEntry) {
        artEntry.body = artEntry.body
          ? `${artEntry.body}\n\n${currentComma}. ${text}`
          : `${currentComma}. ${text}`
      }
      continue
    }

    const lettMatch = trimmed.match(/^([a-z])\)\s+([\s\S]+)$/)
    if (lettMatch && currentComma !== null) {
      const lett = lettMatch[1]
      const text = stripMarkdownInline(lettMatch[2])
      const lettId = `art-${currentArt}-c-${currentComma}-${lett}`

      entries.set(lettId, {
        id: lettId,
        title: `Articolo ${currentArt}, comma ${currentComma}, lett. ${lett})`,
        body: `${lett}) ${text}`,
      })

      const commaEntry = entries.get(`art-${currentArt}-c-${currentComma}`)
      if (commaEntry) {
        commaEntry.body = `${commaEntry.body}\n${lett}) ${text}`
      }
    }
  }

  return { entries }
}

function parseNumberList(raw: string): number[] {
  return raw
    .split(/\s*(?:,|\be\b)\s*/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
}

function parseLetterList(raw: string): string[] {
  return raw
    .replace(/\)/g, '')
    .split(/\s*(?:,|\bed?\b)\s*/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z]$/.test(s))
}

function resolveIds(
  index: CrossRefIndex,
  articles: number[],
  commas: number[],
  letters: string[],
): string[] {
  const ids: string[] = []

  if (articles.length === 1 && commas.length > 0) {
    const art = articles[0]
    for (const c of commas) {
      if (letters.length > 0) {
        for (const l of letters) {
          const id = `art-${art}-c-${c}-${l}`
          if (index.entries.has(id)) ids.push(id)
        }
      } else {
        const id = `art-${art}-c-${c}`
        if (index.entries.has(id)) ids.push(id)
      }
    }
    return ids
  }

  if (articles.length > 0 && commas.length === 0 && letters.length === 0) {
    for (const art of articles) {
      const id = `art-${art}`
      if (index.entries.has(id)) ids.push(id)
    }
  }

  return ids
}

const EXTERNAL_SUFFIX_RE = /^\s*,?\s*(?:del\s+[Cc]odice|dell['’]Allegato|del\s+predetto\s+Allegato)/
const EXTERNAL_ARTICLE_SUFFIX_RE = /^\s+dell['’]articolo/

function annotatePlainSegment(
  segment: string,
  index: CrossRefIndex,
  currentArt: number | null,
  currentComma: number | null,
): string {
  // Match order matters:
  // 1) "articoli 4 e 5" / "articoli 11, 12 e 13"
  // 2) "articolo X[, comma/commi Y[, lettera/lettere z)]][, ... periodo]"
  // 3) "comma/commi Y[, lettera/lettere z)]" (within currentArt)
  // 4) "lettera z)" (within currentArt & currentComma)
  const pattern = new RegExp(
    [
      `(?<arts>\\barticoli\\s+\\d+(?:\\s*,\\s*\\d+)*(?:\\s+e\\s+\\d+)?)`,
      `(?<art>\\barticol[o]\\s+\\d+(?:\\s*,\\s*comm[ai]\\s+\\d+(?:\\s*(?:,|\\be\\b)\\s*\\d+)*(?:\\s*,\\s*letter[ae]\\s+[a-z]\\)?(?:\\s*(?:,|\\bed?\\b)\\s*[a-z]\\)?)*)?)?(?:\\s*,\\s*(?:primo|secondo|terzo|quarto|quinto)\\s+periodo)?)`,
      `(?<comma>\\bcomm[ai]\\s+\\d+(?:\\s*(?:,|\\be\\b)\\s*\\d+)*(?:\\s*,\\s*letter[ae]\\s+[a-z]\\)?(?:\\s*(?:,|\\bed?\\b)\\s*[a-z]\\)?)*)?)`,
      `(?<lett>\\bletter[ae]\\s+[a-z]\\)(?:\\s*(?:,|\\bed?\\b)\\s*[a-z]\\))*)`,
    ].join('|'),
    'gi',
  )

  return segment.replace(pattern, (fullMatch, ...args) => {
    const offset = args[args.length - 3] as number
    const fullStr = args[args.length - 2] as string
    const groups = args[args.length - 1] as Record<string, string | undefined>
    const after = fullStr.slice(offset + fullMatch.length)

    if (EXTERNAL_SUFFIX_RE.test(after)) {
      return fullMatch
    }

    let ids: string[] = []

    if (groups.arts) {
      const nums = parseNumberList(groups.arts.replace(/^articoli\s+/i, ''))
      ids = resolveIds(index, nums, [], [])
    } else if (groups.art) {
      const m = groups.art.match(
        /^articolo\s+(\d+)(?:\s*,\s*comm[ai]\s+([\d,\se]+?))?(?:\s*,\s*letter[ae]\s+([a-z\s,ed)]+))?(?:\s*,\s*(?:primo|secondo|terzo|quarto|quinto)\s+periodo)?$/i,
      )
      if (m) {
        const art = Number(m[1])
        const commas = m[2] ? parseNumberList(m[2]) : []
        const letters = m[3] ? parseLetterList(m[3]) : []
        ids = resolveIds(index, [art], commas, letters)
      }
    } else if (groups.comma && currentArt !== null) {
      if (EXTERNAL_ARTICLE_SUFFIX_RE.test(after)) {
        return fullMatch
      }
      const m = groups.comma.match(
        /^comm[ai]\s+([\d,\se]+?)(?:\s*,\s*letter[ae]\s+([a-z\s,ed)]+))?$/i,
      )
      if (m) {
        const commas = parseNumberList(m[1])
        const letters = m[2] ? parseLetterList(m[2]) : []
        ids = resolveIds(index, [currentArt], commas, letters)
      }
    } else if (groups.lett && currentArt !== null && currentComma !== null) {
      const letters = parseLetterList(groups.lett.replace(/^letter[ae]\s+/i, ''))
      ids = resolveIds(index, [currentArt], [currentComma], letters)
    }

    if (ids.length === 0) return fullMatch

    const safeIds = ids.join('|')
    return `<span class="xref" tabindex="0" role="button" data-xref="${safeIds}">${fullMatch}</span>`
  })
}

export function annotateCrossRefsHtml(
  html: string,
  index: CrossRefIndex,
  currentArt: number | null,
  currentComma: number | null,
): string {
  if (index.entries.size === 0) return html

  let insideCodeOrLink = 0
  return html
    .split(/(<[^>]+>)/g)
    .map((segment) => {
      if (segment.startsWith('<') && segment.endsWith('>')) {
        if (/^<(?:a|code)\b/i.test(segment)) insideCodeOrLink++
        else if (/^<\/(?:a|code)>/i.test(segment)) insideCodeOrLink = Math.max(0, insideCodeOrLink - 1)
        return segment
      }
      if (insideCodeOrLink > 0 || !segment) return segment
      return annotatePlainSegment(segment, index, currentArt, currentComma)
    })
    .join('')
}
