import React, { useEffect, useState } from 'react'

const MONTH_LABELS = [
  ['01', 'Gennaio'],
  ['02', 'Febbraio'],
  ['03', 'Marzo'],
  ['04', 'Aprile'],
  ['05', 'Maggio'],
  ['06', 'Giugno'],
  ['07', 'Luglio'],
  ['08', 'Agosto'],
  ['09', 'Settembre'],
  ['10', 'Ottobre'],
  ['11', 'Novembre'],
  ['12', 'Dicembre'],
] as const

function parseMonthValue(value: string): [string, string] {
  const s = (value || '').slice(0, 7)
  const [year, month] = s.split('-')
  return [year || '', month || '']
}

function buildYearRange(): string[] {
  const cur = new Date().getFullYear()
  const years: string[] = []
  for (let y = cur - 15; y <= cur + 15; y++) years.push(String(y))
  return years
}

export interface MonthYearPickerProps {
  value: string
  onChange: (v: string) => void
  id?: string
  disabled?: boolean
}

export default function MonthYearPicker({
  value,
  onChange,
  id,
  disabled = false,
}: MonthYearPickerProps) {
  const [seedYear, seedMonth] = parseMonthValue(value)
  const [year, setYear] = useState(seedYear)
  const [month, setMonth] = useState(seedMonth)
  const years = buildYearRange()

  useEffect(() => {
    const [y, m] = parseMonthValue(value)
    setYear(y)
    setMonth(m)
  }, [value])

  const selectStyle: React.CSSProperties = {
    flex: 1,
    padding: '10px 12px',
    border: '1.5px solid var(--color-border)',
    borderRadius: 10,
    fontSize: 14,
    fontFamily: 'inherit',
    boxSizing: 'border-box',
    background: 'var(--color-bg-input)',
    color: 'var(--color-text-primary)',
    outline: 'none',
    opacity: disabled ? 0.65 : 1,
  }

  return (
    <div style={{ display: 'flex', gap: 10 }}>
      <select
        id={id ? `${id}-month` : undefined}
        value={month}
        disabled={disabled}
        onChange={e => {
          const m = e.target.value
          setMonth(m)
          if (year && m) onChange(`${year}-${m}-01`)
          else onChange('')
        }}
        style={selectStyle}
        aria-label="Mese"
      >
        <option value="">Mese</option>
        {MONTH_LABELS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <select
        id={id ? `${id}-year` : undefined}
        value={year}
        disabled={disabled}
        onChange={e => {
          const y = e.target.value
          setYear(y)
          if (y && month) onChange(`${y}-${month}-01`)
          else onChange('')
        }}
        style={selectStyle}
        aria-label="Anno"
      >
        <option value="">Anno</option>
        {years.map(y => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  )
}
