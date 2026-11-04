import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckIcon, NotePencilIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { canReportSeat, lessonTakesReports, reportAuthorName, type ChildReport } from '@hellokido/core/api'
import { keys, useLessonReports } from '../../data/queries'
import { useI18n } from '../../providers/I18n'
import { Button, IconButton } from '../../ui/Button'
import { cx } from '../../ui/cx'
import { MoodChip, ReportEditor, useReportAccess } from './ReportBits'

/** A child in a lesson sheet, as far as reports go. `isSeat`: saved in the lesson (a child added in the form is not yet). */
export type ReportSeat = { id: string; name: string; status: string; isSeat: boolean }

type Lesson = { id: string; event_date: string }

/**
 * The reports of a lesson sheet: which children get a report line (those who came or whose
 * attendance is open, and anyone who already has a report), how many are written, whose editor is
 * open, and who comes next.
 */
export function useLessonReportsState(lesson: Lesson | undefined, seats: ReportSeat[], enabled = true) {
  const takes = Boolean(lesson) && enabled && lessonTakesReports(lesson!.event_date)
  const query = useLessonReports(lesson?.id, takes)
  const client = useQueryClient()
  const [openId, setOpenId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const reports = useMemo(() => query.data ?? new Map<string, ChildReport>(), [query.data])

  // The open editor stays even if its child's attendance changes meanwhile, so nothing typed is lost
  const shown = takes ? seats.filter((seat) => seat.isSeat && (reports.has(seat.id) || canReportSeat(seat.status) || seat.id === openId)) : []
  const done = shown.filter((seat) => reports.has(seat.id)).length
  // In the sheet's order, after the given child and round again; never the child just written
  const nextAfter = (id: string) => {
    const start = shown.findIndex((seat) => seat.id === id)
    for (let step = 1; step < shown.length; step += 1) {
      const seat = shown[(start + step) % shown.length]
      if (seat.id !== id && !reports.has(seat.id) && canReportSeat(seat.status)) return seat
    }
    return undefined
  }

  // The saved report shows at once; the refetch the editor asked for confirms it
  const remember = (report: ChildReport) => {
    if (!lesson) return
    client.setQueryData<Map<string, ChildReport>>(keys.reports('lesson', lesson.id), (map) => new Map(map ?? []).set(report.registration_id, report))
  }

  return {
    takes,
    lesson,
    query,
    reports,
    shown: new Set(shown.map((seat) => seat.id)),
    total: shown.length,
    done,
    openId,
    setOpenId,
    nextAfter,
    dirty,
    setDirty,
    remember
  }
}

export type LessonReportsState = ReturnType<typeof useLessonReportsState>

/** "Rapor 3/5" with a bead per report, or "Raporların hepsi yazıldı" in green once all are written. */
export function ReportProgress({ state }: { state: LessonReportsState }) {
  const { t, fmt } = useI18n()
  const { done, total } = state
  if (total === 0) return null
  const complete = done === total
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {complete ? (
        <span className="inline-flex items-center gap-1 text-[0.84375rem] font-semibold text-green-ink">
          <CheckIcon aria-hidden weight="bold" className="size-3.5" />
          {t.reports.allDone}
        </span>
      ) : (
        <span className="text-[0.84375rem] font-medium whitespace-nowrap text-ink-3 tabular">{fmt(t.reports.progress, { done, total })}</span>
      )}
      <span aria-hidden className="flex gap-1 max-sm:hidden">
        {Array.from({ length: total }, (_, index) => (
          <span key={index} className={cx('h-2 w-4 rounded-full', index < done ? (complete ? 'bg-green' : 'bg-sky') : 'bg-line-strong/60')} />
        ))}
      </span>
    </span>
  )
}

/**
 * The children of a lesson that takes reports: a felt tile each, the child on top and their report
 * (or the button to write it, or the editor) underneath.
 */
export function ReportTiles<T extends { id: string; name: string }>({
  rows,
  state,
  renderRow,
  after
}: {
  rows: T[]
  state: LessonReportsState
  renderRow: (row: T) => ReactNode
  /** Under the tiles, before the note on who sees reports (the admin's "add children"). */
  after?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="on-felt rounded-[1.375rem] bg-felt py-3 pr-2.5 pl-3.5">
            <div className="flex items-center gap-3">{renderRow(row)}</div>
            {state.shown.has(row.id) && <SeatReport row={row} state={state} />}
          </li>
        ))}
      </ul>
      {after}
      <p className="px-0.5 text-[0.8125rem] text-ink-3 text-pretty">{t.reports.private}</p>
    </div>
  )
}

function SeatReport({ row, state }: { row: { id: string; name: string }; state: LessonReportsState }) {
  const { t, fmt, tag } = useI18n()
  const { canEdit } = useReportAccess()
  const report = state.reports.get(row.id)
  const isOpen = state.openId === row.id
  const next = isOpen ? state.nextAfter(row.id) : undefined
  // Another child's editor holding unsaved text keeps the rest closed, so nothing typed is lost
  const blocked = state.dirty && state.openId !== null && !isOpen
  const actionRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)

  // When the editor closes, the keyboard goes back to the button that opened it
  useEffect(() => {
    if (wasOpen.current && !isOpen && (document.activeElement === document.body || document.activeElement === null)) actionRef.current?.focus()
    wasOpen.current = isOpen
  }, [isOpen])

  const lesson = state.lesson!
  return (
    <div className="mt-3 border-t border-line pt-3 pr-1">
      {isOpen ? (
        <ReportEditor
          idBase={`report-${row.id}`}
          eventId={lesson.id}
          registrationId={row.id}
          childName={row.name}
          lessonDate={lesson.event_date}
          report={report}
          nextName={next?.name.split(' ')[0]}
          onDirtyChange={state.setDirty}
          onClose={() => state.setOpenId(null)}
          onSaved={(saved, goNext) => {
            state.remember(saved)
            state.setOpenId(goNext && next ? next.id : null)
          }}
        />
      ) : report ? (
        <div className="flex min-h-9 items-center gap-2.5">
          <MoodChip mood={report.mood} />
          <span className="min-w-0 flex-1 truncate text-[0.875rem] text-ink-2" title={report.note ?? undefined}>
            {report.note || t.reports.noNote}
          </span>
          {canEdit(report) ? (
            <IconButton
              ref={actionRef}
              size="sm"
              variant="secondary"
              label={fmt(t.reports.editLabel, { name: row.name })}
              onPress={() => state.setOpenId(row.id)}
              isDisabled={blocked}
              className="size-9!"
            >
              <PencilSimpleIcon aria-hidden className="size-4" />
            </IconButton>
          ) : (
            <span className="shrink-0 text-[0.8125rem] text-ink-3">{fmt(t.reports.byOther, { name: reportAuthorName(report.author_email, tag) })}</span>
          )}
        </div>
      ) : (
        <div className="flex min-h-9 items-center gap-2.5">
          <span className="min-w-0 flex-1 text-[0.84375rem] text-ink-3">{t.reports.none}</span>
          <Button
            ref={actionRef}
            size="sm"
            variant="secondary"
            aria-label={fmt(t.reports.writeLabel, { name: row.name })}
            icon={<NotePencilIcon aria-hidden className="size-[1.0625rem] text-accent-ink" />}
            onPress={() => state.setOpenId(row.id)}
            isDisabled={blocked}
            className="h-9"
          >
            {t.reports.write}
          </Button>
        </div>
      )}
    </div>
  )
}
