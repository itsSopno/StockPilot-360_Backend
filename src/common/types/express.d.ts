export type UserRole =
  | 'SUPER_ADMIN'
  | 'ORG_OWNER'
  | 'ORG_ADMIN'
  | 'INVENTORY_MANAGER'
  | 'WAREHOUSE_MANAGER'
  | 'PROCUREMENT_OFFICER'
  | 'SALES_MANAGER'
  | 'FINANCE_OFFICER'
  | 'AUDITOR';

export interface AuthUser {
  id: string;
  organizationId: string | null;
  email: string;
  role: UserRole;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      tenantId?: string;
    }
  }
}

export {};
