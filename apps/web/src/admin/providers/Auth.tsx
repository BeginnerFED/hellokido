import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Session, User } from '@supabase/supabase-js'
import { myRole, type PanelRole } from '@hellokido/core/api'
import { setStaffAccess } from '@hellokido/core/rules/client.js'
import { supabase } from '../../lib/supabase'

/** checking: no answer yet (or nobody signed in). none: signed in without access. failed: the check could not be made. */
export type Access = 'checking' | 'admin' | 'staff' | 'none' | 'failed'

type AuthValue = {
  user: User | null
  session: Session | null
  /** True until the stored session has been read. */
  loading: boolean
  access: Access
  /** The account's role once known; null otherwise. Staff see no money and change nothing. */
  role: PanelRole | null
  retryAccess: () => void
  signOut: () => Promise<boolean>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  // The answer is kept with the account it belongs to, so a new account never borrows the last one's role
  const [checked, setChecked] = useState<{ userId: string; access: Access } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const user = session?.user ?? null
  const userId = user?.id ?? null

  useEffect(() => {
    let alive = true
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (alive) setSession(data.session ?? null)
      })
      .catch(() => {
        if (alive) setSession(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setLoading(false)
    })
    return () => {
      alive = false
      data.subscription.unsubscribe()
    }
  }, [])

  // Checked again only when the person changes, not on every token refresh. Whatever the last
  // person had read is dropped first: staff must never see an admin's data left in memory
  useEffect(() => {
    client.clear()
    if (!userId) return
    let alive = true
    myRole()
      .then((role) => {
        if (!alive) return
        // Set before the role is published: the first read of the pages already goes the staff way
        setStaffAccess(role === 'staff')
        setChecked({ userId, access: role ?? 'none' })
      })
      .catch(() => {
        if (alive) setChecked({ userId, access: 'failed' })
      })
    return () => {
      alive = false
    }
  }, [userId, attempt, client])

  const access: Access = userId && checked?.userId === userId ? checked.access : 'checking'
  const role: PanelRole | null = access === 'admin' || access === 'staff' ? access : null
  const retryAccess = useCallback(() => {
    setChecked(null)
    setAttempt((count) => count + 1)
  }, [])

  const value = useMemo<AuthValue>(
    () => ({
      user,
      session,
      loading,
      access,
      role,
      retryAccess,
      // This device only: the default would end the account's sessions everywhere
      signOut: async () => {
        const { error } = await supabase.auth.signOut({ scope: 'local' })
        return !error
      }
    }),
    [user, session, loading, access, role, retryAccess]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}

/** True for a staff account: no money anywhere, and nothing that changes data. */
export function useIsStaff(): boolean {
  return useAuth().role === 'staff'
}
