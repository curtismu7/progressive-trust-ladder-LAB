import React from 'react';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App.jsx';
import { createApi } from '../src/api.js';
import { setJsonView } from '../src/components/JsonPane.jsx';
import { createFakeServer } from './fakeServer.js';
import { AIRLINE, findRetiredNames } from '../../server/src/brand/airlineBrand.js';
import { OVERRIDE_BRAND } from '../../server/test/brandFixtures.js';

afterEach(() => cleanup());
// The Form | JSON choice is shared module state (and persisted): every test starts in the Form view.
beforeEach(() => setJsonView('form'));
const setup = () => {
  const fake = createFakeServer();
  const api = createApi(fake.fetchImpl);
  const user = userEvent.setup();
  return { fake, user, ...render(<App api={api} />) };
};

describe('the page', () => {
  it('opens on the MOCK modal (no banner) and shows the four rungs with rung 0 current', async () => {
    setup();
    const modal = await screen.findByTestId('mode-modal');
    expect(modal).toHaveAttribute('data-mode', 'mock');
    expect(modal.textContent).toMatch(/^MOCKSimulated: no real company, no PingOne tenant, no real money/);
    expect(modal.textContent).toMatch(/every proof is minted by this lab/);
    expect(modal.textContent).toMatch(/mock phone is same-origin, so the requester can reach it/);
    expect(modal.textContent).not.toMatch(/bank|airline/i); // the modal line is the same on every vertical
    expect(findRetiredNames(modal.textContent)).toEqual([]);
    expect(screen.queryByTestId('banner')).toBeNull();
    expect(document.querySelector('main > .banner')).toBeNull();
    const intro = await screen.findByText(new RegExp(`^At ${AIRLINE.name},`));
    expect(findRetiredNames(intro.textContent)).toEqual([]);
    const ladder = screen.getByRole('list', { name: 'Trust ladder' });
    expect(within(ladder).getAllByRole('listitem')).toHaveLength(4);
    expect(within(ladder).getAllByRole('listitem')[0]).toHaveAttribute('aria-current', 'step');
  });

  it('a colleague cast.brand override wins in the rendered story', async () => {
    render(<App api={createApi(createFakeServer(OVERRIDE_BRAND).fetchImpl)} />);
    expect(await screen.findByText(new RegExp(`^At ${OVERRIDE_BRAND},`))).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`^At ${AIRLINE.name},`))).not.toBeInTheDocument();
  });

  it('Got it closes the modal, and it stays away for the rest of the session', async () => {
    const { user } = setup();
    await user.click(await screen.findByTestId('mode-modal-ok'));
    expect(screen.queryByTestId('mode-modal')).toBeNull();
    cleanup();
    render(<App api={createApi(createFakeServer().fetchImpl)} />);
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByTestId('mode-modal')).toBeNull();
  });

  it('signs in, shows the rung, and never shows a redirect login', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Sign in: done. Rung 1 (Member signed in).');
    expect(screen.getByRole('heading', { name: 'Your trust level: Member signed in' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(document.body.innerHTML).not.toMatch(/authorize\?|response_mode=/);
  });

  it('a refused payment says why, in plain language, with the rung', async () => {
    const { user } = setup();
    await screen.findByRole('button', { name: 'Sign in' });
    await user.click(screen.getByRole('button', { name: 'Send payment' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Payment: Not enough trust for this payment yet. Rung 0.');
  });

  it('the mock phone lists a request and removes it when the phone approves', async () => {
    const { user, fake } = setup();
    fake.state.rung = 2;
    const amount = screen.getByLabelText(/Amount/);
    await user.clear(amount);
    await user.type(amount, '800');
    await user.click(await screen.findByRole('button', { name: 'Ask phone to approve' }));
    const approve = await screen.findByRole('button', { name: 'Approve on phone' });
    await user.click(approve);
    expect(await screen.findByText('No requests waiting.')).toBeInTheDocument();
  });

  it('text from the server is shown as text, never as markup', async () => {
    const hostile = '<img src=x onerror="alert(1)">';
    const fake = createFakeServer();
    fake.state.rung = 0;
    const api = createApi(async (url, init) => {
      if (init?.method === 'POST' && url === '/api/transact') {
        return { status: 422, json: async () => ({ ok: false, reason: hostile, rung: 0 }) };
      }
      return fake.fetchImpl(url, init);
    });
    const user = userEvent.setup();
    render(<App api={api} />);
    await user.click(await screen.findByRole('button', { name: 'Send payment' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Refused (<img src=x onerror="alert(1)">)');
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  it('presenter mode turns on large text, hides the raw trace and has no banner', async () => {
    const { user, container } = setup();
    const toggle = await screen.findByRole('button', { name: /Presenter mode/ });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('.app')).toHaveClass('app--presenter');
    expect(screen.queryByTestId('banner')).toBeNull();
    expect(container.querySelector('.card--raw')).not.toBeNull(); // hidden by CSS in presenter mode, still in the DOM
  });

  it('the P key toggles presenter mode, Esc leaves it, and modifier keys and typing in a field do not', async () => {
    sessionStorage.setItem('ptl-mode-seen-mock', '1'); // an open modal swallows keys (Esc closes it first): start with it already dismissed
    const { container } = setup();
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByTestId('mode-modal')).toBeNull();
    const app = () => container.querySelector('.app');
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    fireEvent.keyDown(window, { key: 'p', altKey: true });
    expect(app()).not.toHaveClass('app--presenter');
    fireEvent.keyDown(screen.getByLabelText(/Amount/), { key: 'p' });
    expect(app()).not.toHaveClass('app--presenter');
    fireEvent.keyDown(window, { key: 'p' });
    expect(app()).toHaveClass('app--presenter');
    expect(screen.queryByTestId('banner')).toBeNull();
    fireEvent.keyDown(screen.getByLabelText(/Amount/), { key: 'Escape' });
    expect(app()).not.toHaveClass('app--presenter');
    fireEvent.keyDown(window, { key: 'P' });
    expect(app()).toHaveClass('app--presenter');
  });
});

describe('the Mock | Live mode dropdown', () => {
  it('shows Mock on, Real is off with the server reason while unavailable, and a press does nothing', async () => {
    const { user } = setup();
    const modeSelect = await screen.findByTestId('mode-select');
    const live = modeSelect.querySelector('option[value="real"]');
    expect(modeSelect).toHaveValue('mock');
    expect(screen.getByTestId('mode')).toHaveTextContent(/^Mock$/); // the shell-bar MOCK badge
    expect(screen.getByTestId('mode')).toHaveAttribute('title', 'Mode: mock (offline)');
    expect(screen.getByTestId('live-note')).toBeEmptyDOMElement();
    await waitFor(() => expect(live).toBeDisabled()); // the server's /api/info says Real is unavailable
    expect(live.getAttribute('title')).toMatch(/not available in this lab/); // with the how-to tooltip
    await user.selectOptions(modeSelect, 'real'); // a disabled option cannot be chosen
    expect(screen.getByTestId('live-note')).toBeEmptyDOMElement(); // a refused Real sends nothing and changes nothing
    expect(modeSelect).toHaveValue('mock');
    expect(screen.getByTestId('mode-modal')).toHaveAttribute('data-mode', 'mock'); // a refused Real never turns the modal to REAL
    await waitFor(() => expect(screen.getByTestId('live-note')).toBeEmptyDOMElement());
  });
});

describe('buttons that cannot act', () => {
  it('are aria-disabled rather than disabled, keep focus, and do nothing when pressed', async () => {
    const { user } = setup();
    const stepUp = await screen.findByRole('button', { name: 'Step-up check' });
    expect(stepUp).toHaveAttribute('aria-disabled', 'true');
    expect(stepUp).not.toBeDisabled();
    stepUp.focus();
    await user.keyboard('{Enter}');
    expect(stepUp).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Your trust level: Guest browsing' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Nothing sent yet.');
  });

  it('the diagram Stop button is aria-disabled until Simulate runs', async () => {
    setup();
    const stop = await screen.findByRole('button', { name: 'Stop' });
    expect(stop).toHaveAttribute('aria-disabled', 'true');
    expect(stop).not.toBeDisabled();
  });
});

describe('the minted proofs and the trace', () => {
  it('after sign-in the proofs panel shows the sub and acr, labelled MOCK', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    const signin = await screen.findByTestId('proof-signin');
    expect(within(signin).getByText('customer')).toBeInTheDocument();
    expect(within(signin).getByText('mock:single')).toBeInTheDocument();
    expect(within(signin).getByText(/Sign-in proof \(MOCK\)/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Minted proofs (MOCK)' })).toBeInTheDocument();
    expect(within(screen.getByTestId('proof-stepup')).getByText('Not minted yet.')).toBeInTheDocument();
  });

  it('the trace renders hostile text as text in both views: no element is created and no script runs', async () => {
    const fake = createFakeServer();
    const hostile = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
    const api = createApi(async (url, init) => {
      const r = await fake.fetchImpl(url, init);
      if (url === '/api/state') return { status: 200, json: async () => ({ ...(await r.json()), trace: [{ n: 1, method: 'POST', path: hostile, status: 422, reason: hostile, traceparent: null }] }) };
      return r;
    });
    const user = userEvent.setup();
    render(<App api={api} />);
    const checkText = async () => {
      const trace = await screen.findByTestId('trace');
      expect(trace.textContent).toContain('<img src=x onerror=');
      expect(trace.textContent).toContain('<script>window.__pwned=2</script>');
      expect(trace.querySelector('img,script')).toBeNull();
      expect(document.querySelector('img[src="x"], script[src]')).toBeNull();
      expect(window.__pwned).toBeUndefined();
    };
    await screen.findByTestId('trace');
    expect(screen.getByTestId('trace-box')).toHaveAttribute('data-view', 'form');
    await checkText();
    await user.click(within(screen.getByTestId('trace-box')).getByRole('button', { name: 'JSON' }));
    expect(screen.getByTestId('trace-box')).toHaveAttribute('data-view', 'raw');
    await checkText();
  });

  it('the proofs are JSON panes with a Form | JSON toggle: the claims show in the Form view and as JSON text in the JSON view', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    const signin = await screen.findByTestId('proof-signin');
    expect(within(signin).getByRole('button', { name: 'Form' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(signin).getByRole('button', { name: 'JSON' }));
    const pane = signin.querySelector('pre.json--raw');
    expect(pane).not.toBeNull();
    expect(pane.textContent).toContain('"acr": "mock:single"');
    expect(pane.textContent).toContain('"iss": "https://mock-issuer.example"');
  });
});

describe('the flow diagram', () => {
  it('loads the diagram by name and walks its steps on Simulate', async () => {
    const { user } = setup();
    const sim = await screen.findByRole('button', { name: 'Simulate' });
    await waitFor(() => expect(sim).not.toHaveAttribute('aria-disabled'));
    await user.click(sim);
    expect(await screen.findByTestId('caption')).toHaveTextContent('Step 1 of 5: Sign in: rung 0 to rung 1.');
    expect(screen.getByRole('button', { name: 'Reset diagram' })).not.toHaveAttribute('aria-disabled');
  });
});


describe('the agent chat drives the lab (rule 31, sweep §5)', () => {
  it('a fresh load shows the chat panel first in main, above the ladder', async () => {
    setup();
    const chat = await screen.findByTestId('chat-panel');
    const main = document.querySelector('main');
    const kids = [...main.children];
    expect(kids.indexOf(chat)).toBeLessThan(kids.findIndex((n) => n.tagName === 'P' && n.className.includes('head__intro')));
    expect(within(chat).getByTestId('chat-note')).toHaveTextContent(/SIMULATED/i);
  });

  it('a starter sends and the reply quotes the engine; the typed box sends too', async () => {
    const { user } = setup();
    const chat = await screen.findByTestId('chat-panel');
    await user.click(within(chat).getAllByTestId('chat-starter')[0]);
    expect(await within(chat).findByText('Fake chat reply for testing.')).toBeInTheDocument();
    await user.type(within(chat).getByTestId('chat-input'), 'Book a $150 seat');
    await user.click(within(chat).getByTestId('chat-send'));
    expect(await within(chat).findAllByText('Fake chat reply for testing.').then((x) => x.length)).toBe(2);
  });

  it('the chat survives a failing /api/chat (error line, not a thrown promise)', async () => {
    const fake = createFakeServer();
    const api = createApi(async (url, init = {}) => {
      if (String(url) === '/api/chat' && init.method === 'POST') return { status: 400, json: async () => ({ error: 'bad_message', message: 'The message is empty.' }) };
      return fake.fetchImpl(url, init);
    });
    const user = userEvent.setup();
    render(<App api={api} />);
    const chat = await screen.findByTestId('chat-panel');
    await user.type(within(chat).getByTestId('chat-input'), 'x');
    await user.click(within(chat).getByTestId('chat-send'));
    expect(await within(chat).findByTestId('chat-msg-agent')).toHaveTextContent(/empty/);
  });

  it('the ladder cards stay on the page below the chat', async () => {
    setup();
    await screen.findByTestId('chat-panel');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send payment' })).toBeInTheDocument();
  });
});
