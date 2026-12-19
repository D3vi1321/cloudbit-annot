'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Repeat, X, LogOut, Lock, Mail, ShieldCheck, ListChecks, ClipboardCheck } from 'lucide-react'

const USER_TYPES = [
  {
    role: 'admin',
    label: 'Admin',
    desc: 'Projects, datasets, exports & analytics',
    icon: ShieldCheck,
    color: 'indigo',
  },
  {
    role: 'annotator',
    label: 'Annotator',
    desc: 'Labeling task queue',
    icon: ListChecks,
    color: 'emerald',
  },
  {
    role: 'reviewer',
    label: 'Reviewer',
    desc: 'QA review & approvals',
    icon: ClipboardCheck,
    color: 'amber',
  },
] as const

const COLOR_STYLES: Record<string, string> = {
  indigo: 'border-indigo-700 text-indigo-300 hover:bg-indigo-950/60',
  emerald: 'border-emerald-700 text-emerald-300 hover:bg-emerald-950/60',
  amber: 'border-amber-700 text-amber-300 hover:bg-amber-950/60',
}

const ICON_COLORS: Record<string, string> = {
  indigo: 'text-indigo-400',
  emerald: 'text-emerald-400',
  amber: 'text-amber-400',
}

export default function SwitchAccount() {
  const [open, setOpen] = useState(false)
  const [userType, setUserType] = useState<(typeof USER_TYPES)[number] | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const supabase = createClient()
  const router = useRouter()

  function reset() {
    setUserType(null)
    setEmail('')
    setPassword('')
    setError(null)
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)

    if (error) {
      setError('Invalid email or password. Please check your credentials.')
      setPassword('')
      return
    }
    setOpen(false)
    reset()
    router.push('/dashboard')
    router.refresh()
  }

  async function signOutToLogin() {
    setLoading(true)
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <>
      <button
        onClick={() => { setOpen(true); reset() }}
        className="w-full flex items-center justify-center gap-2 px-3 py-2 mt-3 text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition text-slate-300 hover:text-white cursor-pointer"
      >
        <Repeat className="w-3.5 h-3.5" />
        Switch Account
      </button>

      {open && createPortal(
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-sm p-6">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/10">
              <h2 className="text-base font-bold">
                {userType ? `Sign in as ${userType.label}` : 'Switch Account'}
              </h2>
              <button onClick={() => { setOpen(false); reset() }} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-3 p-2.5 rounded bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
                {error}
              </div>
            )}

            {!userType ? (
              <>
                <p className="text-xs text-slate-400 mb-3">
                  Select the type of account you want to switch to:
                </p>
                <div className="space-y-2">
                  {USER_TYPES.map((t) => (
                    <button
                      key={t.role}
                      onClick={() => setUserType(t)}
                      className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg border bg-black/30 text-left transition ${COLOR_STYLES[t.color]}`}
                    >
                      <t.icon className={`w-5 h-5 shrink-0 ${ICON_COLORS[t.color]}`} />
                      <span>
                        <span className="block text-sm font-semibold">{t.label}</span>
                        <span className="block text-[10px] opacity-70 font-normal">{t.desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <form onSubmit={handleLogin} className="space-y-3">
                <p className="text-xs text-slate-400">
                  Enter credentials for a <strong className="text-slate-200">{userType.label}</strong> account.
                </p>
                <div className="relative">
                  <Mail className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email / User ID"
                    className="w-full pl-9 pr-3 py-2.5 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 transition"
                  />
                </div>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full pl-9 pr-3 py-2.5 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 transition"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setUserType(null); setError(null); setPassword('') }}
                    className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-medium transition"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg text-xs font-semibold transition disabled:opacity-50 shadow-lg shadow-indigo-600/20"
                  >
                    {loading ? 'Verifying...' : 'Login'}
                  </button>
                </div>
              </form>
            )}

            <div className="mt-4 pt-3 border-t border-white/10">
              <button
                onClick={signOutToLogin}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-medium transition disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out to login page
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
