import { useState } from 'react'
import type { Dashboard } from '../types'

interface ChartDataProps {
  label: string
  columns: [string, string]
  rows: [string, string | number][]
}

export function ChartData({ label, columns, rows }: ChartDataProps) {
  const [open, setOpen] = useState(false)
  return (
    <details className="chartData" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && (
        <div className="chartDataScroll" tabIndex={0} role="region" aria-label={label}>
          <table>
            <caption className="srOnly">{label}</caption>
            <thead>
              <tr><th scope="col">{columns[0]}</th><th scope="col">{columns[1]}</th></tr>
            </thead>
            <tbody>
              {rows.map(([name, value]) => (
                <tr key={name}><th scope="row">{name}</th><td>{value}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}

export function DailyChartData({ days, estimated, label }: {
  days: Dashboard['contributions']['days']
  estimated: boolean
  label: string
}) {
  return (
    <ChartData
      label={label}
      columns={['Date (UTC)', estimated ? 'Estimated contributions' : 'Contributions']}
      rows={days.map(day => [day.date, day.isObserved === false ? 'Unobserved' : day.contributionCount])}
    />
  )
}
