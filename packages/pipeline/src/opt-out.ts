// Recognises a request not to be contacted again, without any model: it must work
// when budgets are spent or the provider is down (audit finding C9).
//
// A wrong "yes" stops contact that someone would have welcomed and a person can
// see why; a wrong "no" contacts someone who refused. The rules therefore lean
// towards "yes" for anything addressed to us, but do not fire on a description of
// a problem ("our customers don't email us"). English only: other languages rely
// on a person and, later, the model that reads the reply.

/** Words people use in place of a sentence: only when they are the whole message. */
const WHOLE_MESSAGE =
  /^(?:please )?(?:stop|unsubscribe|remove|opt[ -]?out)(?: me)?(?: please)?(?:[,.!]? (?:thanks|thank you))?[.! ]*$/;

/** A line that says nothing else. */
const WHOLE_LINE = /^(?:please )?(?:unsubscribe|opt[ -]?out|remove me)(?: me)?(?: please)?[.! ]*$/;

const SUBJECT = /^(?:(?:re|fw|fwd): ?)*(?:unsubscribe|opt[ -]?out|remove me)[.! ]*$/;

/**
 * The start of an instruction to us: the beginning of a sentence or clause, or a
 * polite request. "Customers stop emailing us" does not start one.
 */
const ASKS =
  '(?:^|[.!?;:,] ?|\\b(?:please|kindly|can you|could you|would you|will you|you to|you need to|and) )(?:please |kindly )?';

const TO_US = '(?:me|us)';
const REACHING =
  '(?:contact|e-?mail|message|text|call|write to|spam|send (?:me|us) (?:any ?)?(?:more |further )?(?:e-?mails?|messages?|mail))';
const REACHING_ING = '(?:contacting|e-?mailing|messaging|texting|calling|writing to|spamming)';
/** "Don't call us before ten" limits contact; it does not refuse it. */
const UNQUALIFIED =
  '(?! (?:before|after|until|till|on|at|during|if|unless|about|with|for|between|today|tomorrow|tonight|via|by|from)\\b)';

const rule = (id: string, pattern: string) => ({ id, pattern: new RegExp(pattern) });

const PHRASES = [
  rule(
    'unsubscribe_request',
    `\\bplease unsubscribe\\b|${ASKS}unsubscribe ${TO_US}\\b|\\bunsubscribe ${TO_US} (?:from|please)\\b`,
  ),
  rule(
    'remove_from_list',
    // Asked of us: "I had to take my name off the old system" describes their work.
    `${ASKS}(?:remove|delete|take) (?:me|us|my (?:e-?mail(?: address)?|address|name|number|details)) (?:off (?:of )?|from )(?:your|this|these|the|all|any)(?: [a-z-]+){0,2} (?:lists?|database|e-?mails|contacts|system|records|crm|mailings)\\b`,
  ),
  rule('please_remove', `\\bplease remove ${TO_US}(?:[.!,]|$)`),
  rule('stop_contacting', `${ASKS}stop ${REACHING_ING} ${TO_US}\\b`),
  rule('stop_contacting', `\\bplease stop ${REACHING_ING}\\b`),
  rule(
    'stop_sending',
    `${ASKS}stop sending (?:me|us)(?: any| more| further| these| your| this){0,2} (?:e-?mails?|messages?|mail|texts?|newsletters?|stuff|this)\\b`,
  ),
  rule(
    'do_not_contact',
    `${ASKS}(?:do not|don't|dont|never) (?:ever )?(?:${REACHING} ${TO_US}|${REACHING})(?: (?:again|anymore|any more|any further|ever again))${UNQUALIFIED}`,
  ),
  rule(
    'do_not_contact',
    `${ASKS}(?:do not|don't|dont|never) (?:ever )?(?:contact|e-?mail|message|text|call|write to|spam) ${TO_US}\\b${UNQUALIFIED}`,
  ),
  rule(
    'no_more_contact',
    `(?:^|[.!?;:,] ?)(?:please,? )?(?:send )?no (?:more|further) (?:e-?mails?|messages|contact|communications?)(?: please| thanks| thank you)?(?=[.!]|$)`,
  ),
  rule(
    'no_more_contact',
    `\\bplease,? (?:send )?no (?:more|further) (?:e-?mails?|messages|contact|communications?)\\b`,
  ),
  rule('opt_out_request', `\\bopt ${TO_US} out\\b|${ASKS}opt[ -]?out ${TO_US}\\b`),
  rule(
    'erasure_request',
    `${ASKS}(?:delete|erase|remove) (?:all )?(?:of )?(?:my|our) (?:personal )?(?:data|details|information|info)\\b`,
  ),
  rule('leave_alone', `${ASKS}leave ${TO_US} alone\\b`),
];

const QUOTE_HEADER = /^-{2,} ?(?:original|forwarded) message ?-{2,}|^_{10,}$/;
const ATTRIBUTION = /^on .{1,200} wrote:$/;

const normalizeLine = (line: string): string =>
  line.normalize('NFKC').toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim();

/** A line with its ending, so that lines put together again give the body. */
export const splitLines = (body: string): string[] =>
  body.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];

/**
 * For each line of a body, whether the sender wrote it. Quoted history is not
 * theirs: our own message may well contain the word "unsubscribe", or describe a
 * problem they never mentioned.
 */
export function writtenBySender(lines: readonly string[]): boolean[] {
  const normalized = lines.map(normalizeLine);
  const own = normalized.map(() => false);
  for (let index = 0; index < normalized.length; index += 1) {
    const line = normalized[index] ?? '';
    const outlookHeader =
      line.startsWith('from: ') &&
      normalized.slice(index + 1, index + 4).some((next) => /^(?:sent|date): /.test(next));
    if (QUOTE_HEADER.test(line) || outlookHeader) break;
    if (ATTRIBUTION.test(line)) {
      // Replies below a quote marked with ">" are the sender's; unmarked text is not.
      const next = normalized.slice(index + 1).find((candidate) => candidate !== '');
      if (!next?.startsWith('>')) break;
      continue;
    }
    own[index] = !line.startsWith('>');
  }
  return own;
}

/** The lines the sender wrote, ready to be matched against the rules. */
export function ownLines(body: string): string[] {
  const lines = splitLines(body);
  const own = writtenBySender(lines);
  return lines
    .filter((_line, index) => own[index])
    .map(normalizeLine)
    .filter((line) => line !== '' && !line.startsWith('sent from my '));
}

/** The rule that recognised an opt-out in an inbound message, or null. */
export function detectOptOut(message: {
  readonly subject?: string | null | undefined;
  readonly body: string;
}): string | null {
  const subject = ownLines(message.subject ?? '')[0];
  if (subject !== undefined && SUBJECT.test(subject)) return 'subject';
  const lines = ownLines(message.body);
  const joined = lines.join(' ');
  if (WHOLE_MESSAGE.test(joined)) return 'keyword';
  if (lines.some((line) => WHOLE_LINE.test(line))) return 'keyword_line';
  // Each line finds an instruction that starts a line; the joined text finds one
  // broken across lines.
  const texts = [joined, ...lines];
  return PHRASES.find(({ pattern }) => texts.some((text) => pattern.test(text)))?.id ?? null;
}
