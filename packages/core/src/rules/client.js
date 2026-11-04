// The rules files were written against one shared Supabase client. Each app (web panel,
// iPhone app) hands its own client over once at start-up with setSupabaseClient().
let current = null

// Staff accounts never see money. The three tables that mix money with lesson facts are read
// through their money-free views instead (same columns, every payment field and the notes null;
// see the staff_access migration), so every read in the app works unchanged for them. Their
// writes fail in the database whatever the table.
const STAFF_SOURCES = {
  registrations: 'registrations_basic',
  extension_history: 'extension_history_basic',
  package_types: 'package_types_basic'
}
let staff = false

export const setSupabaseClient = (client) => {
  current = client
}

/** Called once the signed-in account's role is known, before any of its data is read. */
export const setStaffAccess = (on) => {
  staff = Boolean(on)
}

export const supabase = new Proxy({}, {
  get(_target, prop) {
    if (!current) throw new Error('Supabase client is not set (call setSupabaseClient first)')
    if (prop === 'from' && staff) return (table) => current.from(STAFF_SOURCES[table] ?? table)
    const value = current[prop]
    return typeof value === 'function' ? value.bind(current) : value
  }
})
