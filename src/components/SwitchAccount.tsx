'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Repeat, X, LogOut } from 'lucide-react'
import { DEMO_ACCOUNTS } from '@/lib/demoAccounts'

const COLOR_STYLES: Record<string, string> = {
  indigo: 'bg-indigo-950/60 border-indigo-700 text-indigo-300 hover:bg-indigo-900/60',
  emerald: 'bg-emerald-950/60 border-emerald-700 text-emerald-300 hover:bg-emerald-900/60',
  amber: 'bg-amber-950/60 border-amber-700 text-amber-300 hover:bg-amber-900/60',
}

export default function SwitchAccount() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const supabase = createClient()
  const router = useRouter()

  async function switchTo(email: string, password: string) {
    setLoading(email)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(null)
    if (error) {
      setError(error.message)
      return
    }
    setOpen(false)
    router.push('/dashboard')
    router.refresh()
  }

  async function signOutToLogin() {
    setLoading('logout')
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <>
      <button
        onClick={() => { setOpen(true); setError(null) }}
        className="w-full flex items-center justify-center gap-2 px-3 py-2 mt-3 text-xs font-medium bg-slate-800/60 hover:bg-slate-800 border border-slate-700 rounded-lg transition text-slate-300 hover:text-white cursor-pointer"
      >
        <Repeat className="w-3.5 h-3.5" />
        Switch Account
      </button>

      {open && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-sm p-6">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
              <h2 className="text-base font-bold">Switch Account</h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-3 p-2.5 rounded bg-red-950/60 border border-red-800 text-red-300 text-xs">
                {error}
              </div>
            )}

            <div className="space-y-2">
              {DEMO_ACCOUNTS.map((demo) => (
                <button
                  key={demo.email}
                  onClick={() => switchTo(demo.email, demo.password)}
                  disabled={loading !== null}
                  className={`w-full flex items-center justify-between px-4 py-2.5 rounded-lg border text-sm font-medium transition disabled:opacity-50 ${COLOR_STYLES[demo.color]}`}
                >
                  <span className="text-left">
                    <span className="block font-semibold">{demo.role}</span>
                    <span className="block text-[10px] opacity-70 font-normal">{demo.label}</span>
                  </span>
                  <span className="text-xs">{loading === demo.email ? 'Switching...' : 'Login →'}</span>
                </button>
              ))}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-800">
              <button
                onClick={signOutToLogin}
                disabled={loading !== null}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-medium transition disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                {loading === 'logout' ? 'Signing out...' : 'Sign out & use a different account'}
              </button>
              <p className="text-[10px] text-slate-600 text-center mt-2">
                Demo accounts for testing — remove before production.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
