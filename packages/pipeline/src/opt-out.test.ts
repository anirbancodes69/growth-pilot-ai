import { describe, expect, it } from 'vitest';

import { detectOptOut } from './opt-out.js';

const detect = (body: string, subject?: string) => detectOptOut({ body, subject });

describe('recognising an opt-out', () => {
  it.each([
    'STOP',
    'stop.',
    'Unsubscribe',
    'UNSUBSCRIBE ME PLEASE',
    'Opt out, thanks',
    'opt-out',
    'Remove me',
    'Stop\n\nSent from my iPhone',
    'Hi,\n\nunsubscribe\n\nRegards,\nSam',
    'Please unsubscribe this address.',
    'Can you unsubscribe me?',
    'Unsubscribe me from this.',
    'Please remove me from your mailing list.',
    'Remove my email address from your database',
    'Kindly delete us from all marketing lists.',
    'Take me off your list.',
    'Please remove me.',
    'Stop emailing me.',
    'Not interested. Stop contacting us.',
    'Could you stop messaging me',
    'Please stop emailing this inbox',
    'Please stop sending me these emails',
    'You need to stop sending us your newsletter.',
    "Don't contact me again.",
    'Don’t email me.',
    'Do not contact us.',
    'Thanks, but please do not call me again',
    'Never contact me again',
    'Do not email me any more',
    'No more emails please.',
    'Please, no further contact.',
    'Opt me out.',
    'Please delete my data.',
    'I want you to erase all of our personal information.',
    'Leave me alone.',
    // Wrapped by a mail client.
    'I have asked before. Please stop\nemailing me.',
    'We are busy.\nDo not contact us again.',
    // Written below the quoted message.
    'On Tue, 1 Dec 2026 at 09:00, Ada <ada@example.com> wrote:\n> How do you quote jobs today?\n\nPlease stop emailing me.',
  ])('in %j', (body) => {
    expect(detect(body)).not.toBeNull();
  });

  it.each(['Unsubscribe', 'Re: unsubscribe', 'FWD: Opt out', 'RE: Re: remove me'])(
    'in the subject %j',
    (subject) => {
      expect(detect('See subject.', subject)).toBe('subject');
    },
  );

  // Descriptions of problems and ordinary replies, as a discovery conversation has them.
  it.each([
    'Our biggest problem is that customers unsubscribe from our newsletter.',
    'People stop emailing us after the first quote.',
    "Customers don't call us back, which costs us two days a week.",
    "Leads don't contact us through the website at all.",
    'We stop sending us-based orders on Fridays.',
    'No more emails get lost now that we use a shared inbox.',
    'We delete our data every quarter.',
    'Can you call me tomorrow?',
    "Please don't call me before 10, afternoons are better.",
    "Don't email me at this address, use sam@example.com.",
    'We had to remove three people from the project list.',
    'I had to take my name off the old booking system.',
    'Staff remove us from the system by mistake.',
    'The team spends hours trying to unsubscribe old addresses.',
    'Not interested right now, maybe next quarter.',
    'How do I stop the invoices going to the wrong person?',
    'Stop by on Thursday and I will show you the spreadsheet.',
    'We use a tool to opt customers out of reminders.',
    'Sounds interesting, tell me more.',
  ])('not in %j', (body) => {
    expect(detect(body)).toBeNull();
  });

  it.each([
    [
      'quoted lines',
      'Yes, happy to talk.\n> If you would rather not hear from me, please unsubscribe.',
    ],
    [
      'an unmarked quote after the attribution',
      'Yes.\nOn Mon, Ada wrote:\nReply "stop" or please unsubscribe at any time.',
    ],
    ['an original-message block', 'Yes.\n-----Original Message-----\nPlease unsubscribe here.'],
    [
      'an Outlook header block',
      'Yes.\nFrom: Ada\nSent: Monday\nTo: Sam\nSubject: Hi\nPlease unsubscribe here.',
    ],
  ])('not in %s', (_label, body) => {
    expect(detect(body)).toBeNull();
  });

  it('ignores a subject that only mentions unsubscribing', () => {
    expect(detect('Yes.', 'Re: how do you handle unsubscribe requests?')).toBeNull();
  });

  it('answers quickly for the longest message', () => {
    const body = `${'please stop '.repeat(1_600)}\n${'a '.repeat(500)}`;
    const started = performance.now();
    detect(body);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
