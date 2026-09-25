import { useSyncExternalStore } from 'react'
import type { AppState, AppUser } from '../types'
import { createSeed } from './seed'
import { uid } from './ids'
import { isSupabaseConfigured, supabase } from './supabase'
import { emptyState, loadRemoteState } from './remoteState'
import { hashLocalPassword } from './localPassword'

const KEY = 'autopm-state-v1'
const SESSION_KEY = 'autopm-session-user'

let state: AppState = loadState()
let sessionUserId: string | null = loadSession()
let authReady = !isSupabaseConfigured
let dataReady = !isSupabaseConfigured
let remoteError: string | null = null
const listeners = new Set<() => void>()

function loadState(): AppState {
  if (isSupabaseConfigured) return emptyState
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const stored = JSON.parse(raw) as AppState
      // Projects persisted before the approval feature were already in active use.
      // Preserve them as approved when upgrading an existing local demo store.
      stored.projects = stored.projects.map((project) => ({ ...project, ideaApprovalStatus: project.ideaApprovalStatus ?? 'approved' }))
      return stored
    }
  } catch {
    /* ignore */
  }
  return createSeed()
}

function loadSession() {
  return localStorage.getItem(SESSION_KEY)
}

function emit() {
  if (!isSupabaseConfigured) localStorage.setItem(KEY, JSON.stringify(state))
  if (sessionUserId) localStorage.setItem(SESSION_KEY, sessionUserId)
  else localStorage.removeItem(SESSION_KEY)
  listeners.forEach((l) => l())
}

export function getState() {
  return state
}

export function setState(patch: Partial<AppState> | ((prev: AppState) => AppState)) {
  const previous = state
  state = typeof patch === 'function' ? patch(state) : { ...state, ...patch }
  emit()
  // Feature-specific Supabase mutations are intentionally performed by their
  // callers; this store never performs implicit broad database writes.
  void previous
}

export function resetDemoData() {
  state = createSeed()
  emit()
}

export function currentUser(): AppUser | null {
  if (!sessionUserId) return null
  return state.users.find((u) => u.id === sessionUserId) ?? null
}

export function isAuthReady() {
  return authReady
}

export function isDataReady() { return dataReady }
export function getRemoteError() { return remoteError }

/** Mirrors the signed-in Supabase profile into the UI view model. */
export function setRemoteSession(profile: Omit<AppUser, 'password'> | null) {
  if (profile) {
    const user: AppUser = { ...profile, password: '' }
    state = { ...state, users: [...state.users.filter((item) => item.id !== user.id && item.email !== user.email), user] }
    sessionUserId = user.id
    dataReady = false
  } else {
    sessionUserId = null
    dataReady = true
  }
  authReady = true
  emit()
}

async function hydrateRemoteData(profile: AppUser) {
  try {
    remoteError = null
    state = await loadRemoteState(profile)
    // The current profile is always present even when profile-list RLS is narrow.
    if (!state.users.some((item) => item.id === profile.id)) state = { ...state, users: [...state.users, profile] }
  } catch (error) {
    remoteError = error instanceof Error ? error.message : 'Unable to load Supabase data'
    state = { ...emptyState, users: [profile] }
  } finally {
    dataReady = true
    emit()
  }
}

/** Refreshes RLS-scoped data after a successful explicit Supabase mutation. */
export async function refreshRemoteData() {
  const user = currentUser()
  if (!isSupabaseConfigured || !user) return
  dataReady = false
  emit()
  await hydrateRemoteData(user)
}

async function hydrateRemoteSession() {
  if (!supabase) return
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return setRemoteSession(null)
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, role, department_id')
    .eq('id', session.user.id)
    .single()
  if (error || !data) {
    await supabase.auth.signOut()
    return setRemoteSession(null)
  }
  const profile = {
    id: data.id,
    name: data.full_name,
    email: data.email,
    role: data.role as AppUser['role'],
    departmentId: data.department_id ?? undefined,
    avatarInitials: data.full_name.split(' ').filter(Boolean).slice(0, 2).map((part: string) => part[0] ?? '').join('').toUpperCase(),
  }
  setRemoteSession(profile)
  await hydrateRemoteData({ ...profile, password: '' })
}

if (supabase) {
  void hydrateRemoteSession()
  supabase.auth.onAuthStateChange(() => { void hydrateRemoteSession() })
}

export function loginLocal(email: string, password: string) {
  const attempt = hashLocalPassword(password)
  const user = state.users.find(
    (u) => u.email.toLowerCase() === email.trim().toLowerCase() && u.password === attempt,
  )
  if (!user) return { ok: false as const, error: 'Invalid email or password' }
  sessionUserId = user.id
  emit()
  return { ok: true as const, user }
}

export function signupLocal(name: string, email: string, password: string, role: AppUser['role']) {
  if (state.users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
    return { ok: false as const, error: 'An account with this email already exists' }
  }
  const user: AppUser = {
    id: uid('user'),
    name,
    email,
    password: hashLocalPassword(password),
    role,
    avatarInitials: name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join(''),
  }
  state = { ...state, users: [...state.users, user] }
  sessionUserId = user.id
  emit()
  return { ok: true as const, user }
}

export function logoutLocal() {
  sessionUserId = null
  emit()
}

/**
 * BUGFIX: the sidebar "Sign out" button used to call logoutLocal() unconditionally.
 * That only clears the client-side sessionUserId — in Supabase/production mode the
 * real session lives in supabase.auth (a JWT persisted in localStorage by
 * supabase-js), and nothing ever called supabase.auth.signOut(). Result: clicking
 * "Sign out" appeared to work, but a refresh (or even just onAuthStateChange
 * re-firing) would silently restore the session via hydrateRemoteSession(), since
 * Supabase still considered the user logged in. Sign-out never actually worked in
 * production mode. This is the single entry point the UI should call: it signs out
 * of Supabase when configured (which itself triggers onAuthStateChange ->
 * setRemoteSession(null) and clears local state), and falls back to the local-only
 * logout when Supabase isn't configured.
 */
export async function logout() {
  if (supabase) {
    await supabase.auth.signOut()
    // onAuthStateChange -> hydrateRemoteSession() will call setRemoteSession(null),
    // but clear eagerly too so the UI updates immediately even if that round-trip
    // is slow or fails.
    sessionUserId = null
    emit()
    return
  }
  logoutLocal()
}

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAppState() {
  return useSyncExternalStore(subscribe, getState, getState)
}

export function useSessionUser() {
  return useSyncExternalStore(
    subscribe,
    currentUser,
    () => null,
  )
}

export function useAuthReady() {
  return useSyncExternalStore(subscribe, isAuthReady, () => true)
}

export function useDataReady() { return useSyncExternalStore(subscribe, isDataReady, () => true) }
export function useRemoteError() { return useSyncExternalStore(subscribe, getRemoteError, () => null) }

export function addAudit(actorId: string, action: string, entity: string, details: string) {
  setState((prev) => ({
    ...prev,
    auditLogs: [
      {
        id: uid('log'),
        actorId,
        action,
        entity,
        details,
        createdAt: new Date().toISOString(),
      },
      ...prev.auditLogs,
    ],
  }))
}

export function notify(userId: string, title: string, body: string, kind: AppState['notifications'][number]['kind']) {
  setState((prev) => ({
    ...prev,
    notifications: [
      {
        id: uid('nt'),
        userId,
        title,
        body,
        kind,
        read: false,
        createdAt: new Date().toISOString(),
      },
      ...prev.notifications,
    ],
  }))
}
