import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import { TrashIcon } from '@phosphor-icons/react'
import { isSameDay, subDays } from 'date-fns'
import {
  deleteReport,
  REPORT_MOODS,
  REPORT_NOTE_LIMIT,
  ReportError,
  reportAuthorName,
  saveReport,
  type ChildReport,
  type ReportMood
} from '@hellokido/core/api'
import { useRefresh } from '../../data/queries'
import { useAuth } from '../../providers/Auth'
import { useI18n, type I18n } from '../../providers/I18n'
import { useToast } from '../../providers/Toasts'
import { Button, IconButton } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { TextArea, fieldLabelClass } from '../../ui/Field'
import { cx } from '../../ui/cx'

/** The mouth says it all: a laugh, a smile, a wavy line. */
const MOUTHS: Record<ReportMood, string> = {
  great: 'M8 13.5h8a4 4 0 0 1-8 0Z',
  good: 'M8.5 14.5a4 4 0 0 0 7 0',
  hard: 'M8.5 15.5q1.75-1.6 3.5 0t3.5 0'
}

/**
 * Green for a great lesson, sky for a good one, a calm grey for a hard one. Never amber (that means
 * a job for the admin) and never red (that means an absence).
 */
export const MOOD_TONE: Record<ReportMood, { wash: string; ink: string; icon: string; ring: string }> = {
  great: { wash: 'bg-positive-wash', ink: 'text-green-ink', icon: 'text-green', ring: 'shadow-[inset_0_0_0_2px_var(--green)]' },
  good: { wash: 'bg-sky-felt', ink: 'text-accent-ink', icon: 'text-sky', ring: 'shadow-[inset_0_0_0_2px_var(--sky)]' },
  hard: { wash: 'bg-track', ink: 'text-ink-2', icon: 'text-ink-3', ring: 'shadow-[inset_0_0_0_2px_var(--ink-3)]' }
}

export function MoodFace({ mood, className }: { mood: ReportMood; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <path d={MOUTHS[mood]} />
    </svg>
  )
}

/** The mood as a chip: its face and its word on its wash. */
export function MoodChip({ mood, size = 'md', className }: { mood: ReportMood; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useI18n()
  const tone = MOOD_TONE[mood]
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-[0.3125rem] rounded-full font-semibold whitespace-nowrap',
        size === 'sm' ? 'h-6 pr-[0.5625rem] pl-[0.3125rem] text-[0.8125rem]' : 'h-7 pr-2.5 pl-1.5 text-[0.84375rem]',
        tone.wash,
        tone.ink,
        className
      )}
    >
      <MoodFace mood={mood} className={cx(size === 'sm' ? 'size-4' : 'size-[1.125rem]', tone.icon)} />
      {t.reports.moods[mood]}
    </span>
  )
}

/** Who may change a report: its author, and admins (who may also delete it). The database says the same. */
export function useReportAccess() {
  const { user, role } = useAuth()
  const isAdmin = role === 'admin'
  return {
    isAdmin,
    canEdit: (report: Pick<ChildReport, 'author_id'>) => isAdmin || (Boolean(user?.id) && report.author_id === user?.id)
  }
}

/** "bugün 10:37", "dün 18:02", "2 Kasım, 10:40" */
export function writtenWhen(i18n: Pick<I18n, 't' | 'fmt' | 'date'>, iso: string, now = new Date()) {
  const { t, fmt, date } = i18n
  const time = date(iso, { hour: '2-digit', minute: '2-digit' })
  if (isSameDay(new Date(iso), now)) return fmt(t.reports.todayAt, { time })
  if (isSameDay(new Date(iso), subDays(now, 1))) return fmt(t.reports.yesterdayAt, { time })
  return fmt(t.reports.dateAt, { date: date(iso, { day: 'numeric', month: 'long' }), time })
}

/** "Esra Bilge · bugün 10:37 · Tema: Sonbahar yaprakları" */
export function useReportMeta() {
  const i18n = useI18n()
  return (report: Pick<ChildReport, 'author_email' | 'created_at'>, theme?: string | null) =>
    [reportAuthorName(report.author_email, i18n.tag), writtenWhen(i18n, report.created_at), theme ? i18n.fmt(i18n.t.reports.theme, { theme }) : null]
      .filter(Boolean)
      .join(' · ')
}

/** Three tiles, one face each; the chosen one takes its mood's wash and a ring. */
function MoodPicker({
  value,
  onChange,
  labelId,
  autoFocus
}: {
  value: ReportMood | null
  onChange: (mood: ReportMood) => void
  labelId: string
  autoFocus?: boolean
}) {
  const { t } = useI18n()
  return (
    <ToggleButtonGroup
      aria-labelledby={labelId}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={value ? [value] : []}
      onSelectionChange={(keys) => {
        const next = [...keys][0]
        if (next != null) onChange(next as ReportMood)
      }}
      className="@container grid grid-cols-3 gap-2"
    >
      {REPORT_MOODS.map((mood, index) => {
        const tone = MOOD_TONE[mood]
        return (
          <ToggleButton
            key={mood}
            id={mood}
            autoFocus={autoFocus && index === 0}
            className={({ isSelected }) =>
              cx(
                'flex h-[2.875rem] min-w-0 items-center justify-center gap-[0.4375rem] rounded-control px-2 text-[0.9375rem] outline-none',
                // Narrow (a phone, a side column) stacks the face over the word, so the longer words (Struggled, Було важко) fit
                '@max-[26rem]:h-[3.875rem] @max-[26rem]:flex-col @max-[26rem]:gap-1 @max-[26rem]:text-[0.875rem]',
                'transition-[background-color,color,box-shadow,scale] duration-150 data-pressed:scale-[0.98]',
                'data-focus-visible:ring-2 data-focus-visible:ring-focus data-focus-visible:ring-offset-2 data-focus-visible:ring-offset-felt',
                isSelected
                  ? cx('font-semibold', tone.wash, tone.ink, tone.ring)
                  : 'bg-piece font-medium text-ink shadow-lift data-hovered:bg-[color-mix(in_oklab,var(--piece)_94%,var(--ink))] dark:shadow-none'
              )
            }
          >
            <MoodFace mood={mood} className={cx('size-5 shrink-0', tone.icon)} />
            <span className="truncate">{t.reports.moods[mood]}</span>
          </ToggleButton>
        )
      })}
    </ToggleButtonGroup>
  )
}

export type EditorProps = {
  /** Unique within the page, for the field ids. */
  idBase: string
  eventId: string
  registrationId: string
  childName: string
  /** When the lesson was, for the delete question. */
  lessonDate: string
  /** The report being changed; none for a new one. */
  report?: ChildReport
  /** The next child without a report, for "Kaydet, sıradaki". */
  nextName?: string
  /** What the report is about, above the fields (the lesson, on a child's page). */
  heading?: ReactNode
  onSaved: (report: ChildReport, goNext: boolean) => void
  onClose: () => void
  onDirtyChange?: (dirty: boolean) => void
}

/**
 * Writing or changing one report: how it went (required) and a note (optional). Saved on its own,
 * not with the form around it. An admin can delete an existing report from here.
 */
export function ReportEditor({ idBase, eventId, registrationId, childName, lessonDate, report, nextName, heading, onSaved, onClose, onDirtyChange }: EditorProps) {
  const i18n = useI18n()
  const { t, fmt, date } = i18n
  const toast = useToast()
  const refresh = useRefresh()
  const { isAdmin } = useReportAccess()
  const [mood, setMood] = useState<ReportMood | null>(report ? report.mood : null)
  const [note, setNote] = useState(report?.note ?? '')
  const [busy, setBusy] = useState<'save' | 'next' | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const moodLabel = `${idBase}-mood`

  const dirty = mood !== (report ? report.mood : null) || note.trim() !== (report?.note ?? '').trim()
  const dirtyRef = useRef(onDirtyChange)
  dirtyRef.current = onDirtyChange
  useEffect(() => dirtyRef.current?.(dirty), [dirty])
  // Closing the editor by any path leaves nothing unsaved behind
  useEffect(() => () => dirtyRef.current?.(false), [])

  const save = async (goNext: boolean) => {
    if (!mood || busy) return
    setBusy(goNext ? 'next' : 'save')
    try {
      const saved = await saveReport({ id: report?.id, eventId, registrationId, mood, note })
      toast({ tone: 'success', title: t.reports.saved })
      void refresh.reports()
      onSaved(saved, goNext)
    } catch (error) {
      if (error instanceof ReportError) {
        toast({ tone: 'warning', title: error.code === 'exists' ? t.reports.exists : t.reports.gone })
        void refresh.reports()
        // What stands now is someone else's report, or none: the editor closes on it rather than write over it
        onClose()
      } else {
        toast({ tone: 'error', title: t.reports.saveFailed })
      }
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    if (!report) return
    setDeleting(true)
    try {
      await deleteReport(report.id)
      toast({ tone: 'success', title: t.reports.deleted })
      setAskDelete(false)
      void refresh.reports()
      onClose()
    } catch (error) {
      if (error instanceof ReportError) {
        setAskDelete(false)
        toast({ tone: 'warning', title: t.reports.gone })
        void refresh.reports()
        onClose()
      } else {
        toast({ tone: 'error', title: t.reports.deleteFailed })
      }
    } finally {
      setDeleting(false)
    }
  }

  const canSave = mood !== null && (dirty || !report)

  return (
    <div className="flex flex-col gap-3.5">
      {heading}
      <div className="flex flex-col gap-2">
        <span id={moodLabel} className={fieldLabelClass}>
          {t.reports.how}
        </span>
        <MoodPicker value={mood} onChange={setMood} labelId={moodLabel} autoFocus />
      </div>
      <TextArea
        label={t.reports.note}
        value={note}
        onChange={setNote}
        placeholder={t.reports.notePlaceholder}
        rows={3}
        maxLength={REPORT_NOTE_LIMIT}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onPress={onClose} isDisabled={Boolean(busy)} className="-ml-2">
          {t.common.cancel}
        </Button>
        {report && isAdmin && (
          <IconButton label={t.reports.delete} variant="danger-soft" onPress={() => setAskDelete(true)} isDisabled={Boolean(busy)}>
            <TrashIcon aria-hidden className="size-[1.125rem]" />
          </IconButton>
        )}
        <span className="flex-1" />
        {nextName ? (
          <>
            <Button variant="secondary" aria-label={t.reports.saveLabel} onPress={() => void save(false)} isDisabled={!canSave || busy === 'next'} isPending={busy === 'save'}>
              {t.reports.save}
            </Button>
            <Button variant="primary" onPress={() => void save(true)} isDisabled={!canSave || busy === 'save'} isPending={busy === 'next'} className="max-sm:flex-1">
              {fmt(t.reports.saveNext, { name: nextName })}
            </Button>
          </>
        ) : (
          <Button variant="primary" aria-label={t.reports.saveLabel} onPress={() => void save(false)} isDisabled={!canSave} isPending={busy === 'save'}>
            {t.reports.save}
          </Button>
        )}
      </div>
      {!mood && <p className="-mt-1.5 text-[0.84375rem] text-ink-3 text-pretty">{t.reports.pickFirst}</p>}

      {report && isAdmin && (
        <ConfirmDialog
          isOpen={askDelete}
          onOpenChange={setAskDelete}
          title={t.reports.deleteTitle}
          body={fmt(t.reports.deleteBody, { name: childName, date: date(lessonDate, { day: 'numeric', month: 'long' }) })}
          confirmLabel={t.reports.delete}
          tone="danger"
          isPending={deleting}
          onConfirm={() => void remove()}
        />
      )}
    </div>
  )
}
