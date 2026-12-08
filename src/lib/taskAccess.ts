/** Who manages a task of a given type: `task.manage` covers every board, `task.collections`
 *  (Billing and Collections) only the collection ones. Mirrors the database's task_type_managed(). */
export const COLLECTION_TASK_TYPES = [
  'commission_invoice_delivery',
  'payment_collection',
  'cheque_collection',
  'payment_deposit',
  'mill_payment_deposit',
]

export function managesTaskType(can: (...p: string[]) => boolean, type: string | null | undefined): boolean {
  if (can('task.manage')) return true
  return !!type && can('task.collections') && COLLECTION_TASK_TYPES.includes(type)
}
