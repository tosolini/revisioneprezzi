import { useEffect, useMemo, useState } from 'react'

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeImgSrc(src: string): string {
  const s = src.trim()
  if (/^(https?:\/\/|data:|blob:|\/)/i.test(s)) return s
  return `/${s}`
}

function isSafeLinkHref(href: string): boolean {
  const h = href.trim()
  if (/^(https?:\/\/|mailto:|#|\/)/i.test(h)) return true
  // Link relativo senza schema (es. "guida.md", "./x", "screenshots/a.png"):
  // consentito solo se senza ':' (blocca javascript:/data:/vbscript:) e senza spazi/virgolette/angle brackets.
  if (!/[:\s"'<>]/.test(h)) return true
  return false
}

function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
}

// Riconosce i paragrafi introduttivi delle tabelle ("12. La Tabella D.2. reca...")
// e restituisce l'id ancora corrispondente (tabella-d2), altrimenti null.
function tabellaAnchorId(text: string): string | null {
  const m = text.match(/^\d+\.\s+La Tabella D\.?\s*([123])\b/i)
  return m ? `tabella-d${m[1]}` : null
}

function highlightHtmlText(html: string, query: string) {
  const trimmed = query.trim()
  if (!trimmed) return html

  const regex = new RegExp(escapeRegExp(trimmed), 'ig')

  return html
    .split(/(<[^>]+>)/g)
    .map((segment) => {
      if (segment.startsWith('<') && segment.endsWith('>')) {
        return segment
      }

      return segment.replace(regex, '<mark>$&</mark>')
    })
    .join('')
}

function getSearchMatches(md: string, query: string) {
  const trimmed = query.trim()
  if (!trimmed || !md) return []

  const regex = new RegExp(escapeRegExp(trimmed), 'gi')
  const snippets: string[] = []
  let match

  while ((match = regex.exec(md)) !== null) {
    const start = Math.max(0, match.index - 80)
    const end = Math.min(md.length, match.index + trimmed.length + 160)
    const snippet = md.slice(start, end).replace(/\s+/g, ' ').trim()

    if (snippet && !snippets.includes(snippet)) {
      snippets.push(snippet)
    }

    if (snippets.length >= 6) break
  }

  return snippets
}

function renderMarkdown(md: string, query = ''): string {
  const lines = md.split('\n')
  const html: string[] = []
  let inTable = false
  let tableRows: string[] = []
  let tableHeaders: string[] = []
  let tableAligns: string[] = []

  function flushTable() {
    if (!tableRows.length) return
    if (isFormulaTable(tableHeaders, tableRows)) {
      html.push(renderFormulaTable(tableHeaders, tableRows))
      tableRows = []
      tableHeaders = []
      tableAligns = []
      return
    }
    html.push('<table><thead><tr>')
    for (let i = 0; i < tableHeaders.length; i++) {
      const align = tableAligns[i]?.trim()
      const style = align === '---:' ? ' style="text-align:right"' : align === ':---' ? ' style="text-align:left"' : align === ':---:' ? ' style="text-align:center"' : ''
      html.push(`<th${style}>${inlineFormat(tableHeaders[i])}</th>`)
    }
    html.push('</tr></thead><tbody>')
    for (const row of tableRows) {
      const cells = row.split('|').slice(1, -1)
      html.push('<tr>')
      for (let i = 0; i < cells.length; i++) {
        const align = tableAligns[i]?.trim()
        const style = align === '---:' ? ' style="text-align:right"' : align === ':---' ? ' style="text-align:left"' : align === ':---:' ? ' style="text-align:center"' : ''
        html.push(`<td${style}>${inlineFormat(cells[i].trim())}</td>`)
      }
      html.push('</tr>')
    }
    html.push('</tbody></table>')
    tableRows = []
    tableHeaders = []
    tableAligns = []
  }

  function inlineFormat(text: string): string {
    let t = escapeHtml(text)
    for (const [from, to] of FORMULA_MOJIBAKE) t = t.split(from).join(to)
    // Immagini inline: ![alt](src) -> <img>. Deve precedere bold/link.
    t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
      const safeSrc = escapeHtml(normalizeImgSrc(src)).replace(/"/g, '&quot;')
      const safeAlt = alt.replace(/"/g, '&quot;')
      return `<img src="${safeSrc}" alt="${safeAlt}" loading="lazy" />`
    })
    // Protegge i blocchi inline code (`...`) prima di bold/em/link
    const ESC = '\u0001'
    const codeTokens: string[] = []
    t = t.replace(/`([^`]+)`/g, (_m, code: string) => {
      const idx = codeTokens.length
      codeTokens.push(`<code class="md-code">${code}</code>`)
      return `${ESC}C${idx}${ESC}`
    })
    // Gli asterischi escape (\*) sono marcatori/footnote: li si protegge con
    // un sentinella senza asterisco (prima di bold/em) e li si ripristina.
    t = t.replace(/\\\*/g, ESC + 'A')
    t = t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    t = t.replace(/\*(.+?)\*/g, '<em>$1</em>')
    t = t.split(ESC + 'A').join('*')
    // Link Markdown: sanitizza href (allowlist http/https/mailto/ancora/relative)
    // e usa rel completo con target="_blank". Href non sicuri -> solo testo.
    t = t.replace(/\[(.+?)\]\((.+?)\)/g, (_m, label: string, rawHref: string) => {
      const href = rawHref.trim()
      if (!isSafeLinkHref(href)) return label
      const safeHref = href.replace(/"/g, '&quot;')
      return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${label}</a>`
    })
    t = t.replace(new RegExp(`${ESC}C(\\d+)${ESC}`, 'g'), (_m, idx: string) => codeTokens[Number(idx)] ?? '')
    return t
  }
  // Sostituzioni per il rendering delle formule (Allegato II.2-bis).
  const FORMULA_MOJIBAKE: Array<[string, string]> = [
    ['â‹¯', '…'],
    ['ð‘‰', 'V'],
    ['ð‘¤', 'w'],
  ]
  const FORMULA_SUBSCRIPTS: Array<[string, string]> = [
    ['ISSALpx', 'ISSAL<sub>px</sub>'],
    ['ISSALmo', 'ISSAL<sub>mo</sub>'],
    ['SALrpx', 'SAL<sub>rpx</sub>'],
    ['SALcpx', 'SAL<sub>cpx</sub>'],
    ['ISpx', 'IS<sub>px</sub>'],
    ['ISmo', 'IS<sub>mo</sub>'],
    ['ITOLi', 'ITOL<sub>i</sub>'],
  ]

  function formulaHtml(text: string): string {
    let t = escapeHtml(text)
    for (const [from, to] of FORMULA_MOJIBAKE) t = t.split(from).join(to)
    // Negli escape e nei contesti aritmetici \* significa "per"
    t = t.replace(/\\\*/g, '×')
    for (const [tok, sub] of FORMULA_SUBSCRIPTS) t = t.split(tok).join(sub)
    return t
  }

  function isEquationLine(text: string): boolean {
    // Righe di footnotes (\*, \*\*): non sono equazioni
    if (/^(?:\\\*){1,2}\s/.test(text.trim())) return false
    if (/\\\*/.test(text)) return true
    if (/∑/.test(text)) return true
    if (/=/.test(text) && (/\b(?:Is|SAL\w*|Vt)\s*=/.test(text) || /\(\(IS/.test(text))) return true
    return false
  }

  function isFormulaTable(headers: string[], rows: string[]): boolean {
    const joined = [...headers, ...rows].join(' ')
    if (/∑/.test(joined) && /Is\s*=/.test(joined)) return true
    if (/\\\*/.test(joined) && /Vt|It-Io|Io/.test(joined)) return true
    if (rows.length <= 2 && joined.includes('=') && joined.trim().length < 90) return true
    return false
  }

  function renderFormulaTable(headers: string[], rows: string[]): string {
    const joined = [...headers, ...rows].join(' ').replace(/\s+/g, ' ').trim()
    if (/∑/.test(joined)) {
      // Is = (Σ_{i=1}^{i=n} p_i × ITOL_i) / (Σ p_i)
      return '<div class="formula">Is = <span class="frac">' +
        '<span class="num"><span class="sigma">Σ<sup>i=n</sup><sub>i=1</sub></span> p<sub>i</sub> × ITOL<sub>i</sub></span>' +
        '<span class="den">Σ p<sub>i</sub></span></span></div>'
    }
    if (/\\\*/.test(joined)) {
      // Vt = (I_t − I_o) × 100 / I_o
      return '<div class="formula">Vt = <span class="frac">' +
        '<span class="num">(I<sub>t</sub> − I<sub>o</sub>) × 100</span>' +
        '<span class="den">I<sub>o</sub></span></span></div>'
    }
    return `<div class="formula">${formulaHtml(joined)}</div>`
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (line.trim() === '') {
      if (inTable) { inTable = false; flushTable() }
      continue
    }

    if (/^\|[\s:-]+\|$/.test(line.trim()) && inTable) {
      tableAligns = line.split('|').filter((s, idx, arr) => idx > 0 && idx < arr.length - 1).map(s => s.trim())
      continue
    }

    if (line.trimStart().startsWith('|') && line.trimEnd().endsWith('|')) {
      if (!inTable) {
        inTable = true
        tableHeaders = line.split('|').slice(1, -1).map(s => s.trim())
        continue
      }
      tableRows.push(line)
      continue
    }

    if (inTable) {
      inTable = false
      flushTable()
    }

    if (/^#{1,4}\s/.test(line)) {
      const level = line.match(/^(#+)/)![1].length
      const text = line.replace(/^#+\s*/, '')
      const renderedText = query.trim() ? highlightHtmlText(inlineFormat(text), query) : inlineFormat(text)
      html.push(`<h${level} id="${slugify(text)}" style="margin-top:1.2em;margin-bottom:0.4em;color:var(--color-text-primary)">${renderedText}</h${level}>`)
      continue
    }

    if (/^---+\s*$/.test(line.trim())) {
      html.push('<hr style="margin:1em 0;border:none;border-top:2px solid var(--color-border-light)">')
      continue
    }

    // Riga contenente solo un'immagine: blocco figura centrato
    {
      const imgOnly = line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/)
      if (imgOnly) {
        const src = normalizeImgSrc(imgOnly[2]).replace(/"/g, '&quot;')
        const alt = escapeHtml(imgOnly[1]).replace(/"/g, '&quot;')
        html.push(`<figure class="md-figure"><img src="${src}" alt="${alt}" loading="lazy" /></figure>`)
        continue
      }
    }

    if (/^\s*[-*]\s/.test(line)) {
      const text = line.replace(/^\s*[-*]\s+/, '')
      const renderedText = query.trim() ? highlightHtmlText(inlineFormat(text), query) : inlineFormat(text)
      html.push(`<li style="margin:2px 0;color:var(--color-text-secondary)">${renderedText}</li>`)
      continue
    }

    if (/^\s*\d+\.\s/.test(line)) {
      const text = line.replace(/^\s*\d+\.\s+/, '')
      const anchorId = tabellaAnchorId(line.trim())
      const idAttr = anchorId ? ` id="${anchorId}"` : ''
      const renderedText = query.trim() ? highlightHtmlText(inlineFormat(text), query) : inlineFormat(text)
      html.push(`<li${idAttr} style="margin:2px 0;color:var(--color-text-secondary)">${renderedText}</li>`)
      continue
    }

    if (line.trimStart().startsWith('> ')) {
      const text = line.replace(/^>\s*/, '')
      const renderedText = query.trim() ? highlightHtmlText(inlineFormat(text), query) : inlineFormat(text)
      html.push(`<blockquote style="margin:0.5em 0;padding:8px 14px;border-left:3px solid var(--color-primary);color:var(--color-text-secondary);font-size:13px">${renderedText}</blockquote>`)
      continue
    }

    if (line.trim().startsWith('```')) {
      continue
    }
    // Formule/equazioni: blocco dedicato
    if (isEquationLine(line)) {
      html.push(`<div class="formula">${formulaHtml(line.trim())}</div>`)
      continue
    }

    const pAnchor = /^\*\*TABELLA B\*\*$/i.test(line.trim())
      ? ' id="tabella-b"'
      : /^\*\*TABELLA C\*\*$/i.test(line.trim())
      ? ' id="tabella-c"'
      : /^\*\*TABELLA A\*\*$/i.test(line.trim())
      ? ' id="tabella-a"'
      : ''
    const renderedText = query.trim() ? highlightHtmlText(inlineFormat(line), query) : inlineFormat(line)
    html.push(`<p${pAnchor} style="margin:0.4em 0;line-height:1.8;color:var(--color-text-secondary);font-size:13px">${renderedText}</p>`)
  }

  if (inTable) flushTable()

  const finalHtml = html.join('\n')
  return finalHtml
    .replace(/((?:<li[^>]*>.*?<\/li>\n?)+)/g, '<ul style="margin:0.4em 0;padding-left:24px;color:var(--color-text-secondary);font-size:13px">$1</ul>')
    .replace(/<p[^>]*>\s*<\/p>/g, '')
}

export interface QuickNavLink {
  label: string
  href: string
}

export default function MarkdownDocPage({ src, searchPlaceholder, quickNav }: { src: string; searchPlaceholder: string; quickNav?: QuickNavLink[] }) {
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')

  useEffect(() => {
    setLoading(true)
    fetch(src, { cache: 'no-cache' })
      .then(r => r.text())
      .then(text => {
        setContent(text)
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [src])

  const normalizedQuery = query.trim()

  const rendered = useMemo(() => {
    if (!content) return ''
    let html = renderMarkdown(content, normalizedQuery)
    if (quickNav?.length) {
      const nav = `<nav class="doc-quicknav" aria-label="Collegamenti rapidi">` +
        quickNav.map(l => `<a href="${l.href.replace(/"/g, '&quot;')}">${escapeHtml(l.label)}</a>`).join('') +
        `</nav>`
      // La nav viene inserita subito dopo il titolo iniziale (prima intestazione)
      html = html.replace(/<\/h[1-4]>/, m => `${m}\n${nav}`)
    }
    return html
  }, [content, normalizedQuery, quickNav])

  const searchMatches = useMemo(() => {
    return getSearchMatches(content, normalizedQuery)
  }, [content, normalizedQuery])

  if (loading) {
    return <div style={{ textAlign: 'center', padding: 48, color: 'var(--color-text-muted)' }}>Caricamento...</div>
  }

  return (
    <div style={{
      background: 'var(--color-bg-card)', borderRadius: 12, padding: '24px 32px',
      boxShadow: '0 1px 3px var(--color-shadow)',
      overflowX: 'auto',
    }}>
      <style>{`
        table { width: 100%; border-collapse: collapse; margin: 0.6em 0; font-size: 12px; color: var(--color-text-secondary); }
        table th, table td { border: 1px solid var(--color-border); padding: 6px 10px; text-align: left; vertical-align: top; }
        table th { background: var(--color-table-header-bg); font-weight: 600; color: var(--color-text-secondary); }
        table tr:nth-child(even) { background: var(--color-table-stripe); }
        a { color: var(--color-primary); }
        mark { background: rgba(255, 204, 0, 0.45); color: inherit; padding: 0 2px; border-radius: 3px; }
        html { scroll-behavior: smooth; }
        .doc-quicknav { display: flex; gap: 10px; flex-wrap: wrap; margin: 0.8em 0 1em; }
        .doc-quicknav a { display: inline-block; padding: 8px 14px; border: 1px solid var(--color-primary); border-radius: 8px; color: var(--color-primary); text-decoration: none; font-size: 13px; font-weight: 600; }
        .doc-quicknav a:hover { background: var(--color-primary); color: #fff; }
        li[id^="tabella-"], p[id^="tabella-"] { scroll-margin-top: 70px; }
        li[id^="tabella-"]:target, p[id^="tabella-"]:target { background: rgba(255, 204, 0, 0.15); border-radius: 6px; padding: 2px 6px; }
        .search-shell { display: flex; gap: 10px; align-items: center; margin-bottom: 18px; }
        .search-input { flex: 1; border: 1px solid var(--color-border); border-radius: 8px; padding: 10px 12px; background: var(--color-bg-page); color: var(--color-text-primary); font-size: 14px; }
        .search-button { border: 1px solid var(--color-border); background: transparent; color: var(--color-text-secondary); border-radius: 8px; padding: 10px 12px; cursor: pointer; }
        .search-summary { margin-bottom: 14px; color: var(--color-text-secondary); font-size: 13px; }
        .search-snippets { display: grid; gap: 10px; margin-bottom: 20px; }
        .search-snippet { background: var(--color-bg-offset); border: 1px solid var(--color-border-light); border-radius: 8px; padding: 10px 12px; font-size: 13px; color: var(--color-text-secondary); }
        .md-figure { margin: 1em auto; text-align: center; }
        .md-figure img, p img { max-width: 100%; height: auto; border-radius: 10px; border: 1px solid var(--color-border-light); box-shadow: 0 2px 12px var(--color-shadow); }
        code.md-code { background: var(--color-bg-offset); border: 1px solid var(--color-border-light); border-radius: 4px; padding: 1px 5px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 0.9em; color: var(--color-text-primary); }
        .formula { text-align: center; margin: 0.8em 0; padding: 12px 18px; background: var(--color-bg-offset); border: 1px solid var(--color-border-light); border-radius: 10px; font-family: Georgia, 'Times New Roman', serif; font-style: italic; font-size: 15px; color: var(--color-text-primary); line-height: 1.6; }
        .formula .frac { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 6px; }
        .formula .num { padding: 0 10px 4px; border-bottom: 1.5px solid var(--color-text-primary); }
        .formula .den { padding: 4px 10px 0; }
        .formula .sigma { position: relative; display: inline-block; margin-right: 0.5em; font-size: 1.35em; line-height: 1; }
        .formula .sigma sup { position: absolute; top: -0.7em; left: 0.35em; font-size: 0.55em; font-style: normal; }
        .formula .sigma sub { position: absolute; bottom: -0.7em; left: 0.35em; font-size: 0.55em; font-style: normal; }
        .formula sub, .formula sup { font-style: normal; }
      `}</style>

      <div className="search-shell">
        <input
          className="search-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
        {query && (
          <button className="search-button" type="button" onClick={() => setQuery('')}>
            Cancella
          </button>
        )}
      </div>

      {normalizedQuery && (
        <div className="search-summary">
          {searchMatches.length > 0
            ? `${searchMatches.length} risultato${searchMatches.length === 1 ? '' : 'i'} trovato${searchMatches.length === 1 ? '' : 'i'} per “${normalizedQuery}”`
            : `Nessun risultato trovato per “${normalizedQuery}”`}
        </div>
      )}

      {normalizedQuery && searchMatches.length > 0 && (
        <div className="search-snippets">
          {searchMatches.map((snippet, index) => (
            <div className="search-snippet" key={`${snippet}-${index}`}>
              <strong style={{ color: 'var(--color-text-primary)' }}>Risultato {index + 1}</strong><br />
              {snippet}
            </div>
          ))}
        </div>
      )}

      <div dangerouslySetInnerHTML={{ __html: rendered }} />
    </div>
  )
}
