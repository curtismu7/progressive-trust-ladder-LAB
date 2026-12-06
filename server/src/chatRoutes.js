// The chat route (rule 31): POST /api/chat + GET /api/chat/meta, mounted beside the session
// routes (same loopback Host check, same-origin writes and JSON body limit). The interpreter
// drives the SAME session instance the routes drive; the engine picks the rung, never the chat.
// Mock only: this lab refuses Real (no live provider), so meta says mock with the how-to.
import { mockTurn } from './chatMock.js';
import { AGENT_LIMITS } from './chatAgent.js';

const ENV_PREFIX = 'PTL';

export function mountChat(api, { session }) {
  api.get('/chat/meta', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      mode: 'mock',
      agent: { configured: false, model: null, reason: `This lab is mock only (live is refused — no live provider): ${ENV_PREFIX}_ANTHROPIC_API_KEY has no effect. Mock chat needs no key.` },
      limits: { messageChars: AGENT_LIMITS.messageChars },
    });
  });

  api.post('/chat', (req, res) => {
    const out = mockTurn({ message: req.body?.message }, { session });
    if (out.error) return res.status(out.error.status).json({ error: out.error.code, message: out.error.message });
    return res.json({ mode: 'mock', reply: out.reply, ok: out.ok, ...(out.run ? { run: out.run } : {}) });
  });
}
