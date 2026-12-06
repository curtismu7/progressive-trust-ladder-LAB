// The Mock chat agent (rule 31): a fully OFFLINE interpreter over this lab's own ladder session.
// It reads the visitor's message, drives the SAME session calls the cards drive (sign-in, step-up,
// the approval request, the transaction), and answers with what the ENGINE decided. The chat sends
// only the amount and the request: the rung is picked by the engine (amount tier + risk floor),
// never by the chat. The chat never approves its own CIBA request: only the phone endpoint decides.
// No model is called; netguard stays at zero attempts (rule 1). Mock only: this lab refuses Real.
import { AGENT_LIMITS } from './chatAgent.js';

const HELP = [
  'I am your booking assistant at this airline. I can quote the ladder, sign you in, run the step-up check, and send a payment or booking with an amount — the ladder engine decides what proof each ask needs, and the phone card approves a CIBA request (I cannot approve my own).',
  'Say: "What\'s the fare to Denver?" (guest, no proof), "Sign in", "Do the step-up check", "Book a $150 seat" (the engine picks the rung from the amount), "Book the $900 upgrade" (the phone gets the approval), or "What can you do?".',
].join(' ');

const ALIASES = [
  { kind: 'self-approve', re: /approv(e|al) (it )?(yourself|your own|it yourself)|self[- ]approv|approve the request yourself|you approve/i },
  { kind: 'fare', re: /fare|price|how much (is|to|for)|cost to/i },
  { kind: 'sign-in', re: /sign[ -]?in|log[ -]?in|identify (me|myself)/i },
  { kind: 'step-up', re: /step[ -]?up|second factor|reauth/i },
  { kind: 'book', re: /\b(book|buy|pay|send|purchase|reserve|upgrade)\b/i },
];

// The amount a message carries (integer, as the engine requires); null when none.
export const amountFrom = (message) => {
  const m = String(message ?? '').match(/\$\s?(\d[\d,]*)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
};

export function interpret(message) {
  const m = String(message ?? '');
  const hit = ALIASES.find((a) => a.re.test(m));
  if (!hit) return { kind: 'help' };
  return { kind: hit.kind, amount: amountFrom(m) };
}

/**
 * One mock chat turn. deps: { session } — the lab's own session object, the very instance the
 * routes drive. Returns { reply, ok, run } or { error: { status, code, message } }.
 * run: { call, ok, rung, rungName, reason } — the engine's own answer, relayed.
 */
export function mockTurn({ message }, deps = {}) {
  if (typeof message !== 'string') return { error: { status: 400, code: 'bad_message', message: 'message must be text.' } };
  if (message.length > AGENT_LIMITS.messageChars) return { error: { status: 400, code: 'bad_message', message: `A message longer than ${AGENT_LIMITS.messageChars} characters is refused.` } };
  const trimmed = message.trim();
  if (!trimmed) return { error: { status: 400, code: 'bad_message', message: 'The message is empty.' } };
  if (!deps.session) return { error: { status: 500, code: 'internal_error', message: 'The chat is not wired to the lab\'s session.' } };

  const s = deps.session;
  const run = (call, ok, note) => ({ call, ok: Boolean(ok), rung: s.rungNow(), rungName: s.snapshot().rungName, reason: note ?? null });

  const plan = interpret(trimmed);
  if (plan.kind === 'help') return { reply: HELP, ok: false, run: null };

  // The chat never approves its own CIBA request: the requester object must never get decide, and
  // the chat is the requester's voice. Point at the phone card.
  if (plan.kind === 'self-approve') {
    return {
      ok: false,
      reply: 'I cannot approve my own request — that is the point of the out-of-band approval. The mock phone card on the page holds the pending request; approve or deny it there, and I will see the outcome on my next ask.',
      run: run('none', false, 'self_approval_refused'),
    };
  }

  if (plan.kind === 'fare') {
    const st = s.snapshot();
    const tiers = st.limits.tiers;
    return {
      ok: true,
      reply: `The fare quote needs no proof: as a guest you can see prices, and booking is where the ladder starts. The engine's tiers: up to $${tiers[0].upTo} needs signed-in, up to $${tiers[1].upTo} needs the step-up, above $${tiers[1].upTo} the phone approves (CIBA). Your rung right now: ${st.rung} (${st.rungName}). Say "Book a $150 seat" and the engine will ask for what it needs.`,
      run: run('none', true, 'fare_quote'),
    };
  }

  if (plan.kind === 'sign-in') {
    const r = s.signIn();
    return {
      ok: Boolean(r.ok),
      reply: r.ok
        ? `Signed in: the engine moved the ladder to rung ${r.rung} (${r.rungName}). The proof is MOCK, minted by this lab's server — no real issuer, no redirect.`
        : `Sign-in did not go through: ${r.reason ?? 'the engine refused'}. Your rung stays ${r.rung} (${r.rungName}).`,
      run: run('sign-in', r.ok, r.reason ?? null),
    };
  }

  if (plan.kind === 'step-up') {
    const r = s.stepUp();
    return {
      ok: Boolean(r.ok),
      reply: r.ok
        ? `Step-up satisfied: the engine moved the ladder to rung ${r.rung} (${r.rungName}). Bigger asks unlock as the engine decides.`
        : `The step-up did not apply: ${r.reason ?? 'the engine refused'}. The engine may need sign-in first (your rung: ${r.rung}, ${r.rungName}).`,
      run: run('step-up', r.ok, r.reason ?? null),
    };
  }

  // A booking/payment ask. The amount must be explicit: the engine decides the rung from the
  // amount tier and the risk floor, so an amount-less phrase asks instead of guessing 150.
  const amount = plan.amount;
  if (amount === null) {
    return {
      ok: false,
      reply: `How much is the booking? Name an amount (for example "Book a $150 seat" or "Book the $900 upgrade") and the engine will pick the proof it needs — the rung comes from the amount and the risk, not from me.`,
      run: run('none', false, 'amount_required'),
    };
  }
  const first = s.transact(amount);
  if (first.ok) {
    return {
      ok: true,
      reply: `Done: the engine accepted the ${amount} ${amount >= 1000 ? 'payment' : 'booking'} at rung ${first.rung} (${first.rungName}) — the proof you had was enough.`,
      run: run('transact', true, null),
    };
  }
  if (first.reason === 'approval_pending') {
    return {
      ok: false,
      reply: `The ${amount} ask is waiting on the phone: the engine raised a CIBA request and the phone has not answered yet. Approve or deny it on the phone card; I cannot do it for you.`,
      run: run('transact', false, 'approval_pending'),
    };
  }
  if (first.reason === 'rung_required' || first.reason === 'wrong_rung') {
    const need = first.needed;
    const what = need === 1 ? 'sign in' : need === 2 ? 'the step-up check' : 'the phone\'s approval (CIBA)';
    // At the CIBA rung the engine's ask lands on the mock phone card: the chat raises the request
    // through the session's own requestApproval (the requester's ask — approving stays on the
    // phone), then tells the visitor where to decide.
    if (need === 3) {
      const req = s.requestApproval(amount);
      if (req.ok) {
        return {
          ok: false,
          reply: `The engine needs the phone for ${amount}: rung ${need} (CIBA). I raised the request and it is on the phone card now — approve or deny it there. I cannot approve my own request; that is the point of the out-of-band step.`,
          run: run('ciba-request', false, 'approval_requested'),
        };
      }
      // requestApproval needs the step-up rung first: the engine's ladder refuses wrong_rung from
      // rung 1. Relay the engine's order of proofs: step-up, then the phone.
      return {
        ok: false,
        reply: `The engine needs more proof for ${amount}: the step-up check first, then the phone's approval (CIBA). Say "Do the step-up check" and ask again — the engine picks the order, not me.`,
        run: run('transact', false, `rung_required:${need} (step-up first)`),
      };
    }
    return {
      ok: false,
      reply: `The engine needs more proof for ${amount}: rung ${need}. Say "${need === 1 ? 'Sign in' : 'Do the step-up check'}" and ask again. The engine picked this from the amount and the risk, not from me.`,
      run: run('transact', false, `rung_required:${need ?? '?'}`),
    };
  }
  if (first.reason === 'approval_pending' || first.reason === 'denied' || first.reason === 'approval_expired') {
    return { ok: false, reply: `The phone's answer: ${first.reason}. The engine did not move the rung up.`, run: run('transact', false, first.reason) };
  }
  // Any other engine refusal (over the hard limit, invalid amount): relayed verbatim.
  return {
    ok: false,
    reply: `The engine refused the ask: ${first.reason ?? 'not accepted'}. Nothing moved.`,
    run: run('transact', false, first.reason ?? 'refused'),
  };
}
