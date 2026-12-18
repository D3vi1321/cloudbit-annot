'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'

const DEMO_ACCOUNTS = [
  { role: 'Admin', email: 'admin@demo.dev', password: 'Demo@1234', color: 'indigo' },
  { role: 'Annotator', email: 'annotator1@test.dev', password: 'Test1234!', color: 'emerald' },
  { role: 'Reviewer', email: 'reviewer1@test.dev', password: 'Test1234!', color: 'amber' },
] as const

export default function LoginPage() {
  const [isSignUp, setIsSignUp] = useState(false)
  const [showReset, setShowReset] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [orgName, setOrgName] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [role, setRole] = useState<'admin' | 'annotator' | 'reviewer'>('admin')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const supabase = createClient()
  const router = useRouter()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)

    if (isSignUp) {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            org_name: orgName,
            workspace_id: role === 'admin' ? '' : workspaceId.trim(),
            role,
          },
        },
      })
      if (error) setError(error.message)
      else router.push('/dashboard')
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setError(error.message)
      else router.push('/dashboard')
    }
    setLoading(false)
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    setLoading(false)
    if (error) setError(error.message)
    else setResetSent(true)
  }

  async function handleQuickLogin(demo: (typeof DEMO_ACCOUNTS)[number]) {
    setError(null)
    setLoading(true)
    const { error } = await supabase.auth.signInWithPassword({
      email: demo.email,
      password: demo.password,
    })
    if (error) setError(error.message)
    else router.push('/dashboard')
    setLoading(false)
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl p-8 shadow-xl">
        <h1 className="text-2xl font-bold mb-1">CloudBit Annot</h1>
        <p className="text-sm text-slate-400 mb-6">
          {isSignUp ? 'Create your role-based workspace account' : 'Sign in to your workspace'}
        </p>

        {error && (
          <div className="mb-4 p-3 rounded bg-red-950/60 border border-red-800 text-red-300 text-sm">
            {error}
          </div>
        )}

        {showReset ? (
          <form onSubmit={handleForgotPassword} className="space-y-4">
            <p className="text-xs text-slate-400">
              Enter your account email and we&apos;ll send a password reset link.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                placeholder="you@example.com"
              />
            </div>
            {resetSent && (
              <div className="p-3 rounded bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs">
                Reset link sent! Check your inbox (and spam folder).
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg font-medium text-sm transition disabled:opacity-50"
            >
              {loading ? 'Sending...' : 'Send Reset Link'}
            </button>
            <button
              type="button"
              onClick={() => { setShowReset(false); setResetSent(false); setError(null) }}
              className="w-full text-center text-xs text-slate-400 hover:text-slate-200"
            >
              ← Back to sign in
            </button>
          </form>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {isSignUp && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                  placeholder="Aman Gupta"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Select Your Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'admin' | 'annotator' | 'reviewer')}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                >
                  <option value="admin">Admin (Create Workspace, Projects & Export)</option>
                  <option value="annotator">Annotator (Label Assigned Tasks Only)</option>
                  <option value="reviewer">QA Reviewer (Approve / Reject Submissions)</option>
                </select>
              </div>

              {role === 'admin' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    New Organization / Workspace Name
                  </label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                    placeholder="AB_Black"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Admin&apos;s Workspace ID (ask your Admin)
                  </label>
                  <input
                    type="text"
                    required
                    value={workspaceId}
                    onChange={(e) => setWorkspaceId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono"
                    placeholder="Paste UUID from Admin sidebar..."
                  />
                </div>
              )}
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg font-medium text-sm transition disabled:opacity-50"
          >
            {loading ? 'Please wait...' : isSignUp ? 'Create Account' : 'Sign In'}
          </button>

          {!isSignUp && (
            <button
              type="button"
              onClick={() => { setShowReset(true); setError(null); setResetSent(false) }}
              className="w-full text-center text-xs text-indigo-400 hover:text-indigo-300"
            >
              Forgot password?
            </button>
          )}
        </form>
        )}

        {/* Quick Demo Login */}
        {!isSignUp && !showReset && (
          <div className="mt-6 pt-5 border-t border-slate-800">
            <p className="text-[11px] uppercase tracking-wider text-slate-500 text-center mb-3">
              Quick Demo Login
            </p>
            <div className="grid grid-cols-3 gap-2">
              {DEMO_ACCOUNTS.map((demo) => (
                <button
                  key={demo.email}
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickLogin(demo)}
                  className={`py-2 px-1 rounded-lg text-xs font-semibold border transition disabled:opacity-50 ${
                    demo.color === 'indigo'
                      ? 'bg-indigo-950/50 border-indigo-800 text-indigo-300 hover:bg-indigo-900/50'
                      : demo.color === 'emerald'
                      ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300 hover:bg-emerald-900/50'
                      : 'bg-amber-950/50 border-amber-800 text-amber-300 hover:bg-amber-900/50'
                  }`}
                >
                  {demo.role}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-slate-600 text-center mt-2">
              Demo accounts for testing — remove before production.
            </p>
          </div>
        )}

        <button
          onClick={() => {
            setIsSignUp(!isSignUp)
            setShowReset(false)
            setResetSent(false)
            setError(null)
          }}
          className="mt-4 w-full text-center text-xs text-slate-400 hover:text-slate-200"
        >
          {isSignUp ? 'Already have an account? Sign in' : "Don't have an account? Sign up"}
        </button>
      </div>
    </div>
  )
}