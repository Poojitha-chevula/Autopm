export function uid(prefix = 'id') {
  // Production tables use UUID primary keys. The prefix is retained only for
  // call-site readability in demo mode; it must never change the UUID value.
  void prefix
  return crypto.randomUUID()
}

export function today() {
  return new Date().toISOString().slice(0, 10)
}

export function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}
