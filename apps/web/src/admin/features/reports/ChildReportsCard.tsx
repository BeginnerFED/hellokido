import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isSameDay } from 'date-fns'
import { NotePencilIcon, XIcon } from '@phosphor-icons/react'
import {
  canReportSeat,
  REPORT_MOODS,
  REPORTS_START,
  themesBetween,
  type ChildLesson,
  type ChildReport,
  type ChildReportWithLesson,
  type Registration,
  type ReportLesson,
  type ReportMood
} from '@hellokido/core/api'
import { weekKey } from '@hellokido/core/view'
import { keys, useChildLessons, useChildReports } from '../../data/queries'
import { useI18n } from '../../providers/I18n'
import { LoadError, Skeleton } from '../../ui/Bits'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Page'
import { LessonShape } from '../../ui/signature'
import { cx } from '../../ui/cx'
import { useLessonTitle } from '../lessons/LessonBits'
import { MOOD_TONE, MoodChip, MoodFace, ReportEditor, useReportAccess, useReportMeta } from './ReportBits'

/** The most lessons the strip shows (fewer when one row holds fewer), and how many reports before "show older". */
const STRIP = 8
const FIRST = 3

type Editing = { kind: 'new'; lesson: ReportLesson } | { kind: 'edit'; reportId: string } | null

/** A past lesson of the child that counts for reports: postponed and cancelled ones do not. */
const counts = (row: ChildLesson) => row.status !== 'postponed' && row.status !== 'cancelled'

/**
 * How many lessons fit the strip's one row: from 3 up to STRIP. A side column holds fewer than a
 * phone; the summary above counts the same lessons, so the two always agree. The width gives the
 * first guess; a row that still wraps (longer dates, as in Ukrainian) gives up a lesson until it fits.
 */
function useStripLength(box: RefObject<HTMLElement | null>) {
  const [length, setLength] = useState(STRIP)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    let width = -1
    const guess = () => {
      // Only a new width counts: the strip changing its own height must not start over
      if (element.clientWidth === width) return
      width = element.clientWidth
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      // An item is at least 3.25rem with 0.375rem between
      setLength(Math.min(STRIP, Math.max(3, Math.floor((width + 0.375 * rem) / (3.625 * rem)))))
    }
    guess()
    const observer = new ResizeObserver(guess)
    observer.observe(element)
    return () => observer.disconnect()
  }, [box])
  // After each render, before it is painted: a wrapped row takes one lesson fewer
  useLayoutEffect(() => {
    const items = box.current?.querySelectorAll('li')
    if (!items || items.length < 2 || length <= 3) return
    if (items[items.length - 1].offsetTop > items[0].offsetTop) setLength(length - 1)
  })
  return length
}

/**
 * The child's reports at the foot of the side column (in one column, of the page): the last lessons
 * as a strip of faces (an X where the child was absent, an open ring where a report is missing, which
 * writes it), then the reports themselves, the latest lesson first. Everyone on the panel writes and
 * reads them here.
 */
export function ChildReportsCard({ registration, className }: { registration: Registration; className?: string }) {
  const i18n = useI18n()
  const { t, fmt, plural, date } = i18n
  const client = useQueryClient()
  const title = useLessonTitle()
  const meta = useReportMeta()
  const { canEdit } = useReportAccess()
  const reports = useChildReports(registration.id)
  const lessons = useChildLessons(registration.id)
  const [editing, setEditing] = useState<Editing>(null)
  const [expanded, setExpanded] = useState(false)
  // An editor holding unsaved text keeps everything that would replace or hide it switched off
  const [dirty, setDirty] = useState(false)
  const stripBox = useRef<HTMLDivElement>(null)
  const stripLength = useStripLength(stripBox)
  const now = new Date()

  const list = useMemo(() => reports.data ?? [], [reports.data])
  const byLesson = useMemo(() => new Map(list.map((report) => [report.event_id, report])), [list])

  // Past lessons, the latest first; the strip shows the last few, oldest on the left. Worked out on
  // every render, so a lesson that has just begun joins in without a reload
  const past = (lessons.data ?? []).filter((row) => row.events && new Date(row.events.event_date).getTime() <= now.getTime() && counts(row))
  // Before reports began, a lesson without one is not missing anything
  const tracked = past.filter((row) => byLesson.has(row.events!.id) || new Date(row.events!.event_date) >= REPORTS_START)
  const strip = tracked.slice(0, stripLength).reverse()
  const open = tracked.find((row) => canReportSeat(row.status) && !byLesson.has(row.events!.id))

  // The week themes of the reports' lessons, for their footnote
  const weeks = list.map((report) => weekKey(new Date(report.lesson.event_date))).sort()
  const from = weeks[0] ?? ''
  const to = weeks[weeks.length - 1] ?? ''
  const themes = useQuery({ queryKey: keys.themes(from, to), queryFn: () => themesBetween(from, to), enabled: Boolean(from) })

  const tally = { great: 0, good: 0, hard: 0 } as Record<ReportMood, number>
  let absent = 0
  let missing = 0
  for (const row of strip) {
    const report = byLesson.get(row.events!.id)
    if (report) tally[report.mood] += 1
    else if (row.status === 'no_show') absent += 1
    else if (canReportSeat(row.status)) missing += 1
  }
  const moodParts = REPORT_MOODS.filter((mood) => tally[mood] > 0).map((mood) => fmt(t.reports.child.counts[mood], { count: tally[mood] }))
  const extras = [absent > 0 ? plural(t.reports.child.absent, absent) : null, missing > 0 ? plural(t.reports.child.missing, missing) : null].filter(
    (part): part is string => Boolean(part)
  )
  const first = moodParts.length > 0 ? moodParts.join(', ') : extras.shift()
  const summary = strip.length > 0 && first ? [plural(t.reports.child.summary, strip.length, { parts: first }), ...extras].join(' · ') : null

  const lessonOf = (row: ChildLesson): ReportLesson => row.events!
  const startNew = (lesson: ReportLesson) => {
    setEditing({ kind: 'new', lesson })
  }

  // The saved report shows at once; the refetch the editor asked for confirms it
  const remember = (saved: ChildReport, lesson: ReportLesson) =>
    client.setQueryData<ChildReportWithLesson[]>(keys.reports('child', registration.id), (rows) => {
      const rest = (rows ?? []).filter((row) => row.id !== saved.id)
      return [...rest, { ...saved, lesson }].sort((a, b) => new Date(b.lesson.event_date).getTime() - new Date(a.lesson.event_date).getTime())
    })

  const lessonLine = (lesson: ReportLesson) => (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[0.84375rem] text-ink-3">
      <LessonShape type={lesson.event_type} />
      <span className="truncate">
        {title(lesson)} · {date(lesson.event_date, { hour: '2-digit', minute: '2-digit' })}
      </span>
    </span>
  )
  const lessonDay = (lesson: ReportLesson) => date(lesson.event_date, { weekday: 'long', day: 'numeric', month: 'long' })

  // Keyed by what it writes, so another lesson never inherits the text typed for this one
  const editor = (lesson: ReportLesson, report?: ChildReport) => (
    <ReportEditor
      key={report?.id ?? `new-${lesson.id}`}
      onDirtyChange={setDirty}
      idBase={`child-report-${lesson.id}`}
      eventId={lesson.id}
      registrationId={registration.id}
      childName={registration.student_name}
      lessonDate={lesson.event_date}
      report={report}
      heading={
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-[0.9375rem] leading-[1.3125rem] font-semibold first-letter:uppercase">{lessonDay(lesson)}</h3>
          {lessonLine(lesson)}
        </div>
      }
      onSaved={(saved) => {
        remember(saved, lesson)
        setEditing(null)
      }}
      onClose={() => setEditing(null)}
    />
  )

  const shown = expanded ? list : list.slice(0, FIRST)
  const older = list.length - FIRST

  return (
    <Card className={className}>
      {/* The summary stays under the title on a phone too, with the button after them */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 pt-[1.125rem] pb-3 sm:px-[1.375rem]">
        <div className="min-w-0 flex-[1_1_14rem]">
          <h2 className="text-[1.1875rem] leading-[1.5625rem] font-semibold tracking-[-0.015em]">{t.reports.title}</h2>
          {summary && <p className="mt-0.5 text-[0.84375rem] text-ink-3 text-pretty">{summary}</p>}
        </div>
        {open && editing?.kind !== 'new' && (
          <Button
            size="sm"
            variant="secondary"
            icon={<NotePencilIcon aria-hidden className="size-[1.0625rem] text-accent-ink" />}
            aria-label={fmt(t.reports.writeLabel, { name: registration.student_name })}
            onPress={() => startNew(lessonOf(open))}
            isDisabled={dirty}
            className="shrink-0 max-lg:h-10"
          >
            {t.reports.write}
          </Button>
        )}
      </div>

      {/* Always there, so the strip's width can be measured before it has lessons to show */}
      <div ref={stripBox} className="mx-4 sm:mx-[1.375rem]">
        {strip.length > 0 && (
          <ol aria-label={plural(t.reports.child.strip, strip.length)} className="flex flex-wrap gap-1.5 border-b border-line pt-1 pb-4">
            {strip.map((row) => {
              const lesson = lessonOf(row)
              const report = byLesson.get(lesson.id)
              const today = isSameDay(new Date(lesson.event_date), now)
              const day = date(lesson.event_date, { day: 'numeric', month: 'long' })
              const label = today ? t.common.today : date(lesson.event_date, { day: 'numeric', month: 'short' })
              const writable = !report && canReportSeat(row.status)
              const state = report ? t.reports.moods[report.mood] : row.status === 'no_show' ? t.reports.child.absentState : t.reports.child.noReportState
              const circle = 'grid size-9 place-items-center rounded-full'
              return (
                <li key={row.id} className="flex min-w-[3.25rem] flex-col items-center gap-1.5 px-0.5">
                  {writable ? (
                    <button
                      type="button"
                      aria-label={fmt(t.reports.child.stripWrite, { date: day })}
                      onClick={() => startNew(lesson)}
                      disabled={dirty}
                      className={cx(
                        circle,
                        'border-[1.5px] border-dashed border-line-strong text-ink-3 outline-none',
                        'transition-[background-color,color] duration-150 enabled:hover:bg-hover enabled:hover:text-accent-ink focus-visible:ring-2 focus-visible:ring-focus',
                        'disabled:cursor-not-allowed disabled:opacity-45'
                      )}
                    >
                      <NotePencilIcon aria-hidden className="size-4" />
                    </button>
                  ) : (
                    <span
                      role="img"
                      aria-label={fmt(t.reports.child.stripItem, { date: day, state })}
                      className={cx(circle, report ? cx(MOOD_TONE[report.mood].wash, MOOD_TONE[report.mood].icon) : 'bg-negative-wash text-negative')}
                    >
                      {report ? <MoodFace mood={report.mood} className="size-[1.375rem]" /> : <XIcon aria-hidden weight="bold" className="size-4" />}
                    </span>
                  )}
                  <span className={cx('text-[0.8125rem] leading-4 whitespace-nowrap', today ? 'font-semibold text-ink-2' : 'text-ink-3')}>{label}</span>
                </li>
              )
            })}
          </ol>
        )}
      </div>

      {reports.isPending ? (
        <div aria-busy className="flex flex-col gap-3 px-4 py-4 sm:px-[1.375rem]">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-12" />
        </div>
      ) : reports.isError ? (
        <div className="px-4 py-4 sm:px-[1.375rem]">
          <LoadError message={t.reports.loadFailed} retryLabel={t.common.retry} onRetry={() => void reports.refetch()} />
        </div>
      ) : (
        <div className="px-4 sm:px-[1.375rem]">
          {/* No line of its own: a report under it brings its top line, and with none there is nothing to part */}
          {editing?.kind === 'new' && <div className="py-4">{editor(editing.lesson)}</div>}

          {list.length === 0 && editing?.kind !== 'new' ? (
            <div className="py-4">
              <p className="text-[0.9375rem] font-medium">{t.reports.none}</p>
              <p className="mt-0.5 text-[0.84375rem] text-ink-3 text-pretty">{past.length > 0 ? t.reports.child.emptyBody : t.reports.child.noLessonYet}</p>
            </div>
          ) : (
            shown.map((report) => (
              <article key={report.id} className="flex flex-col gap-2 border-t border-line py-4 first:border-t-0">
                {editing?.kind === 'edit' && editing.reportId === report.id ? (
                  editor(report.lesson, report)
                ) : (
                  <>
                    {/* "Düzenle" keeps the top right however narrow the column; the lesson facts wrap beside it */}
                    <div className="flex items-start gap-2">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                        <MoodChip mood={report.mood} />
                        <h3 className="text-[0.9375rem] leading-[1.3125rem] font-semibold first-letter:uppercase">{lessonDay(report.lesson)}</h3>
                        {lessonLine(report.lesson)}
                      </div>
                      {canEdit(report) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={fmt(t.reports.editLabel, { name: registration.student_name })}
                          onPress={() => setEditing({ kind: 'edit', reportId: report.id })}
                          isDisabled={dirty}
                          className="-mt-0.5 -mr-2 shrink-0"
                        >
                          {t.reports.edit}
                        </Button>
                      )}
                    </div>
                    {report.note && <p className="max-w-[68ch] text-[0.9375rem] leading-[1.4375rem] whitespace-pre-line text-pretty">{report.note}</p>}
                    <p className="text-[0.84375rem] text-ink-3">{meta(report, themes.data?.[weekKey(new Date(report.lesson.event_date))])}</p>
                  </>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {!reports.isPending && older > 0 && (
        <div className="flex justify-center border-t border-line px-4 py-3 sm:px-[1.375rem]">
          <Button size="sm" variant="quiet" onPress={() => setExpanded((value) => !value)} isDisabled={dirty}>
            {expanded ? t.common.showLess : plural(t.reports.child.showOlder, older)}
          </Button>
        </div>
      )}
      {!reports.isPending && older <= 0 && <div aria-hidden className="h-2" />}
    </Card>
  )
}
