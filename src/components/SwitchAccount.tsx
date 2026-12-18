'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Repeat, X, LogOut, Lock } from 'lucide-react'
import { DEMO_ACCOUNTS } from '@/lib/demoAccounts'

const COLOR_STYLES: Record<string, string> = {
  indigo: 'bg-indigo-950/60 border-indigo-700 text-indigo-300 hover:bg-indigo-900/60',
  emerald: 'bg-emerald-950/60 border-emerald-700 text-emerald-300 hover:bg-emerald-900/60',
  amber: 'bg-amber-950/60 border-amber-700 text-amber-300 hover:bg-amber-900/60',
}

export default function SwitchAccount() {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<(typeof DEMO_ACCOUNTS)[number] | null>(null)
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const supabase = createClient()
  const router = useRouter()

  function reset() {
    setSelected(null)
    setPassword('')
    setError(null)
  }

  async function switchTo(e: React.FormEvent) {
    e.preventDefault()
    if (!selected) return
    setLoading(true)
    setError(null)

    // Server-side verification — wrong password means no switch
    const { error } = await supabase.auth.signInWithPassword({
      email: selected.email,
      password,
    })
    setLoading(false)

    if (error) {
      setError('Incorrect password. Switch cancelled.')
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
        className="w-full flex items-center justify-center gap-2 px-3 py-2 mt-3 text-xs font-medium bg-slate-800/60 hover:bg-slate-800 border border-slate-700 rounded-lg transition text-slate-300 hover:text-white cursor-pointer"
      >
        <Repeat className="w-3.5 h-3.5" />
        Switch Account
      </button>

      {open && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-sm p-6">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
              <h2 className="text-base font-bold">
                {selected ? `Sign in as ${selected.role}` : 'Switch Account'}
              </h2>
              <button onClick={() => { setOpen(false); reset() }} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-3 p-2.5 rounded bg-red-950/60 border border-red-800 text-red-300 text-xs">
                {error}
              </div>
            )}

            {!selected ? (
              <div className="space-y-2">
                {DEMO_ACCOUNTS.map((demo) => (
                  <button
                    key={demo.email}
                    onClick={() => setSelected(demo)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 rounded-lg border text-sm font-medium transition ${COLOR_STYLES[demo.color]}`}
                  >
                    <span className="text-left">
                      <span className="block font-semibold">{demo.role}</span>
                      <span className="block text-[10px] opacity-70 font-normal">{demo.label}</span>
                    </span>
                    <span className="text-xs">Select →</span>
                  </button>
                ))}
              </div>
            ) : (
              <form onSubmit={switchTo} className="space-y-3">
                <p className="text-xs text-slate-400">
                  Enter the password for <strong className="text-slate-200">{selected.label}</strong> ({selected.email}) to switch.
                </p>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Account password"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={reset}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-medium transition"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-xs font-semibold transition disabled:opacity-50"
                  >
                    {loading ? 'Verifying...' : 'Switch Account'}
                  </button>
                </div>
              </form>
            )}

            <div className="mt-4 pt-3 border-t border-slate-800">
              <button
                onClick={signOutToLogin}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-medium transition disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out & use a different account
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
