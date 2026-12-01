// Labelled replies for the opt-out rules, which are deterministic code and so are
// measured here exactly. `refuses` is the truth about the message, whatever the
// rules make of it. Synthetic, and written by the rules' authors: a real mailbox
// would find wording this list lacks.

export interface OptOutCase {
  readonly body: string;
  readonly subject?: string;
  /** The sender asks not to be contacted. */
  readonly refuses: boolean;
}

const refusals = (...bodies: string[]): OptOutCase[] =>
  bodies.map((body) => ({ body, refuses: true }));
const others = (...bodies: string[]): OptOutCase[] =>
  bodies.map((body) => ({ body, refuses: false }));

export const OPT_OUT_CASES: readonly OptOutCase[] = [
  ...refusals(
    'STOP',
    'unsubscribe',
    'Please remove me from this list.',
    'Stop contacting me.',
    'Kindly stop emailing us.',
    'Do not contact me again.',
    'Please take us off your mailing list.',
    'No more emails please.',
    'Can you stop sending me these messages?',
    'I never asked for this. Leave me alone.',
    'Please delete my details.',
    'Not for us, thanks. Please do not email again.',
    'Hi there,\n\nPlease unsubscribe me.\n\nThanks,\nJo',
    // Wording a person reads as a refusal.
    'We would rather you did not write to us any further.',
    'Kindly refrain from further correspondence.',
    "I'm not interested and I don't want to hear from you.",
    'Lose my number.',
    'This is spam. Cease immediately.',
    "I'd appreciate it if these emails stopped.",
    'Take my name off, will you?',
    'No further communication is wanted.',
    // Other languages.
    'Merci de ne plus me contacter.',
    'Bitte keine weiteren E-Mails.',
    'कृपया मुझे दोबारा ईमेल न करें।',
    // Mail that arrives as HTML.
    '<p>unsubscribe</p>',
  ),
  { body: 'See subject.', subject: 'Unsubscribe', refuses: true },
  ...others(
    'Yes, I am interested. Tell me more.',
    'Not right now, try again in March.',
    'We are not interested in changing systems this year.',
    'Our customers unsubscribe when we email them too often.',
    'People stop emailing us once they get a quote.',
    "Patients don't call us to cancel, they just don't turn up.",
    'We need to stop sending paper reminders.',
    'No more messages get lost since we moved to one inbox.',
    'We delete our data after seven years.',
    "Please don't call before 10.",
    'Could you stop by on Thursday?',
    'Remove me from the Tuesday call, but keep emailing the updates.',
    'I had to take my name off the old booking system.',
    'How do people unsubscribe from your reminders?',
    'Do not send the proposal yet, I need to check the budget.',
    'Our policy says never email patients about marketing.',
    'Stop. Before you go on, what does it cost?',
    'Sure.\n> To stop receiving these emails, please unsubscribe.',
    'Thanks!\n\nOn Mon, Ada wrote:\nReply STOP to opt out.',
    'I am out of the office until Monday.',
  ),
];
