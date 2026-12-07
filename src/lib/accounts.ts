// Shape of an operator account summary, from OperatorAccountsResponse: the
// account grid on the tenant detail page. The cross-tenant list at
// /operator/accounts has a richer shape of its own, with derived status and
// role, defined beside its page.

export interface AccountRow {
  tenantHandle: string;
  accountKey: number;
  email: string;
  name: string;
  isActive: boolean;
  isOperator: boolean;
  isManager: boolean;
  isLearner: boolean;
  createdAt: string;
  authenticatedAt: string | null;
}

export interface AccountsResponse {
  page: number;
  pageSize: number;
  total: number;
  accounts: AccountRow[];
}

// Roles are orthogonal, so an account can carry any combination of the three
// and the label lists every one it holds. isOperator is optional so the shape
// also covers a learner-detail account, whose payload carries no operator flag.
export function roleLabel(a: {
  isOperator?: boolean;
  isManager: boolean;
  isLearner: boolean;
}): string {
  const roles = [];
  if (a.isOperator) roles.push("Operator");
  if (a.isManager) roles.push("Manager");
  if (a.isLearner) roles.push("Learner");
  return roles.join(", ") || "None";
}

// The tenant detail page's account grid pages at 20 rows.
export const ACCOUNT_PAGE_SIZE = 20;

// Whitelisted server-side; see OperatorController.ListTenantAccounts.
export type AccountSort = "name" | "created";
