import { timingLabel } from '../../../shared/observations'
import { ChartData } from './ChartData'
import type { Dashboard } from '../types'
import { topTiming } from '../lib/analytics'

export function TimingPatterns({ data }: { data: Dashboard }) {
  const peak = topTiming(data)
  const maxHour = Math.max(...data.timing.hours, 1)
  const maxDay = Math.max(...data.timing.weekdays, 1)
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return (
    <div className="timingGrid">
      <div>
        <div className="miniLabel">Commit peaks by hour and weekday</div>
        <div className="peakValue">{peak ? timingLabel(peak) : data.timing.commitsSampled < 10 ? 'Fewer than 10 samples' : 'No distinct peak'}</div>
      </div>
      <div className="bars hours" role="img" aria-label="Commit activity by hour">
        {data.timing.hours.map((value, index) => <span key={index} title={`${index}:00 — ${value} commits`} style={{ height: `${Math.max(4, (value / maxHour) * 100)}%` }} />)}
      </div>
      <div className="dayBars" role="img" aria-label="Commit activity by weekday">
        {data.timing.weekdays.map((value, index) => <div key={index}><span>{weekdays[index]}</span><i style={{ width: `${Math.max(4, (value / maxDay) * 100)}%` }} /></div>)}
      </div>
      <ChartData
        label="Commit timing data"
        columns={['Time or weekday (' + (data.timing.timezone || 'UTC') + ')', 'Sampled commits']}
        rows={data.timing.commitsSampled === 0 ? [['All periods', 'No valid samples']] : [
          ...data.timing.hours.map((value, index): [string, number] => [`${index}:00`, value]),
          ...data.timing.weekdays.map((value, index): [string, number] => [weekdays[index], value]),
        ]}
      />
      <p className="mutedSmall">{data.timing.partial ? 'Partial sample' : 'Sample'} of {data.timing.commitsSampled} valid commits from up to three recently pushed repositories. Times are in {data.timing.timezone || 'UTC'}.</p>
    </div>
  )
}
