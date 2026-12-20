'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import SwitchAccount from '@/components/SwitchAccount'
import {
  LayoutDashboard,
  ListChecks,
  ShieldCheck,
  BarChart3,
  Menu,
  X,
  Search,
  LogOut,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Repeat,
} from 'lucide-react'

export interface NavItem {
  href: string
  label: string
  icon: 'dashboard' | 'queue' | 'review' | 'analytics'
  badge?: string | number
}

const ICONS = {
  dashboard: LayoutDashboard,
  queue: ListChecks,
  review: ShieldCheck,
  analytics: BarChart3,
} as const

const ROLE_STYLES: Record<string, string> = {
  admin: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  reviewer: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  annotator: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
}

interface Props {
  workspaceName?: string
  orgId?: string
  role: 'admin' | 'reviewer' | 'annotator'
  userName?: string
  userEmail?: string
  navItems: NavItem[]
  searchPlaceholder?: string
  hideCommandBar?: boolean
  children: React.ReactNode
}

export default function AppShell({
  workspaceName,
  orgId,
  role,
  userName,
  userEmail,
  navItems,
  searchPlaceholder = 'Search...',
  hideCommandBar = false,
  children,
}: Props) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [query, setQuery] = useState('')
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()

  // Broadcast search query so client-side lists (e.g. project grid) can filter
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('cb:search', { detail: query }))
  }, [query])

  // Close mobile drawer on route change (adjust-state-during-render pattern)
  const [prevPath, setPrevPath] = useState(pathname)
  if (prevPath !== pathname) {
    setPrevPath(pathname)
    setMobileOpen(false)
  }

  async function signOut() {
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand */}
      <div className={`flex items-center gap-2.5 px-5 pt-5 pb-4 border-b border-white/10 ${collapsed ? 'justify-center px-2 pt-4' : ''}`}>
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center font-bold text-sm shadow-lg shadow-indigo-500/30 shrink-0">
          CB
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <span className="font-bold text-sm block leading-tight truncate">CloudBit Annot</span>
            <span className="text-[11px] text-cyan-400/80 truncate block">
              {workspaceName || 'Workspace'}
            </span>
          </div>
        )}
      </div>

      {/* Profile card */}
      <div className={`mx-3 mt-4 p-3 rounded-xl bg-white/[0.03] border border-white/10 ${collapsed ? 'px-2' : ''}`}>
        {!collapsed && (
          <>
            <p className="text-[10px] text-slate-500 uppercase tracking-wider">Signed in as</p>
            <p className="text-sm font-semibold truncate mt-0.5">{userName || userEmail}</p>
            <div className="flex items-center gap-2 mt-2">
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border capitalize ${ROLE_STYLES[role]}`}>
                {role}
              </span>
            </div>
            {role === 'admin' && orgId && (
              <div className="pt-2 mt-2 border-t border-white/10">
                <p className="text-[10px] text-slate-500 flex items-center gap-1">
                  <Copy className="w-3 h-3" /> Invite ID
                </p>
                <code className="block text-[10px] text-slate-400 bg-black/30 p-1.5 rounded mt-1 select-all break-all">
                  {orgId}
                </code>
              </div>
            )}
          </>
        )}
        {collapsed && (
          <span className={`inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold border capitalize ${ROLE_STYLES[role]}`}>
            {role[0].toUpperCase()}
          </span>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 mt-4 space-y-1 overflow-y-auto">
        {!collapsed && (
          <p className="px-3 pb-1.5 text-[10px] uppercase tracking-widest text-slate-600 font-semibold">
            Navigation
          </p>
        )}
        {navItems.map((item) => {
          const Icon = ICONS[item.icon]
          const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href))
          return (
            <Link
              key={item.href}
              href={item.href}
              title={collapsed ? item.label : undefined}
              className={`flex items-center gap-2.5 rounded-lg text-sm transition ${
                collapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5'
              } ${
                active
                  ? 'bg-indigo-500/15 text-white border border-indigo-500/30'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-400' : ''}`} />
              {!collapsed && (
                <>
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-white/10 text-slate-300">
                      {item.badge}
                    </span>
                  )}
                </>
              )}
            </Link>
          )
        })}
      </nav>

      {/* Bottom: switch account + sign out */}
      <div className="p-3 border-t border-white/10 space-y-2">
        {!collapsed && <SwitchAccount />}
        {collapsed && (
          <button
            onClick={() => { setCollapsed(false); setMobileOpen(true) }}
            title="Account options"
            className="w-full flex justify-center p-2 rounded-lg text-slate-400 hover:bg-white/5"
          >
            <Repeat className="w-4 h-4" />
          </button>
        )}
        <button
          onClick={signOut}
          className={`w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-300 transition ${
            collapsed ? 'px-2' : ''
          }`}
        >
          <LogOut className="w-3.5 h-3.5" />
          {!collapsed && 'Sign Out'}
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen flex">
      {/* Desktop sidebar */}
      <aside
        className={`relative hidden lg:flex flex-col shrink-0 border-r border-white/10 bg-[#0A0F1C]/80 backdrop-blur-xl transition-all duration-300 ${
          collapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {sidebarContent}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="absolute top-20 -right-3 w-6 h-6 rounded-full bg-slate-800 border border-white/10 flex items-center justify-center text-slate-400 hover:text-white"
        >
          {collapsed ? <ChevronsRight className="w-3.5 h-3.5" /> : <ChevronsLeft className="w-3.5 h-3.5" />}
        </button>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-72 bg-[#0A0F1C] border-r border-white/10 flex flex-col animate-[fade-up_0.2s_ease-out]">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Command bar */}
        {!hideCommandBar && (
        <header className="sticky top-0 z-40 glass-strong border-b border-white/10 px-4 lg:px-6 py-3 flex items-center gap-3">
          <button
            onClick={() => setMobileOpen(true)}
            className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-white/5"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-sm truncate hidden sm:block">
              {workspaceName || 'CloudBit Annot'}
            </span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border capitalize lg:hidden ${ROLE_STYLES[role]}`}>
              {role}
            </span>
          </div>

          <div className="flex-1 max-w-md mx-auto relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full pl-9 pr-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/30"
            />
          </div>

          <span className={`hidden lg:inline-block px-2.5 py-1 rounded-full text-[10px] font-semibold border capitalize ${ROLE_STYLES[role]}`}>
            {role}
          </span>
        </header>
        )}

        {/* Page content */}
        <main className="flex-1 p-4 lg:p-8 overflow-y-auto">{children}</main>
      </div>
    </div>
  )
}
