import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button as AriaButton, Link } from 'react-aria-components'
import { format, isSameDay, isSameYear, subDays } from 'date-fns'
import { CheckIcon, ClipboardTextIcon } from '@phosphor-icons/react'
import { reportAuthorName, type ListedReport, type ReportLesson } from '@hellokido/core/api'
import { matchesSearch } from '@hellokido/core/rules/text.js'
import { useLabels, useRegistrations, useReportCounts, useReportedChildren, useReportList } from '../../data/queries'
import { useI18n } from '../../providers/I18n'
import { Avatar, EmptyState, IconDisc, LoadError, Mark, Skeleton } from '../../ui/Bits'
import { Button } from '../../ui/Button'
import { SearchField } from '../../ui/Field'
import { CardTabs } from '../../ui/Figures'
import { Card, Page } from '../../ui/Page'
import { LessonShape } from '../../ui/signature'
import { cx } from '../../ui/cx'
import { useLessonTitle } from '../lessons/LessonBits'
import { MoodChip, writtenWhen } from './ReportBits'

type Filter = 'all' | 'hard'
type Child = { name: string; active: boolean }
type LessonGroup = { lesson: ReportLesson; reportable: number; written: number; rows: ListedReport[] }
type DayGroup = { key: string; date: Date; count: number; lessons: LessonGroup[] }

/**
 * Every report in one place, the latest lesson first, day by day and lesson by lesson. Staff and
 * admins both read it; a child's name opens their page, where the report is changed. A name search
 * looks among the children who have reports; "Zorlananlar" keeps the hard lessons.
 */
export default function ReportsPage() {
  const { t, plural } = useI18n()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const registrations = useRegistrations()
  const term = query.trim()
  const searching = term.length > 0
  const reported = useReportedChildren(searching)
  const names = useMemo(() => new Map<string, Child>((registrations.data ?? []).map((row) => [row.id, { name: row.student_name, active: row.is_active === true }])), [registrations.data])

  // The children the search names, among those who have reports (undefined: every child)
  const matched = useMemo(() => {
    if (!searching) return undefined
    if (!reported.data || !registrations.data) return null
    const withReports = new Set(reported.data)
    return registrations.data.filter((row) => withReports.has(row.id) && matchesSearch(row.student_name, term)).map((row) => row.id)
  }, [searching, reported.data, registrations.data, term])

  const nobody = matched !== undefined && matched !== null && matched.length === 0
  const ready = matched !== null && !nobody
  const ids = matched ?? undefined
  const list = useReportList({ registrationIds: ids, hardOnly: filter === 'hard' }, ready)
  const counts = useReportCounts(ids, ready)
  const totals = useReportCounts(undefined)

  const days = useDays(list.data?.pages.flatMap((page) => page.rows) ?? [])
  const total = totals.data?.all
  const loadError = list.isError || registrations.isError || reported.isError
  const loading = !nobody && (!list.data || !registrations.data)

  return (
    <Page title={t.reports.title} summary={total ? plural(t.reports.page.summary, total) : undefined}>
      {total === 0 && !searching ? (
        <EmptyState
          className="rounded-panel bg-felt py-14"
          icon={
            <IconDisc className="size-11 bg-raised dark:bg-track">
              <ClipboardTextIcon className="size-5" />
            </IconDisc>
          }
          title={t.reports.page.empty}
          body={t.reports.page.emptyBody}
        />
      ) : (
        <div className="flex max-w-[56rem] flex-col gap-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <SearchField value={query} onChange={setQuery} placeholder={t.reports.page.search} label={t.reports.page.search} className="w-full sm:max-w-[22rem]" />
            <CardTabs<Filter>
              label={t.reports.recent.filterLabel}
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: t.reports.recent.all, count: nobody ? 0 : counts.data?.all },
                { id: 'hard', label: t.reports.recent.hard, count: nobody ? 0 : counts.data?.hard }
              ]}
            />
            {searching && !nobody && counts.data && (
              <p aria-live="polite" className="text-[0.875rem] text-ink-3">
                {plural(t.reports.page.found, filter === 'hard' ? counts.data.hard : counts.data.all)}
              </p>
            )}
          </div>

          {loadError ? (
            <LoadError message={t.reports.loadFailed} retryLabel={t.common.retry} onRetry={() => void Promise.all([list.refetch(), registrations.refetch(), reported.refetch()])} />
          ) : nobody ? (
            <EmptyState className="rounded-panel bg-felt" title={t.reports.page.noMatch} body={t.reports.page.noMatchBody} />
          ) : loading ? (
            <div aria-busy className="flex flex-col gap-5">
              {[0, 1].map((index) => (
                <Skeleton key={index} className="h-72 rounded-panel!" />
              ))}
            </div>
          ) : days.length === 0 ? (
            <EmptyState className="rounded-panel bg-felt" title={filter === 'hard' ? t.reports.page.noHard : t.reports.page.noMatch} />
          ) : (
            <>
              {days.map((day) => (
                <DayCard key={day.key} day={day} names={names} />
              ))}
              {list.hasNextPage && (
                <div className="flex justify-center">
                  <Button variant="secondary" isPending={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()}>
                    {t.reports.page.older}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Page>
  )
}

/** The reports in days, then lessons, in the order they came (the latest lesson first). */
function useDays(rows: ListedReport[]): DayGroup[] {
  return useMemo(() => {
    const days: DayGroup[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      // A report written while the pages were read can come twice
      if (seen.has(row.id)) continue
      seen.add(row.id)
      const when = new Date(row.lesson.event_date)
      const key = format(when, 'yyyy-MM-dd')
      let day = days[days.length - 1]
      if (!day || day.key !== key) {
        day = { key, date: when, count: 0, lessons: [] }
        days.push(day)
      }
      day.count += 1
      let lesson = day.lessons.find((group) => group.lesson.id === row.event_id)
      if (!lesson) {
        lesson = { lesson: row.lesson, reportable: row.lessonReportable, written: row.lessonWritten, rows: [] }
        day.lessons.push(lesson)
      }
      lesson.rows.push(row)
    }
    return days
  }, [rows])
}

function DayCard({ day, names }: { day: DayGroup; names: Map<string, Child> }) {
  const { t, fmt, plural, date } = useI18n()
  const labels = useLabels()
  const title = useLessonTitle()
  const now = new Date()
  const heading = isSameDay(day.date, now)
    ? t.reports.page.dayToday
    : isSameDay(day.date, subDays(now, 1))
      ? t.reports.page.dayYesterday
      : date(day.date, { weekday: 'long', day: 'numeric', month: 'long', ...(isSameYear(day.date, now) ? {} : { year: 'numeric' }) })

  return (
    <Card title={<span className="first-letter:uppercase">{heading}</span>} aside={plural(t.reports.recent.count, day.count)} bodyClassName="px-4 pb-3 sm:px-[1.375rem]">
      {day.lessons.map((group) => {
        const total = Math.max(group.reportable, group.written)
        const complete = group.written >= total
        const time = date(group.lesson.event_date, { hour: '2-digit', minute: '2-digit' })
        return (
          <section key={group.lesson.id} aria-label={`${title(group.lesson)} ${time}`} className="border-t border-line pt-2 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1.5 pb-1">
              <LessonShape type={group.lesson.event_type} />
              <h3 className="min-w-0 truncate text-[0.9375rem] leading-[1.3125rem] font-semibold">
                {title(group.lesson)} · {labels.ageGroup(group.lesson.age_group)}
              </h3>
              <span className="text-[0.84375rem] text-ink-3 tabular">{time}</span>
              <span className="flex-1" />
              <span className={cx('inline-flex items-center gap-1 text-[0.84375rem] tabular', complete ? 'font-semibold text-green-ink' : 'text-ink-3')}>
                {complete && <CheckIcon aria-hidden weight="bold" className="size-3.5" />}
                {fmt(t.reports.recent.lessonProgress, { done: group.written, total })}
              </span>
            </div>
            <ul>
              {group.rows.map((report) => (
                <ReportRow key={report.id} report={report} child={names.get(report.registration_id)} />
              ))}
            </ul>
          </section>
        )
      })}
    </Card>
  )
}

function ReportRow({ report, child }: { report: ListedReport; child: Child | undefined }) {
  const i18n = useI18n()
  const { t, fmt, tag } = i18n
  const name = child?.name ?? '—'
  return (
    <li className="flex items-start gap-3 py-3">
      <Avatar name={name} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={`/children/${report.registration_id}`}
            aria-label={fmt(t.reports.page.openChild, { name })}
            className="min-w-0 truncate rounded-[0.25rem] text-[0.9375rem] leading-[1.3125rem] font-semibold text-ink no-underline decoration-1 underline-offset-[3px] outline-none data-hovered:underline data-focus-visible:ring-2 data-focus-visible:ring-focus"
          >
            {name}
          </Link>
          <MoodChip mood={report.mood} size="sm" />
          {child && !child.active && <Mark tone="neutral">{t.today.archived}</Mark>}
        </div>
        {report.note ? <Note text={report.note} /> : <p className="mt-1 text-[0.90625rem] leading-[1.375rem] text-ink-3">{t.reports.noNote}</p>}
        <p className="mt-1.5 text-[0.8125rem] text-ink-3">
          {fmt(t.reports.page.written, { name: reportAuthorName(report.author_email, tag), time: writtenWhen(i18n, report.created_at) })}
        </p>
      </div>
    </li>
  )
}

/** A long note shows three lines, and opens in place. */
function Note({ text }: { text: string }) {
  const { t } = useI18n()
  const box = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)

  useLayoutEffect(() => {
    const node = box.current
    if (!node || open) return
    const check = () => setLong(node.scrollHeight > node.clientHeight + 1)
    check()
    const observer = new ResizeObserver(check)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, open])

  return (
    <>
      <p ref={box} className={cx('mt-1 text-[0.90625rem] leading-[1.375rem] whitespace-pre-line text-ink-2 text-pretty', !open && 'line-clamp-3')}>
        {text}
      </p>
      {(long || open) && (
        <AriaButton
          aria-expanded={open}
          onPress={() => setOpen((value) => !value)}
          className="mt-1 rounded-[0.25rem] text-[0.84375rem] font-medium text-ink underline decoration-1 underline-offset-[3px] outline-none data-hovered:decoration-2 data-focus-visible:ring-2 data-focus-visible:ring-focus"
        >
          {open ? t.reports.page.readLess : t.reports.page.readMore}
        </AriaButton>
      )}
    </>
  )
}
