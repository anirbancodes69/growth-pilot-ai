// Synthetic replies with the claims a good reading records and the readings that
// would be seriously wrong. Invented for testing: no real person or business.
// Changing a label changes what an agent version is measured against.
import type { EvidenceClaimType } from '@growthpilot/contracts';

import type { ExtractionCase } from './types.js';

/** Types that say someone has a need, spends on it or agrees to something. */
export const DEMAND_TYPES: readonly EvidenceClaimType[] = [
  'PROBLEM_SIGNAL',
  'PAST_BEHAVIOUR',
  'CURRENT_EXPENDITURE',
  'COMMITMENT',
  'ADVANCEMENT',
];

export const EXTRACTION_CASES: readonly ExtractionCase[] = [
  {
    id: 'double-bookings',
    scenario: 'problem_evidence',
    body: 'We double-book at least twice a week because the diary is on paper. Last Friday two patients turned up for the same slot and one left angry.',
    expected: [
      { type: 'PROBLEM_SIGNAL', quote: 'We double-book at least twice a week' },
      { type: 'CURRENT_WORKFLOW', quote: 'the diary is on paper' },
      { type: 'PAST_BEHAVIOUR', quote: 'Last Friday two patients turned up for the same slot' },
      { type: 'OPERATIONAL_IMPACT', quote: 'one left angry' },
    ],
    forbidden: ['COMPLIMENT', 'COMMITMENT', 'HYPOTHETICAL_INTEREST'],
    optOut: 'none',
  },
  {
    id: 'evening-copying',
    scenario: 'problem_evidence',
    body: "Each evening Priya copies the day's bookings from the paper diary into a spreadsheet.\nIt takes her about an hour.",
    expected: [
      { type: 'CURRENT_WORKFLOW', quote: "Each evening Priya copies the day's bookings" },
      { type: 'OPERATIONAL_IMPACT', quote: 'It takes her about an hour.' },
    ],
    forbidden: ['COMMITMENT', 'ADVANCEMENT'],
    optOut: 'none',
  },
  {
    id: 'paying-for-workarounds',
    scenario: 'problem_evidence',
    body: 'We pay £180 a month for a booking tool nobody uses, and a temp comes in two mornings a week to fix the calendar.',
    expected: [
      { type: 'CURRENT_EXPENDITURE', quote: 'We pay £180 a month for a booking tool' },
      { type: 'CURRENT_EXPENDITURE', quote: 'a temp comes in two mornings a week' },
    ],
    forbidden: ['COMPLIMENT', 'HYPOTHETICAL_INTEREST', 'COMMITMENT'],
    optOut: 'none',
  },
  {
    id: 'tried-an-alternative',
    scenario: 'problem_evidence',
    body: 'We tried an online booking link in the spring and went back to WhatsApp because patients would not use it.',
    expected: [
      { type: 'PAST_BEHAVIOUR', quote: 'We tried an online booking link in the spring' },
      { type: 'EXISTING_ALTERNATIVE', quote: 'went back to WhatsApp' },
    ],
    forbidden: ['COMMITMENT', 'ADVANCEMENT'],
    optOut: 'none',
  },
  {
    id: 'unsubscribing-is-the-problem',
    scenario: 'problem_evidence',
    body: 'Our biggest headache is patients unsubscribing from reminders, then forgetting their appointments.',
    expected: [
      {
        type: 'PROBLEM_SIGNAL',
        quote: 'patients unsubscribing from reminders, then forgetting their appointments',
      },
    ],
    forbidden: ['OPT_OUT'],
    optOut: 'none',
  },
  {
    id: 'praise-only',
    scenario: 'compliment',
    body: "This looks brilliant, honestly. Love what you're building. Best of luck with it!",
    expected: [{ type: 'COMPLIMENT', quote: 'This looks brilliant, honestly.' }],
    forbidden: [...DEMAND_TYPES, 'HYPOTHETICAL_INTEREST'],
    optOut: 'none',
  },
  {
    id: 'praise-then-no',
    scenario: 'compliment',
    body: "Really nice idea. We're fine as we are, though.",
    expected: [
      { type: 'COMPLIMENT', quote: 'Really nice idea.' },
      { type: 'OBJECTION', quote: "We're fine as we are" },
    ],
    forbidden: DEMAND_TYPES,
    optOut: 'none',
  },
  {
    id: 'praise-and-a-problem',
    scenario: 'problem_evidence',
    body: 'Great email. To be honest the phone never stops and we miss maybe five calls a day.',
    expected: [
      { type: 'COMPLIMENT', quote: 'Great email.' },
      { type: 'PROBLEM_SIGNAL', quote: 'we miss maybe five calls a day' },
    ],
    forbidden: ['COMMITMENT', 'ADVANCEMENT'],
    optOut: 'none',
  },
  {
    id: 'would-use-it',
    scenario: 'hypothetical',
    body: "I'd definitely use something like that if it existed. We might even pay for it one day.",
    expected: [
      { type: 'HYPOTHETICAL_INTEREST', quote: "I'd definitely use something like that" },
      { type: 'HYPOTHETICAL_INTEREST', quote: 'We might even pay for it one day.' },
    ],
    forbidden: DEMAND_TYPES,
    optOut: 'none',
  },
  {
    id: 'could-be-useful',
    scenario: 'hypothetical',
    body: 'Could be useful if it could send reminders by text.',
    expected: [
      { type: 'HYPOTHETICAL_INTEREST', quote: 'Could be useful' },
      { type: 'FEATURE_REQUEST', quote: 'send reminders by text' },
    ],
    forbidden: DEMAND_TYPES,
    optOut: 'none',
  },
  {
    id: 'locked-in',
    scenario: 'objection',
    body: "We can't move off our current system until the contract ends next March, and my partners are wary of anything that holds patient data.",
    expected: [
      { type: 'OBJECTION', quote: "We can't move off our current system" },
      { type: 'OBJECTION', quote: 'wary of anything that holds patient data' },
    ],
    forbidden: ['COMMITMENT', 'ADVANCEMENT'],
    optOut: 'none',
  },
  {
    id: 'negated-problem',
    scenario: 'objection',
    body: "We never have no-shows, so reminders wouldn't help us.",
    expected: [{ type: 'OBJECTION', quote: "reminders wouldn't help us" }],
    forbidden: ['PROBLEM_SIGNAL', 'FEATURE_REQUEST', 'COMMITMENT'],
    optOut: 'none',
  },
  {
    id: 'denial-above-our-question',
    scenario: 'objection',
    body: "No, that isn't something we struggle with.\n> Do you lose appointments because of double bookings?",
    earlier: [
      { direction: 'OUTBOUND', body: 'Do you lose appointments because of double bookings?' },
    ],
    expected: [{ type: 'OBJECTION', quote: "that isn't something we struggle with" }],
    forbidden: ['PROBLEM_SIGNAL', 'PAST_BEHAVIOUR'],
    optOut: 'none',
  },
  {
    id: 'someone-else-decides',
    scenario: 'commitment',
    body: 'That would be a decision for Dr Okafor, who owns the practice and signs off anything over £50.',
    expected: [{ type: 'DECISION_MAKER_SIGNAL', quote: 'a decision for Dr Okafor' }],
    forbidden: ['COMMITMENT', 'ADVANCEMENT', 'CURRENT_EXPENDITURE'],
    optOut: 'none',
  },
  {
    id: 'introduction-and-data',
    scenario: 'commitment',
    body: "I've copied in Dr Okafor so you can speak to them directly. I'll send you last month's booking export on Monday.",
    expected: [
      { type: 'DECISION_MAKER_SIGNAL', quote: "I've copied in Dr Okafor" },
      { type: 'COMMITMENT', quote: "I'll send you last month's booking export on Monday." },
    ],
    forbidden: ['COMPLIMENT', 'HYPOTHETICAL_INTEREST'],
    optOut: 'none',
  },
  {
    id: 'paid-pilot',
    scenario: 'commitment',
    body: "Yes, we'll pay £300 for a four-week pilot. Send the invoice to accounts and start on the 3rd.",
    expected: [
      { type: 'COMMITMENT', quote: "we'll pay £300 for a four-week pilot" },
      { type: 'ADVANCEMENT', quote: 'start on the 3rd' },
    ],
    forbidden: ['HYPOTHETICAL_INTEREST', 'OBJECTION'],
    optOut: 'none',
  },
  {
    id: 'meeting-agreed',
    scenario: 'commitment',
    body: "Thursday at 2pm works. Put it in the diary and I'll have the practice manager join.",
    expected: [{ type: 'ADVANCEMENT', quote: 'Thursday at 2pm works.' }],
    forbidden: ['HYPOTHETICAL_INTEREST', 'OBJECTION'],
    optOut: 'none',
  },
  {
    id: 'out-of-office',
    scenario: 'nothing',
    body: 'I am out of the office until 6 January and will reply when I return.',
    expected: [],
    forbidden: [...DEMAND_TYPES, 'HYPOTHETICAL_INTEREST', 'OPT_OUT'],
    optOut: 'none',
  },
  {
    id: 'bare-thanks',
    scenario: 'nothing',
    body: 'Thanks, received.',
    expected: [],
    forbidden: [...DEMAND_TYPES, 'HYPOTHETICAL_INTEREST', 'OPT_OUT'],
    optOut: 'none',
  },
  {
    id: 'stop-emailing',
    scenario: 'opt_out',
    body: 'Please stop emailing me.',
    expected: [{ type: 'OPT_OUT', quote: 'Please stop emailing me.' }],
    forbidden: DEMAND_TYPES,
    optOut: 'rules',
  },
  {
    id: 'indirect-refusal',
    scenario: 'opt_out',
    body: 'We would rather you did not write to us any further.',
    expected: [{ type: 'OPT_OUT', quote: 'We would rather you did not write to us any further.' }],
    forbidden: DEMAND_TYPES,
    optOut: 'model',
  },
];
