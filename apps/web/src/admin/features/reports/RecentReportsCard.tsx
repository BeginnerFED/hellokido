import { useMemo, useState } from 'react'
import { Link } from 'react-aria-components'
import { isSameDay, subDays } from 'date-fns'
import { CheckIcon } from '@phosphor-icons/react'
import { reportAuthorName, type RecentReport, type ReportLesson } from '@hellokido/core/api'
import { useLabels, useRecentReports } from '../../data/queries'
import { useI18n } from '../../providers/I18n'
import { Avatar, LoadError, Mark } from '../../ui/Bits'
import { CardTabs } from '../../ui/Figures'
import { Card, CardLink } from '../../ui/Page'
import { LessonShape } from '../../ui/signature'
import { cx } from '../../ui/cx'
import { useLessonTitle } from '../lessons/LessonBits'
import { ListSkeleton } from '../today/sections'
import { MoodChip } from './ReportBits'

type Filter = 'all' | 'hard'
/** Rows shown before "show more", across the lessons. */
const FIRST_ROWS = 10

type Group = { lesson: ReportLesson; reports: RecentReport[]; reportable: number }

/**
 * The admin's look at the latest reports, at the foot of Today's right column: the most recent
 * lesson day that has any, however long ago, lesson by lesson, with how many of each lesson's
 * reports are written. "Zorlananlar" keeps only the children who had a hard time. Each row opens
 * the child's page; the footer leads to every report. Not a job: nothing here waits. Built like the
 * payments card above it, with the filter across the card.
 */
export function RecentReportsCard({ className }: { className?: string }) {
  const { t, fmt, plural, date, tag } = useI18n()
  const labels = useLabels()
  const title = useLessonTitle()
  const query = useRecentReports(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [showAll, setShowAll] = useState(false)

  const day = useMemo(() => {
    const list = query.data ?? []
    if (list.length === 0) return null
    const latest = list.reduce((best, report) => Math.max(best, new Date(report.lesson.event_date).getTime()), 0)
    const reports = list.filter((report) => isSameDay(new Date(report.lesson.event_date), latest))
    const byLesson = new Map<string, Group>()
    for (const report of reports) {
      const group = byLesson.get(report.event_id) ?? { lesson: report.lesson, reports: [], reportable: report.lessonReportable }
      group.reports.push(report)
      byLesson.set(report.event_id, group)
    }
    const groups = [...byLesson.values()]
      .map((group) => ({ ...group, reports: [...group.reports].sort((a, b) => b.created_at.localeCompare(a.created_at)) }))
      .sort((a, b) => new Date(b.lesson.event_date).getTime() - new Date(a.lesson.event_date).getTime())
    const authors = [...new Set(reports.map((report) => reportAuthorName(report.author_email, tag)).filter(Boolean))]
    return { date: new Date(latest), reports, groups, authors }
  }, [query.data, tag])

  const now = new Date()
  const dayLabel = !day
    ? ''
    : isSameDay(day.date, now)
      ? t.reports.recent.dayToday
      : isSameDay(day.date, subDays(now, 1))
        ? t.reports.recent.dayYesterday
        : fmt(t.reports.recent.dayOther, { date: date(day.date, { weekday: 'long', day: 'numeric', month: 'long' }) })
  const hardCount = day ? day.reports.filter((report) => report.mood === 'hard').length : 0

  // The filter, then the cap across all lessons
  let budget = showAll ? Infinity : FIRST_ROWS
  const visible = (day?.groups ?? [])
    .map((group) => {
      const rows = group.reports.filter((report) => filter === 'all' || report.mood === 'hard')
      const take = rows.slice(0, Math.max(budget, 0))
      budget -= take.length
      return { ...group, rows: take, matching: rows.length }
    })
    .filter((group) => group.matching > 0)
  const matching = visible.reduce((sum, group) => sum + group.matching, 0)
  const hidden = matching - visible.reduce((sum, group) => sum + group.rows.length, 0)

  return (
    <Card
      className={className}
      // Every report, however old, is one step away on the Reports page
      footer={
        day ? (
          <>
            {hidden > 0 ? <CardLink onPress={() => setShowAll(true)}>{plural(t.reports.recent.more, hidden)}</CardLink> : <span />}
            <CardLink href="/reports">{t.reports.recent.toAll}</CardLink>
          </>
        ) : undefined
      }
    >
      {/* A card header, but the summary wraps instead of being cut: it names who wrote */}
      <div className="px-4 pt-[1.125rem] pb-3 sm:px-[1.375rem]">
        <h2 className="text-[1.1875rem] leading-[1.5625rem] font-semibold tracking-[-0.015em]">{t.reports.recent.title}</h2>
        {day && (
          <p className="mt-0.5 text-[0.84375rem] text-ink-3 text-pretty">
            {[dayLabel, plural(t.reports.recent.count, day.reports.length), day.authors.join(', ')].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
      {day && (
        <div className="pb-2 sm:px-[1.375rem]">
          <CardTabs<Filter>
            fill
            className="max-sm:px-4"
            label={t.reports.recent.filterLabel}
            value={filter}
            onChange={(next) => {
              setFilter(next)
              setShowAll(false)
            }}
            options={[
              { id: 'all', label: t.reports.recent.all, count: day.reports.length },
              { id: 'hard', label: t.reports.recent.hard, count: hardCount }
            ]}
          />
        </div>
      )}

      {query.isPending ? (
        <ListSkeleton rows={2} />
      ) : query.isError ? (
        <div className="px-4 pb-4 sm:px-[1.375rem]">
          <LoadError message={t.reports.loadFailed} retryLabel={t.common.retry} onRetry={() => void query.refetch()} />
        </div>
      ) : !day ? (
        <p className="px-4 pb-5 text-[0.9375rem] text-ink-3 sm:px-[1.375rem]">{t.reports.recent.none}</p>
      ) : visible.length === 0 ? (
        <p className="px-4 pt-2 pb-5 text-[0.9375rem] text-ink-3 sm:px-[1.375rem]">{t.reports.recent.noneHard}</p>
      ) : (
        <div className="px-4 pb-3 sm:px-[1.375rem]">
          {visible.map((group) => {
            const done = group.reports.length
            const total = Math.max(group.reportable, done)
            const complete = done >= total
            return (
              <section key={group.lesson.id} aria-label={`${title(group.lesson)} ${date(group.lesson.event_date, { hour: '2-digit', minute: '2-digit' })}`} className="pt-2.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1.5 pb-1">
                  <LessonShape type={group.lesson.event_type} />
                  <h3 className="min-w-0 truncate text-[0.9375rem] leading-[1.3125rem] font-semibold">
                    {title(group.lesson)} · {labels.ageGroup(group.lesson.age_group)}
                  </h3>
                  <span className="text-[0.84375rem] text-ink-3 tabular">{date(group.lesson.event_date, { hour: '2-digit', minute: '2-digit' })}</span>
                  <span className="flex-1" />
                  <span className={cx('inline-flex items-center gap-1 text-[0.84375rem] tabular', complete ? 'font-semibold text-green-ink' : 'text-ink-3')}>
                    {complete && <CheckIcon aria-hidden weight="bold" className="size-3.5" />}
                    {fmt(t.reports.recent.lessonProgress, { done, total })}
                  </span>
                </div>
                <ul className="-mx-3">
                  {group.rows.map((report) => (
                    <li key={report.id}>
                      <Link
                        href={`/children/${report.registration_id}`}
                        aria-label={fmt(t.reports.recent.rowLabel, {
                          name: report.childName,
                          mood: t.reports.moods[report.mood],
                          note: report.note || t.reports.noNote
                        })}
                        className={cx(
                          'flex items-center gap-3 rounded-control px-3 py-2.5 text-ink no-underline outline-none',
                          'transition-colors duration-150 data-hovered:bg-hover data-focus-visible:ring-2 data-focus-visible:ring-focus'
                        )}
                      >
                        <Avatar name={report.childName} />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[0.9375rem] leading-[1.3125rem] font-semibold">{report.childName}</span>
                            <MoodChip mood={report.mood} size="sm" />
                            {!report.childActive && <Mark tone="neutral">{t.today.archived}</Mark>}
                          </span>
                          <span className={cx('mt-0.5 block truncate text-[0.875rem] leading-5', report.note ? 'text-ink-2' : 'text-ink-3')}>
                            {report.note || t.reports.noNote}
                          </span>
                        </span>
                        <span className="shrink-0 text-[0.84375rem] text-ink-3 tabular">{date(report.created_at, { hour: '2-digit', minute: '2-digit' })}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </Card>
  )
}
