'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'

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

  return (
    <div className="min-h-screen relative flex items-center justify-center bg-[#05070D] text-slate-100 p-4 overflow-hidden">
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -top-40 -left-40 w-[32rem] h-[32rem] rounded-full bg-indigo-600/20 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-40 -right-40 w-[32rem] h-[32rem] rounded-full bg-cyan-500/10 blur-[120px]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage: `linear-gradient(rgba(148,163,184,.5) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,.5) 1px, transparent 1px)`,
          backgroundSize: '48px 48px',
        }}
      />
      <div className="relative w-full max-w-md glass rounded-2xl p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-1">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center text-white font-black text-sm">
            C
          </div>
          <h1 className="text-2xl font-bold tracking-tight">CloudBit <span className="text-indigo-400">Annot</span></h1>
        </div>
        <p className="text-sm text-slate-400 mb-6">
          {isSignUp ? 'Create your role-based workspace account' : 'Sign in to your workspace'}
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">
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
                className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
                placeholder="you@example.com"
              />
            </div>
            {resetSent && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
                Reset link sent! Check your inbox (and spam folder).
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg font-medium text-sm transition disabled:opacity-50 shadow-lg shadow-indigo-600/20"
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
                  className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
                  placeholder="Aman Gupta"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Select Your Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'admin' | 'annotator' | 'reviewer')}
                  className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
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
                    className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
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
                    className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-xs font-mono focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition"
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
              className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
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
              className="w-full px-3 py-2 bg-slate-800/60 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg font-medium text-sm transition disabled:opacity-50 shadow-lg shadow-indigo-600/20"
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