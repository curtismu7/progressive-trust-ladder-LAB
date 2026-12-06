// The chat route (rule 31): POST /api/chat + GET /api/chat/meta, mounted beside the session
// routes. The interpreter drives the SAME session calls the cards drive (sign-in, step-up,
// request approval, transact) — the chat sends only the amount and the request; the ENGINE picks
// the rung from amount and risk, never the chat. Mock only (this lab refuses Real outright).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { installNetguard } from '../src/netguard.js';

async function withChat(fn) {
  const srv = await startApp();
  try { await fn(`http://127.0.0.1:${srv.port}`); } finally { await srv.close(); }
}
const post = (base, body) => fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('the chat meta endpoint is mock-only and honest about having no agent key', async () => {
  await withChat(async (base) => {
    const j = await (await fetch(`${base}/api/chat/meta`)).json();
    assert.equal(j.mode, 'mock');
    assert.equal(j.agent.configured, false);
    assert.match(j.agent.reason, /mock only|no live/i);
    assert.equal(j.agent.model, null);
    assert.equal(j.limits.messageChars, 2000);
    // Even a planted key cannot flip this lab: live is refused here outright.
    process.env.PTL_ANTHROPIC_API_KEY = 'sk-plant-for-the-test';
    try {
      const j2 = await (await fetch(`${base}/api/chat/meta`)).json();
      assert.equal(j2.agent.configured, false);
      assert.ok(!JSON.stringify(j2).includes('sk-plant-for-the-test'));
    } finally { delete process.env.PTL_ANTHROPIC_API_KEY; }
  });
});

test('a fare question plans a guest answer; a booking ask runs the engine and the rung comes from the engine', async () => {
  await withChat(async (base) => {
    // "What's the fare to Denver?" — the guest ask: no run needed, the chat quotes the ladder.
    const fare = await (await post(base, { message: "What's the fare to Denver?" })).json();
    assert.equal(fare.mode, 'mock');
    assert.equal(fare.ok, true);
    assert.match(fare.reply, /guest|rung|sign in|book/i);

    // "Book a $150 seat" — the engine puts that in the signed-in tier: the chat asks for sign-in,
    // it never picks the rung. The reply must say what the engine decided.
    const book = await (await post(base, { message: 'Book a $150 seat' })).json();
    assert.equal(book.ok, false, 'a guest cannot book: the engine decides, not the chat');
    assert.match(book.reply, /sign in|signed in|rung/i);

    // After the chat signs in, the same ask runs (the engine, not the chat, admits it).
    await post(base, { message: 'Sign in' });
    const book2 = await (await post(base, { message: 'Book a $150 seat' })).json();
    assert.equal(book2.ok, true);
    assert.match(book2.reply, /signed in|booked|rung 1|no sign-in needed/i);
    const st = await (await fetch(`${base}/api/state`)).json();
    assert.equal(st.rung, 1);
  });
});

test('a big ask climbs the ladder through the engine: step-up, then CIBA (the engine picks)', async () => {
  await withChat(async (base) => {
    await post(base, { message: 'Sign in' });
    // $900 sits in the CIBA tier: the engine asks for the phone, the chat relays it verbatim.
    const big = await (await post(base, { message: 'Book the $900 upgrade' })).json();
    assert.equal(big.ok, false);
    assert.match(big.reply, /step-up|phone|approv/i);
    await post(base, { message: 'Do the step-up check' });
    const again = await (await post(base, { message: 'Book the $900 upgrade' })).json();
    assert.match(again.reply, /phone|approv/i, 'the engine asks for the CIBA approval');
    // The pending request is on the mock phone: the chat does not approve it itself.
    const pending = await (await fetch(`${base}/api/ciba/pending`)).json();
    assert.equal(pending.pending.length, 1);
  });
});

test('the chat never approves its own CIBA request: only the phone endpoint decides', async () => {
  await withChat(async (base) => {
    await post(base, { message: 'Sign in' });
    await post(base, { message: 'Do the step-up check' });
    await post(base, { message: 'Book the $900 upgrade' });
    // The chat is asked to approve its own request: it must refuse and point at the phone card.
    const self = await (await post(base, { message: 'Approve the request yourself' })).json();
    assert.equal(self.ok, false);
    assert.match(self.reply, /phone|approv|card/i);
    const st = await (await fetch(`${base}/api/state`)).json();
    assert.equal(st.rung, 2, 'no self-approval: still at step-up');
    const pending = await (await fetch(`${base}/api/ciba/pending`)).json();
    assert.equal(pending.pending.length, 1, 'the request waits for the phone');
  });
});

test('unmatched text answers 200 with the lab help and changes nothing', async () => {
  await withChat(async (base) => {
    const before = await (await fetch(`${base}/api/state`)).json();
    const r = await post(base, { message: 'fly me to the moon' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.match(j.reply, /fare|book|sign in|ladder/i);
    const after = await (await fetch(`${base}/api/state`)).json();
    assert.equal(after.rung, before.rung);
    assert.equal(after.history.length, before.history.length);
  });
});

test('bad and empty messages are 400 bad_message', async () => {
  await withChat(async (base) => {
    assert.equal((await post(base, { message: '' })).status, 400);
    assert.equal((await post(base, {})).status, 400);
    assert.equal((await post(base, { message: 'ok' })).status, 200);
  });
});

test('the chat makes no outbound request: netguard attempts stay at zero across turns', async () => {
  const { installNetguard, netguardAttempts } = await import('../src/netguard.js');
  installNetguard();
  const before = netguardAttempts().length;
  await withChat(async (base) => {
    await post(base, { message: "What's the fare to Denver?" });
    await post(base, { message: 'Sign in' });
    await post(base, { message: 'Book the $900 upgrade' });
    await post(base, { message: 'gibberish' });
    assert.equal(netguardAttempts().length - before, 0);
  });
});

test('an amount-less booking phrase asks for the amount instead of guessing; the fare quote reads the engine tiers', async () => {
  await withChat(async (base) => {
    const before = await (await fetch(`${base}/api/state`)).json();
    const j = await (await post(base, { message: 'send help' })).json();
    assert.equal(j.ok, false);
    assert.match(j.reply, /how much|amount/i);
    const after = await (await fetch(`${base}/api/state`)).json();
    assert.equal(after.history.length, before.history.length, 'nothing ran');
    // The fare quote names the engine's own tiers (from the session snapshot, not a literal).
    const fare = await (await post(base, { message: "What's the fare to Denver?" })).json();
    assert.match(fare.reply, /up to \$300/);
    assert.match(fare.reply, /up to \$600/);
  });
});
