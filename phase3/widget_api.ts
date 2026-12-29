// Phase 3 - Step 3: Widget API (Customer-facing)
// Primary customer interface: store chat bubble.
// Customer has NO tenant membership, NO direct DB access.
// Widget uses scoped public token per store, rate-limited, validated.

export interface WidgetToken {
  storeId: string;
  tenantId: string;
  expiresAt: Date;
}

export function validateWidgetToken(token: unknown): WidgetToken {
  if (typeof token !== 'object' || token === null) throw new Error('INVALID_WIDGET_TOKEN');
  const t = token as Record<string, unknown>;
  if (typeof t['storeId'] !== 'string' || typeof t['tenantId'] !== 'string') {
    throw new Error('INVALID_WIDGET_TOKEN');
  }
  const expiresAt = new Date(String(t['expiresAt']));
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() < Date.now()) {
    throw new Error('WIDGET_TOKEN_EXPIRED');
  }
  return { storeId: t['storeId'] as string, tenantId: t['tenantId'] as string, expiresAt };
}

// Customer message: creates conversation if none, then calls sendMessage via server.
// Customer can NEVER set tenant_id, role, or sender_type=agent.
export interface CustomerMessageInput {
  widgetToken: unknown;
  conversationId?: string;
  body: string;
  customerName?: string;
  locale: 'ar' | 'en'; // Arabic RTL default, English LTR
}

export function validateCustomerMessage(input: CustomerMessageInput): { storeId: string; tenantId: string } {
  const token = validateWidgetToken(input.widgetToken);
  if (!input.body.trim()) throw new Error('EMPTY_BODY');
  if (input.body.length > 5000) throw new Error('BODY_TOO_LONG');
  if (input.locale !== 'ar' && input.locale !== 'en') throw new Error('UNSUPPORTED_LOCALE');
  return { storeId: token.storeId, tenantId: token.tenantId };
}
