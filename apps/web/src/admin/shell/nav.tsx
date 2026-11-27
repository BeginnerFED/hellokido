import type { Icon } from '@phosphor-icons/react'
import {
  CalendarDotsIcon,
  ClipboardTextIcon,
  GearSixIcon,
  HourglassIcon,
  HouseIcon,
  NotePencilIcon,
  UsersThreeIcon,
  WalletIcon
} from '@phosphor-icons/react'
import type { Messages } from '@hellokido/core/i18n'

/** `staff`: also shown to staff accounts (children, lessons and the calendar, without money). */
export type NavItem = { to: string; label: (t: Messages) => string; icon: Icon; match: (path: string) => boolean; staff?: boolean }

export const NAV: NavItem[] = [
  { to: '/', label: (t) => t.shell.nav.today, icon: HouseIcon, match: (p) => p === '/' },
  { to: '/calendar', label: (t) => t.shell.nav.calendar, icon: CalendarDotsIcon, match: (p) => p.startsWith('/calendar'), staff: true },
  { to: '/children', label: (t) => t.shell.nav.children, icon: UsersThreeIcon, match: (p) => p.startsWith('/children'), staff: true },
  { to: '/reports', label: (t) => t.shell.nav.reports, icon: ClipboardTextIcon, match: (p) => p.startsWith('/reports'), staff: true },
  { to: '/finance', label: (t) => t.shell.nav.finance, icon: WalletIcon, match: (p) => p.startsWith('/finance') },
  { to: '/waitlist', label: (t) => t.shell.nav.waitlist, icon: HourglassIcon, match: (p) => p.startsWith('/waitlist') },
  { to: '/notes', label: (t) => t.shell.nav.notes, icon: NotePencilIcon, match: (p) => p.startsWith('/notes') }
]

export const SETTINGS_NAV: NavItem = {
  to: '/settings',
  label: (t) => t.shell.nav.settings,
  icon: GearSixIcon,
  match: (p) => p.startsWith('/settings')
}

/** The places an account may open; staff have no Today (its work and payments are the admin's) and no settings. */
export const navFor = (staff: boolean) => (staff ? NAV.filter((item) => item.staff) : NAV)
export const settingsFor = (staff: boolean) => (staff ? null : SETTINGS_NAV)

/** The admin's four daily places, in the phone's tab bar; the rest sit under "More". */
const ADMIN_TABS = ['/', '/calendar', '/children', '/finance']

/** Phones: staff have all their places in the tab bar, the admin the four daily ones. */
export const tabNavFor = (staff: boolean) => (staff ? navFor(true) : NAV.filter((item) => ADMIN_TABS.includes(item.to)))
export const moreNavFor = (staff: boolean) => (staff ? [] : [...NAV.filter((item) => !ADMIN_TABS.includes(item.to)), SETTINGS_NAV])
