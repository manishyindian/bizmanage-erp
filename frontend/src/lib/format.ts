export function formatCurrency(value: number | null | undefined): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(value ?? 0)
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00`)
    : new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

export function parseItems(itemsJson: string): Array<{
  product_id?: number
  name?: string
  quantity: number
  unit_price?: number
  line_total?: number
}> {
  try {
    const items: unknown = JSON.parse(itemsJson)
    if (!Array.isArray(items)) return []
    return items.filter(
      (item): item is {
        product_id?: number
        name?: string
        quantity: number
        unit_price?: number
        line_total?: number
      } => (
        typeof item === 'object'
        && item !== null
        && 'quantity' in item
        && typeof item.quantity === 'number'
      ),
    )
  } catch {
    return []
  }
}
