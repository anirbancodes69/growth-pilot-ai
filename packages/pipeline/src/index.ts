export { createCampaign, getCampaign, listCampaigns } from './campaigns.js';
export {
  addMessage,
  CLOCK_SKEW_MS,
  getConversation,
  importConversation,
  listConversations,
  listMessages,
} from './conversations.js';
export {
  locateQuote,
  readThread,
  recordEvidence,
  type ClaimDraft,
  type Extraction,
  type QuoteSpan,
  type Thread,
  type ThreadRequest,
} from './evidence.js';
export { detectOptOut, ownLines } from './opt-out.js';
export { listClaims, reviewClaim, type ReviewDecision } from './review.js';
export { getProspect, importProspect, listProspects } from './prospects.js';
export { normalizeDomain, normalizeEmail, type PipelineActor } from './records.js';
export {
  createSuppression,
  entriesFor,
  listSuppressions,
  OPT_OUT_ACTOR,
  suppressedContacts,
  type Reachable,
} from './suppression.js';
