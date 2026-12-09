/** Who sees each dashboard: the menu (AppShell) and the page guard (App) both read this,
 *  so a dashboard hidden from the menu cannot be opened by typing its address either.
 *  Admin always passes. The database still checks each figure the page asks for. */

const ORDER = ['order.read', 'order.manage']

export const DASHBOARDS = {
  '/sales-dashboard': { anyOf: ['lead.manage', 'lead.qualify', 'deal.read', ...ORDER], roles: ['manager', 'sales', 'readonly'] },
  '/billing-dashboard': { anyOf: ORDER, roles: ['manager', 'dispatch', 'billing', 'readonly'] },
  '/collection-dashboard': { anyOf: ORDER, roles: ['manager', 'billing', 'readonly'] },
} as const satisfies Record<string, { anyOf: readonly string[]; roles: readonly string[] }>

export type DashboardPath = keyof typeof DASHBOARDS
