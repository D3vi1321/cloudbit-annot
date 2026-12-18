// Demo accounts for quick role switching during development/testing.
// REMOVE before production.
export const DEMO_ACCOUNTS = [
  { role: 'Admin', label: 'Demo Admin', email: 'admin@demo.dev', password: 'Demo@1234', color: 'indigo' },
  { role: 'Annotator', label: 'Test Annotator', email: 'annotator1@test.dev', password: 'Test1234!', color: 'emerald' },
  { role: 'Reviewer', label: 'Test Reviewer', email: 'reviewer1@test.dev', password: 'Test1234!', color: 'amber' },
] as const
