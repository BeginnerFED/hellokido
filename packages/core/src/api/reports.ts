import { holdsSeat } from '../rules/attendance.js'
import { db, fetchAll, unwrap, type Row } from './db'

// Reports on how a lesson went for one child (child_reports), written in the panel after the lesson.
// One per child per lesson; never sent to parents. Every panel account reads and writes them; the
// author changes their own and admins change or delete any. The database enforces those rights and
// the one report per seat; which seats take a report (a lesson that has begun, a child who was not
// absent) is the app's rule, below.

export type ReportMood = 'great' | 'good' | 'hard'
export const REPORT_MOODS: ReportMood[] = ['great', 'good', 'hard']
/** The day reports began. A lesson before it without a report is not missing one. */
export const REPORTS_START = new Date('2026-11-04T00:00:00+03:00')

/** The longest note the database accepts. */
export const REPORT_NOTE_LIMIT = 2000

export type ChildReport = Omit<Row<'child_reports'>, 'mood'> & { mood: ReportMood }

/** The lesson facts a report is shown with. */
export type ReportLesson = { id: string; event_date: string; event_type: string; age_group: string; custom_description: string | null }

export type ChildReportWithLesson = ChildReport & { lesson: ReportLesson }

export type RecentReport = ChildReportWithLesson & {
  childName: string
  childActive: boolean
  /** Seats in the report's lesson that a report can be written for. */
  lessonReportable: number
}

/** Why a report could not be saved: someone else wrote this child's report first, or it is gone (or not yours). */
export class ReportError extends Error {
  constructor(public code: 'exists' | 'not_found') {
    super(code)
    this.name = 'ReportError'
  }
}

const LESSON_FIELDS = 'id, event_date, event_type, age_group, custom_description'

/** A report is written for a child who came, or whose attendance is still open; not for an absence. */
export const canReportSeat = (status: string) => holdsSeat(status)

/** A lesson takes reports once it has started. */
export const lessonTakesReports = (eventDate: string | Date, now = new Date()) => new Date(eventDate).getTime() <= now.getTime()

/**
 * "esra.bilge@hellokido.com" → "Esra Bilge": the writer's name as far as the address tells it,
 * capitalised the way the panel's language does it ("irem" is "İrem" in Turkish, "Irina" in English).
 */
export function reportAuthorName(email: string | null | undefined, locale = 'tr') {
  const local = (email ?? '').split('@')[0] ?? ''
  const words = local.split(/[._\-+]+/).filter(Boolean)
  return words.map((word) => word.charAt(0).toLocaleUpperCase(locale) + word.slice(1)).join(' ')
}

const asReport = <T extends { mood: string }>(row: T) => row as T & { mood: ReportMood }

const byLessonNewestFirst = (a: { lesson: ReportLesson }, b: { lesson: ReportLesson }) =>
  new Date(b.lesson.event_date).getTime() - new Date(a.lesson.event_date).getTime()

/** The reports of one lesson, keyed by child. */
export async function reportsForLesson(eventId: string): Promise<Map<string, ChildReport>> {
  const rows = unwrap(await db.from('child_reports').select('*').eq('event_id', eventId)) ?? []
  return new Map(rows.map((row) => [row.registration_id, asReport(row)]))
}

/** Every report on one child with its lesson, the latest lesson first. */
export async function reportsForChild(registrationId: string): Promise<ChildReportWithLesson[]> {
  const rows =
    unwrap(
      await db
        .from('child_reports')
        .select(`*, events(${LESSON_FIELDS})`)
        .eq('registration_id', registrationId)
        .order('created_at', { ascending: false })
        .limit(1000)
    ) ?? []
  return rows
    .filter((row) => row.events)
    .map(({ events, ...row }) => ({ ...asReport(row), lesson: events as ReportLesson }))
    .sort(byLessonNewestFirst)
}

/**
 * The latest reports by lesson, however old, for the admin's Today page: with the child's name and
 * how many seats of that lesson can take a report. Staff cannot read the children's table, so this
 * is admins only.
 */
export async function recentReports(limit = 60): Promise<RecentReport[]> {
  const rows =
    unwrap(
      await db
        .from('child_reports')
        .select(`*, registrations(student_name, is_active), events!inner(${LESSON_FIELDS}, event_participants(status))`)
        // The latest lesson first, whenever its reports were written
        .order('events(event_date)', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit)
    ) ?? []
  type Embedded = { events: ReportLesson & { event_participants: { status: string }[] }; registrations: { student_name: string; is_active: boolean | null } | null }
  return (rows as unknown as (ChildReport & Embedded)[])
    .filter((row) => row.registrations)
    .map(({ events, registrations, ...row }) => {
      const { event_participants: seats, ...lesson } = events
      return {
        ...asReport(row),
        lesson,
        childName: registrations!.student_name,
        childActive: registrations!.is_active === true,
        lessonReportable: seats.filter((seat) => canReportSeat(seat.status)).length
      }
    })
}

/** A report on the Reports page: its lesson, and how many of that lesson's seats take one and have one. */
export type ListedReport = ChildReportWithLesson & { lessonReportable: number; lessonWritten: number }

export type ReportFilter = {
  /** Only these children's reports (a name search); none given means every child. */
  registrationIds?: string[]
  hardOnly?: boolean
}

/**
 * Every report, the latest lesson first, a page at a time, for the Reports page. Names are not
 * read here: staff cannot read the children's table, so the page takes them from its children list.
 */
export async function listReports(filter: ReportFilter, offset: number, limit: number): Promise<{ rows: ListedReport[]; total: number }> {
  let query = db
    .from('child_reports')
    .select(`*, events!inner(${LESSON_FIELDS}, event_participants(status), child_reports(count))`, { count: 'exact' })
  if (filter.registrationIds) query = query.in('registration_id', filter.registrationIds)
  if (filter.hardOnly) query = query.eq('mood', 'hard')
  const result = await query
    .order('events(event_date)', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(offset, offset + limit - 1)
  type Embedded = { events: ReportLesson & { event_participants: { status: string }[]; child_reports: { count: number }[] } }
  const rows = (unwrap(result) ?? []) as unknown as (ChildReport & Embedded)[]
  return {
    total: result.count ?? rows.length,
    rows: rows.map(({ events, ...row }) => {
      const { event_participants: seats, child_reports: written, ...lesson } = events
      return {
        ...asReport(row),
        lesson,
        lessonReportable: seats.filter((seat) => canReportSeat(seat.status)).length,
        lessonWritten: written[0]?.count ?? 0
      }
    })
  }
}

/** How many reports there are, and how many say the child had a hard time. */
export async function countReports(registrationIds?: string[]): Promise<{ all: number; hard: number }> {
  const count = (hardOnly: boolean) => {
    let query = db.from('child_reports').select('id', { count: 'exact', head: true })
    if (registrationIds) query = query.in('registration_id', registrationIds)
    if (hardOnly) query = query.eq('mood', 'hard')
    return query
  }
  const [all, hard] = await Promise.all([count(false), count(true)])
  if (all.error) throw all.error
  if (hard.error) throw hard.error
  return { all: all.count ?? 0, hard: hard.count ?? 0 }
}

/** The children who have at least one report, each once (a name search looks among them only). */
export async function reportedChildren(): Promise<string[]> {
  const rows = await fetchAll<{ registration_id: string }>(() => db.from('child_reports').select('registration_id').order('id'))
  return [...new Set(rows.map((row) => row.registration_id))]
}

/** Blank notes are stored as none. */
const cleanNote = (note: string) => note.trim().slice(0, REPORT_NOTE_LIMIT) || null

/** Writes a new report, or changes an existing one (by id): only the mood and the note can change. */
export async function saveReport(input: { id?: string; eventId: string; registrationId: string; mood: ReportMood; note: string }): Promise<ChildReport> {
  const note = cleanNote(input.note)
  if (input.id) {
    const result = await db.from('child_reports').update({ mood: input.mood, note }).eq('id', input.id).select('*')
    const row = unwrap(result)?.[0]
    if (!row) throw new ReportError('not_found')
    return asReport(row)
  }
  const result = await db
    .from('child_reports')
    .insert({ event_id: input.eventId, registration_id: input.registrationId, mood: input.mood, note })
    .select('*')
  const code = (result.error as { code?: string } | null)?.code
  if (code === '23505') throw new ReportError('exists')
  // The child is no longer in that lesson
  if (code === '23503') throw new ReportError('not_found')
  const row = unwrap(result)?.[0]
  if (!row) throw new ReportError('not_found')
  return asReport(row)
}

/** Deletes a report (admins only). */
export async function deleteReport(id: string) {
  const result = await db.from('child_reports').delete().eq('id', id).select('id')
  if (!unwrap(result)?.length) throw new ReportError('not_found')
}
