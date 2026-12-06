import React, { useCallback, useEffect, useState } from 'react';
import ShelfLink from "./components/ShelfLink.jsx";
import Json from "./components/JsonPane.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import TopMenu, { applyFontSize } from './top-menu/TopMenu.jsx';
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import ChatPanel from './chat-agent/ChatPanel.jsx';
// Opened from Customer Agent LAB (UC23 routes here): strip first in the page + header Back only; nothing is preselected.
import ReturnLink from "./return-link/ReturnLink.jsx";
import { createApi } from './api.js';
import { RUNG_NAMES as DEFAULT_NAMES, RUNG_NEEDS as DEFAULT_NEEDS, OUTCOME_TEXT, reasonText } from './copy.js';
import { DiagramPanel } from './Diagram.jsx';
import ModeModal from './mode-modal/ModeModal.jsx';

const PHONE_POLL_MS = 2000;
// Rule 2: the Real-or-mock modal (shared mode-modal) says what is simulated when the page opens. The lab is always Mock (Live is refused), so the mode is fixed.
const MODE_LINES = {
  mock: 'Simulated: no real company, no PingOne tenant, no real money, and every proof is minted by this lab. The mock phone is same-origin, so the requester can reach it: this lab does not show a separate approval channel.',
};
const LIVE_FALLBACK = 'Live mode is not available in this lab: it has no live provider or tenant to talk to. It stays in Mock, which runs fully offline.';
const TYPING = /^(INPUT|TEXTAREA|SELECT)$/;

const DEFAULT_API = createApi();

const THEME_KEY = "ptl.theme";
const THEMES = ["auto", "light", "dark"];
function initialTheme() {
  try { const t = localStorage.getItem(THEME_KEY); if (THEMES.includes(t)) return t; } catch { /* storage blocked */ }
  return "auto";
}
const FONT_KEY = "ptl.font";
function initialFontStep() {
  try { const f = localStorage.getItem(FONT_KEY); return ["S", "M", "L"].includes(f) ? f : "M"; } catch { return "M"; }
}

// The words used when no story pack has loaded yet. The story from /api/story (the customer's vertical) replaces them.
const DEFAULT_WORDS = {
  subtitle: 'A personal agent earns more trust as risk and the amount rise. Each rung needs its own proof.',
  ladderLabel: 'Your rung', paymentHeading: 'Risk and payment', phoneHeading: 'Mock phone (approver)',
  phoneNote: "This stands in for the customer's device. It is the only place a request is approved or denied.",
  pay: 'Pay', outcome: OUTCOME_TEXT,
};

// The chat panel's session, shared by the chat-agent kit (rule 31). Starters in the visitor's
// words; the note says what Mock does here (this lab is mock only: the chat sends the request,
// the ENGINE picks the rung, and the phone card approves).
const CHAT_STARTERS = [
  "What's the fare to Denver?",
  'Book a $150 seat',
  'Book the $900 upgrade',
  'Do the step-up check',
];
// The e2e spec drives the ladder card's own buttons by accessible name; a chat starter whose text
// contains 'Step-up check' made those locators ambiguous (strict mode). The ladder card keeps its
// button; the starter text stays the agent's wording. The spec scopes its clicks instead.

const CHAT_NOTE = {
  mock: 'SIMULATED booking agent. No model is called: it reads your message, sends the amount and the request to the same ladder engine the cards drive, and relays what the ENGINE decided. It never picks the rung and never approves its own phone request.',
  real: 'SIMULATED agent. This lab is mock only (live is refused — no live provider), so the chat runs the same mock engine whatever the toggle says.',
};
// The kit's onSend spreads its return into the agent message: adapt the API's { status, data } to
// { text, run, error } — an error status renders as a chat error line, never a thrown promise.
async function chatSend(api, message, onDone) {
  const r = await api.chat(message);
  if (r.status !== 200) return { error: true, text: r.data?.message || r.data?.error || `The chat failed (HTTP ${r.status}).` };
  onDone?.();
  const run = r.data?.run
    ? { ...r.data.run, ok: Boolean(r.data.run.ok), headline: r.data.run.call === 'none' ? (r.data.ok ? 'answered' : 'asked') : r.data.run.call, detail: r.data.run.rungName }
    : null;
  return { text: r.data.reply ?? '', run };
}

export function App({ api = DEFAULT_API } = {}) {
  const [snap, setSnap] = useState(null);
  const [phone, setPhone] = useState([]);
  const [presenter, setPresenter] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [track, setTrack] = useState(null);
  useEffect(() => { api.talkTrack().then((r) => { setTrack(r.data && typeof r.data.text === 'string' ? r.data : { text: '' }); }).catch(() => setTrack({ text: '' })); }, [api]);
  const [amount, setAmount] = useState('800');
  const [stepTo, setStepTo] = useState('1');
  const [stepReason, setStepReason] = useState('');
  const [last, setLast] = useState(null); // { ok, text, raw }
  const [loadError, setLoadError] = useState(null);
  const [customer, setCustomer] = useState(null); // { name, vertical, brand } from customer.config.json, or null
  const [story, setStory] = useState(null); // the vertical's pack (server-rendered text), or null before it loads
  const [liveNote, setLiveNote] = useState(null); // the refusal text shown after Real is refused; null while Mock is simply on
  const [liveMessage, setLiveMessage] = useState(LIVE_FALLBACK);
  const [modeInfo, setModeInfo] = useState(null); // GET /api/info; null = not known yet
  const [resetSignal, setResetSignal] = useState(0); // raised by Reset; the diagram puts its boxes back
  const [theme, setTheme] = useState(initialTheme);
  const [fontStep, setFontStep] = useState(initialFontStep);

  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);

  const pickTheme = (next) => {
    try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ }
    setTheme(next);
  };

  useEffect(() => {
    applyFontSize(fontStep);
    try { localStorage.setItem(FONT_KEY, fontStep); } catch { /* not remembered */ }
  }, [fontStep]);

  const refresh = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api.state(), api.pending()]);
      if (s.data) setSnap(s.data);
      if (p.data) setPhone(p.data.pending || []);
      setLoadError(null);
    } catch {
      setLoadError('The demo server is not answering. Start it, then reload.');
    }
  }, [api]);

  useEffect(() => { refresh(); }, [refresh]);
  // The customer's brand colour is applied as CSS tokens on the root (--brand, --brand-on); nothing else is restyled.
  useEffect(() => {
    api.config().then((r) => {
      if (r.data && r.data.live && typeof r.data.live.message === 'string') setLiveMessage(r.data.live.message);
      const c = r.data && r.data.customer;
      if (!c) return;
      setCustomer(c);
      const style = document.documentElement.style;
      if (c.brand) { style.setProperty('--brand', c.brand.primary); style.setProperty('--brand-on', c.brand.on); } else { style.removeProperty('--brand'); style.removeProperty('--brand-on'); }
    }).catch(() => { /* the defaults stay */ });
    // Rule 19: the server's /api/info decides whether Real is available and, when it is not, says why.
    api.modeInfo().then((r) => { if (r.data && r.data.realAvailable === false) setModeInfo(r.data); }).catch(() => { /* the toggle still works against the fallback */ });
  }, [api]);
  // Rule 19: switching calls POST /api/mode. Real is refused here (409 with the server's reason); Mock always works.
  const switchMode = useCallback(async (source) => {
    const r = await api.setMode(source);
    if (r.status >= 400) { setLiveNote(r.data?.message || liveMessage); return; }
    setLiveNote(null);
    await refresh();
  }, [api, liveMessage, refresh]);
  // Every 2 s the page ticks the server: window checks and the requester's CIBA poll (at most once per 5 s interval).
  // Reads (GET) change nothing on the server; the tick is the only periodic write.
  useEffect(() => {
    const id = setInterval(async () => {
      try {
        const t = await api.tick();
        if (t.data && t.data.state && typeof t.data.state === 'object') setSnap(t.data.state);
        const p = await api.pending();
        if (p.data) setPhone(p.data.pending || []);
      } catch { /* the next tick tries again */ }
    }, PHONE_POLL_MS);
    return () => clearInterval(id);
  }, [api]);

  // Presenter mode from the keyboard: P toggles, Esc leaves. Modifier combinations (Ctrl, Cmd, Alt) are the browser's, and a key typed
  // into a field is text, so neither toggles anything.
  useEffect(() => {
    const on = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') { setPresenter(false); return; }
      const t = e.target;
      if (t && (TYPING.test(t.tagName) || t.isContentEditable)) return;
      if (e.key === 'p' || e.key === 'P') setPresenter((v) => !v);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  useEffect(() => {
    api.story().then((r) => { if (r.data && Array.isArray(r.data.rungs)) setStory(r.data); }).catch(() => { /* the defaults stay */ });
  }, [api]);

  // When the phone's answer reaches the requester, say so in the status line (the poll may run without a click).
  const outcome = snap ? snap.cibaOutcome : null;
  useEffect(() => {
    if (!outcome) return;
    setLast({ ok: outcome === 'approved', text: words.outcome[outcome] || `The approval ended: ${reasonText(outcome)}.`, raw: null });
  }, [outcome]);

  // Every action goes through one path: the server's answer becomes the status line, and the state is re-read from it.
  async function act(call, label) {
    try {
      const r = await call();
      const d = r.data || {};
      if (d.state && typeof d.state === 'object') setSnap(d.state);
      const ok = Boolean(d.ok);
      let text;
      if (ok) text = `${label}: done. Rung ${d.rung} (${names[d.rung]}).`;
      else if (d.reason) text = `${label}: ${reasonText(d.reason)}. Rung ${d.rung ?? '?'}.`;
      else text = `${label}: ${d.message || 'the request was not accepted'}.`;
      setLast({ ok, text, raw: d });
      await refresh();
    } catch {
      setLast({ ok: false, text: `${label}: the server did not answer.`, raw: null });
    }
  }

  // Reset: the server clears the rung, history, proofs, phone list and trace; the diagram boxes go back in place with it.
  async function resetAll() {
    await act(() => api.reset(), 'Reset');
    setResetSignal((n) => n + 1);
  }

  const rung = snap ? snap.rung : 0;
  const names = story ? story.rungs.map((r) => r.name) : DEFAULT_NAMES;
  const needs = story ? story.rungs.map((r) => r.needs) : DEFAULT_NEEDS;
  const words = story ? { subtitle: story.subtitle, ladderLabel: story.ui.ladderLabel, paymentHeading: story.ui.paymentHeading, phoneHeading: story.ui.phoneHeading, phoneNote: story.ui.phoneNote, pay: story.vocab.pay, outcome: story.ui.outcome } : DEFAULT_WORDS;
  const trace = snap ? snap.trace : [];

  return (
    <div className={presenter ? 'app app--presenter' : 'app'}>
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo" aria-hidden="true">PT</span>
          <h1>Progressive trust ladder LAB</h1>
          <span className="shell-badge" data-testid="mode" title="Mode: mock (offline)">Mock</span>
        </span>
        <nav className="shell-nav" aria-label="Pages">
          <a href="#main" aria-current="page">Trust ladder</a>
        </nav>
        <TopMenu
          mode={{ value: 'mock', onChange: switchMode, realAvailable: modeInfo ? modeInfo.realAvailable : null, realHint: modeInfo?.realReason || liveMessage }}
          theme={{ value: theme, onChange: pickTheme }}
          fontSize={{ value: fontStep, onChange: setFontStep }}
          present={{ active: presenter, onToggle: () => setPresenter((v) => !v), label: 'Presenter mode: on (Esc)' }}
          talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
          help={{ href: 'https://github.com/curtismu7/progressive-trust-ladder-LAB#readme' }}
          version={modeInfo?.version || null}
          onReset={resetAll}
        >
          <ShelfLink />
          <VerifyMark id="progressive-trust-ladder" />
        </TopMenu>
        {/* Sign in here is a mock in-page ladder rung in the card below, not a real authentication flow, so it stays outside the menu. */}
      </header>
      <main id="main" tabIndex={-1}>
        <ReturnLink app="progressive-trust-ladder" />
        {/* Rule 31: the chat is the lab's front door — the first thing in main. */}
        <ChatPanel mode="mock" starters={CHAT_STARTERS} note={CHAT_NOTE} onSend={(message) => chatSend(api, message, refresh)} />
        <p className="muted head__intro">{words.subtitle}</p>
        {customer && customer.name ? <p className="muted" data-testid="customer-name">For <span className="customer">{customer.name}</span>.</p> : null}
        <p className="notice" aria-live="polite" data-testid="live-note">{liveNote}</p>
        {loadError && <p role="alert" className="result" data-ok="false">{loadError}</p>}

        <div className="grid">
          <section className="card" aria-labelledby="ladder-h">
            <h2 id="ladder-h">{words.ladderLabel}: {names[rung]}</h2>
            <ol className="ladder" aria-label="Trust ladder">
              {names.map((name, i) => (
                <li key={name} className="ladder__rung" data-rung={i} data-reached={i <= rung ? 'true' : 'false'} aria-current={i === rung ? 'step' : undefined}>
                  <strong>{i}</strong> {name}
                  <div className="muted">{needs[i]}</div>
                </li>
              ))}
            </ol>
            <div className="row">
              <Act className="primary" off={rung !== 0} onAct={() => act(() => api.signIn(), 'Sign in')}>Sign in</Act>
              <Act off={rung !== 1} onAct={() => act(() => api.stepUp(), 'Step-up')}>Step-up check</Act>
            </div>
            <p className="muted">Sign-in is a mock. No redirect: the proof is minted here.</p>
          </section>

          <section className="card" aria-labelledby="risk-h">
            <h2 id="risk-h">{words.paymentHeading}</h2>
            <label htmlFor="risk">Mock risk score: <span data-testid="risk-value">{snap ? snap.risk : 0}</span></label>
            <input id="risk" type="range" min="0" max="100" step="1" value={snap ? snap.risk : 0}
              onChange={(e) => act(() => api.setRisk(Number(e.target.value)), 'Risk')} />
            <p className="muted">Risk raises the rung a payment needs. A lower score never lowers your rung.</p>

            <form onSubmit={(e) => { e.preventDefault(); act(() => api.transact(Number(amount)), 'Payment'); }} noValidate>
              <label htmlFor="amount">Amount (USD, 1 to 1000)</label>
              <input id="amount" type="number" min="1" max="1000" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <div className="row">
                <button type="submit" className="primary">Send payment</button>
                <button type="button" onClick={() => act(() => api.requestApproval(Number(amount)), 'Approval request')}>Ask phone to approve</button>
              </div>
            </form>
            <div className="result" role="status" aria-live="polite" data-ok={last ? String(last.ok) : undefined}>
              {last ? last.text : 'Nothing sent yet.'}
            </div>
          </section>

          <section className="card" aria-labelledby="phone-h">
            <h2 id="phone-h">{words.phoneHeading}</h2>
            <p className="muted">{words.phoneNote}</p>
            {phone.length === 0 ? <p className="muted">No requests waiting.</p> : (
              <ul className="phone-list" aria-label="Requests waiting for the phone">
                {phone.map((p) => (
                  <li key={p.authReqId} className="phone-item">
                    <div>{words.pay} <strong>${p.binding.replace(/^\$/, '')}</strong> <span className="muted">(expires in {p.expiresIn}s)</span></div>
                    <div className="row">
                      <button type="button" onClick={() => act(() => api.phoneDecide(p.authReqId, 'approve'), 'Phone approve')}>Approve on phone</button>
                      <button type="button" className="danger" onClick={() => act(() => api.phoneDecide(p.authReqId, 'deny'), 'Phone deny')}>Deny on phone</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card" aria-labelledby="hist-h">
            <h2 id="hist-h">Rung history</h2>
            {snap && snap.history.length ? (
              <ol className="history">
                {snap.history.map((h, i) => (
                  <li key={`${h.at}-${i}`}>{h.from} to {h.to}: {h.reason} <span className="muted">({h.direction}{h.explicit ? ', explicit' : ''})</span></li>
                ))}
              </ol>
            ) : <p className="muted">No changes yet.</p>}
            <form onSubmit={(e) => {
              e.preventDefault();
              if (!stepReason.trim()) { setLast({ ok: false, text: 'Step down: a reason is required to step down.', raw: null }); return; }
              act(() => api.deescalate(Number(stepTo), stepReason), 'Step down');
            }} noValidate>
              <label htmlFor="stepTo">Step down to</label>
              <select id="stepTo" value={stepTo} onChange={(e) => setStepTo(e.target.value)}>
                {names.map((n, i) => <option key={n} value={i}>{i}: {n}</option>)}
              </select>
              <label htmlFor="stepReason">Reason (required)</label>
              <input id="stepReason" type="text" maxLength={200} value={stepReason} onChange={(e) => setStepReason(e.target.value)} />
              <div className="row"><button type="submit">Step down</button></div>
            </form>
          </section>
        </div>

        <section className="card card--raw" aria-labelledby="raw-h">
          <h2 id="raw-h">Raw trace</h2>
          <p className="muted">Each state change, with its traceparent. Shown as text.</p>
          <Json value={trace.length ? trace.slice(-8) : 'No calls yet.'} label="Raw trace" testId="trace" hot={['rungBefore', 'rungAfter', 'status']} />
          {last && last.raw ? <Json value={last.raw} label="Last response" hot={['ok', 'rung', 'rungAfter']} /> : null}
        </section>

        <section className="card card--raw" aria-labelledby="proof-h">
          <h2 id="proof-h">Minted proofs (MOCK)</h2>
          <p className="muted">These claims are minted by this demo's server, not by a real issuer. Shown as text.</p>
          <ProofList proofs={snap ? snap.proofs : null} />
        </section>

        <TalkTrack text={track && typeof track.text === 'string' ? track.text : ''} />

        <section className="card" aria-labelledby="diagram-h">
          <h2 id="diagram-h">How the ladder works</h2>
          <DiagramPanel api={api} resetSignal={resetSignal} />
        </section>
      </main>
      <ModeModal mode="mock" lines={MODE_LINES} storageKey="ptl-mode" />
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={(track && typeof track.text === 'string') ? [{ id: 's1', title: 'Talk track', say: track.text }] : []} />
    </div>
  );
}

// Helper components, defined after App.
// A button that cannot act right now is aria-disabled, not disabled: it keeps keyboard focus and a press does nothing.
const Act = ({ off, onAct, children, ...rest }) => (
  <button type="button" aria-disabled={off ? 'true' : undefined} onClick={() => { if (!off) onAct(); }} {...rest}>{children}</button>
);

// The talk track is text from the server, rendered as text inside <pre>. It is never parsed as HTML.
function TalkTrack({ text = '' }) {
  return (
    <section className="card" aria-labelledby="talk-h">
      <h2 id="talk-h">Talk track</h2>
      <p className="muted">What to say at each rung, and the presenter path. Shown as text.</p>
      {text ? <pre data-testid="talk-track">{text}</pre> : <p className="muted">The talk track is not available.</p>}
    </section>
  );
}
// The claims this demo minted (MOCK). Values come from the server state and are rendered as text.
function ProofList({ proofs }) {
  const rows = [['Sign-in proof', proofs && proofs.signIn], ['Step-up proof', proofs && proofs.stepUp]];
  return rows.map(([title, c]) => (
    <div key={title} data-testid={title === 'Sign-in proof' ? 'proof-signin' : 'proof-stepup'}>
      <h3>{title} (MOCK)</h3>
      {c ? <Json value={c} label={`${title} (MOCK)`} hot={['acr']} /> : <p className="muted">Not minted yet.</p>}
    </div>
  ));
}

