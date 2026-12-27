import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

export interface WeeklyActivityPoint {
  week: string
  activity: number | null
  observedDays: number
  partial: boolean
}

export default function WeeklyTrendChart({ data }: { data: WeeklyActivityPoint[] }) {
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="fillArsenic" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#C96A45" stopOpacity=".36" />
              <stop offset="100%" stopColor="#C96A45" stopOpacity="0" />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="week" stroke="var(--muted-strong)" tick={{ fontSize: 12, fill: 'var(--muted-strong)' }} tickLine={false} axisLine={{ stroke: 'var(--border)' }} />
          <YAxis allowDecimals={false} stroke="var(--muted-strong)" tick={{ fontSize: 12, fill: 'var(--muted-strong)' }} tickLine={false} axisLine={false} />
          <Tooltip
            contentStyle={{
              background: 'var(--card)',
              border: '1px solid var(--border-strong)',
              borderRadius: 12,
              color: 'var(--text)',
              fontSize: 13,
            }}
          />
          <Area type="monotone" dataKey="activity" connectNulls={false} stroke="#C96A45" fill="url(#fillArsenic)" strokeWidth={2.5} activeDot={{ r: 5, fill: '#C96A45', stroke: '#11110F', strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
