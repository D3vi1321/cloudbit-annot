export default function DashboardLoading() {
  return (
    <div className="min-h-screen flex">
      <div className="hidden lg:block w-64 border-r border-white/10 p-5 space-y-4">
        <div className="skeleton h-10 rounded-xl" />
        <div className="skeleton h-24 rounded-xl" />
        <div className="space-y-2 pt-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-10 rounded-lg" />
          ))}
        </div>
      </div>
      <div className="flex-1 p-8">
        <div className="skeleton h-8 w-64 rounded-lg mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="bg-slate-900 border border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex justify-between">
                <div className="skeleton h-5 w-24 rounded" />
                <div className="skeleton h-4 w-16 rounded" />
              </div>
              <div className="skeleton h-5 w-3/4 rounded" />
              <div className="skeleton h-3 w-full rounded" />
              <div className="skeleton h-8 w-full rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
