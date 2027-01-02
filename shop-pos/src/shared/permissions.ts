// Roles and fine-grained permissions. Enforced by the server on every request.

export type Role = 'owner' | 'admin' | 'cashier';

export const CASHIER_PERMISSIONS = {
  'pos.itemized': 'Use itemised billing',
  'pos.discount': 'Give discounts in itemised billing',
  'pos.refund_request': 'Request refunds and cancellations (needs approval)',
  'pos.reprint': 'Print duplicate receipts',
  'pos.drawer_open': 'Open the cash drawer with an opening balance',
  'pos.drawer_close': 'Close the cash drawer (blind count)',
  'pos.cash_payout': 'Record cash paid out of the drawer (expenses)',
  'pos.credit': 'Sell on credit, add credit customers and take their payments',
  'pos.stock_view': 'See stock levels when searching products',
} as const;

export type Permission = keyof typeof CASHIER_PERMISSIONS;

export const DEFAULT_CASHIER_PERMISSIONS: Permission[] = [
  'pos.itemized',
  'pos.discount',
  'pos.refund_request',
  'pos.drawer_open',
  'pos.drawer_close',
];

export function isAdminRole(role: Role): boolean {
  return role === 'owner' || role === 'admin';
}

export function hasPermission(role: Role, perms: string[], p: Permission): boolean {
  return isAdminRole(role) || perms.includes(p);
}
