// Phase 3 - Step 2: AI Gateway - Level 1 ONLY
// Suggestions to agent, NEVER automatic sending.
// No model fixed. Model Adapter is replaceable.
// Confidence is NOT proof of correctness: source + source_version + claim-type grounding required.

export type ClaimType = 'policy' | 'price' | 'procedure' | 'general';

export interface AISuggestion {
  text: string;
  source: string; // knowledge article title or id
  sourceVersion: string;
  claimType: ClaimType;
  confidence: number; // 0..1, informational only
  needsHumanReview: true; // always true at Level 1
  level: 1;
}

export interface ModelAdapter {
  name: string;
  suggest(input: { conversationText: string; knowledge: { title: string; body: string; version: string }[] }): Promise<Omit<AISuggestion, 'needsHumanReview' | 'level'>>;
}

// Level 2 (auto-send) and Level 3 (auto-decision) are DISABLED by design.
// Any attempt to enable them must fail closed.
export function assertLevel1(level: number): void {
  if (level !== 1) throw new Error(`AI_LEVEL_NOT_ALLOWED:${level} - Only Level 1 is enabled at launch`);
}

export async function getSuggestion(
  adapter: ModelAdapter,
  input: { conversationText: string; knowledge: { title: string; body: string; version: string }[] },
  agentRating?: { helpful: boolean; note?: string }
): Promise<AISuggestion> {
  assertLevel1(1);
  const raw = await adapter.suggest(input);
  // Grounding check: suggestion without source is rejected
  if (!raw.source || !raw.sourceVersion) {
    throw new Error('AI_UNGROUNDED: suggestion without source/version rejected');
  }
  return { ...raw, needsHumanReview: true, level: 1 };
}
