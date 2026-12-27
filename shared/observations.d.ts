export const DAY: number
export const CALENDAR_DAYS: number
export const EVENT_DAYS: number
export function utcWindow(now: Date, days: number): {
  observationWindowStart: string
  observationWindowEnd: string
  observationWindowDays: number
}
export function validDate(value: string): boolean
export function timestamp(value: string): number
type Day = { date: string; contributionCount: number; weekday?: number; isObserved?: boolean }
export function calendarDays(input: Day[], endDate: string, length?: number): Day[]
export function weeklyBins(days: Day[]): { week: string; activity: number | null; observedDays: number; partial: boolean }[]
export type TimingPeak = { hour: number | null; weekday: string | null; sampled: number }
export function timingPeaks(timing: { commitsSampled: number; hours: number[]; weekdays: number[] }): TimingPeak | null
export function timingLabel(peak: TimingPeak | null): string
