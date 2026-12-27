export const DAY = 86_400_000
export const CALENDAR_DAYS = 365
export const EVENT_DAYS = 30

export function utcWindow(now, days) {
  const end = now.toISOString()
  const start = new Date(Date.parse(end.slice(0, 10)) - (days - 1) * DAY).toISOString()
  return { observationWindowStart: start, observationWindowEnd: end, observationWindowDays: days }
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function timestamp(value) {
  if (typeof value !== 'string' || !validDate(value.slice(0, 10)) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN
  return Date.parse(value)
}

// Missing days retain a placeholder for grid alignment, never an observed zero.
export function calendarDays(input, endDate, length = CALENDAR_DAYS) {
  const byDate = new Map()
  for (const day of input) {
    if (!validDate(day?.date) || !Number.isSafeInteger(day.contributionCount) || day.contributionCount < 0) continue
    const previous = byDate.get(day.date)
    if (!previous || (day.isObserved !== false && (previous.isObserved === false || day.contributionCount > previous.contributionCount))) {
      byDate.set(day.date, day)
    }
  }
  const end = Date.parse(endDate)
  return Array.from({ length }, (_, index) => {
    const date = new Date(end - (length - 1 - index) * DAY)
    const key = date.toISOString().slice(0, 10)
    const day = byDate.get(key)
    return {
      date: key, weekday: date.getUTCDay(),
      contributionCount: day?.isObserved === false ? 0 : day?.contributionCount ?? 0,
      isObserved: Boolean(day && day.isObserved !== false)
    }
  })
}

export function weeklyBins(days) {
  const bins = []
  for (let index = 0; index < days.length; index += 7) {
    const week = days.slice(index, index + 7)
    const observed = week.filter(day => day.isObserved !== false)
    const label = new Date(week[0].date).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    const partial = observed.length !== 7
    bins.push({
      week: partial ? label + ' *' : label,
      activity: observed.length ? observed.reduce((sum, day) => sum + day.contributionCount, 0) : null,
      observedDays: observed.length, partial
    })
  }
  return bins
}

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function uniquePeak(buckets, length, sampled) {
  if (!Array.isArray(buckets) || buckets.length !== length ||
      buckets.some(value => !Number.isSafeInteger(value) || value < 0) ||
      buckets.reduce((sum, value) => sum + value, 0) !== sampled) return null
  const peak = Math.max(...buckets)
  return buckets.indexOf(peak) === buckets.lastIndexOf(peak) ? buckets.indexOf(peak) : null
}

export function timingPeaks(timing) {
  const sampled = timing?.commitsSampled
  if (!Number.isSafeInteger(sampled) || sampled < 10) return null
  const hour = uniquePeak(timing.hours, 24, sampled)
  const weekday = uniquePeak(timing.weekdays, 7, sampled)
  if (hour === null && weekday === null) return null
  return { hour, weekday: weekday === null ? null : weekdays[weekday], sampled }
}

export function timingLabel(peak) {
  if (!peak) return 'No distinct peak'
  const hour = peak.hour === null ? '' : 'Hour ' + String(peak.hour).padStart(2, '0') + ':00 UTC'
  const weekday = peak.weekday ? 'Day ' + peak.weekday : ''
  return [hour, weekday].filter(Boolean).join(' · ')
}
