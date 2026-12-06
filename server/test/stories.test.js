// Story packs (rule 10): three fictional verticals, every token defined in every vertical, a broken pack refused, and the ladder
// said in each vertical's words. The token check here reads the raw files, so it does not trust the loader.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadStories, renderStory, checkStoryShape, STORY_DIR, DEFAULT_VERTICAL } from '../src/stories.js';
import { loadTalkTrackData, renderTalkTrack } from '../src/talkTrack.js';
import { spawn, execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { AIRLINE, findRetiredNames } from '../src/brand/airlineBrand.js';

const TOKEN = /\{\{\s*([a-z]+)\.([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;
const rawPacks = () => fs.readdirSync(STORY_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => ({
  file: f, raw: JSON.parse(fs.readFileSync(path.join(STORY_DIR, f), 'utf8')),
}));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptl-stories-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('exactly four fictional vertical packs load: airlines, bank, healthcare and travel', () => {
  const packs = loadStories();
  assert.deepEqual([...packs.keys()].sort(), ['airlines', 'bank', 'healthcare', 'travel']);
  assert.equal(rawPacks().length, 4);
});

test('a token in ANY vertical must resolve: every {{cast.*}} and {{vocab.*}} in the raw files has a defined value', () => {
  for (const { file, raw } of rawPacks()) {
    const text = JSON.stringify(raw);
    const found = [...text.matchAll(TOKEN)].map((m) => ({ kind: m[1], key: m[2] }));
    assert.ok(found.length > 0, `${file} uses tokens`);
    for (const { kind, key } of found) {
      assert.ok(['cast', 'vocab'].includes(kind), `${file}: token kind ${kind}`);
      const shared = file === 'airlines.json' && kind === 'vocab' && key === 'firm' ? AIRLINE.name : undefined;
      const value = raw[kind]?.[key] ?? shared;
      assert.ok(typeof value === 'string' && value.trim(), `${file}: {{${kind}.${key}}} is undefined`);
    }
    // No brace pair survives outside the strict token form.
    assert.equal(text.replace(TOKEN, '').includes('{{'), false, `${file}: malformed token`);
  }
});

test('every vertical renders with no token left and passes the shape checks', () => {
  for (const { file, raw } of rawPacks()) {
    const { story, errors } = renderStory(file === 'airlines.json'
      ? { ...raw, vocab: { firm: AIRLINE.name, ...raw.vocab } }
      : raw, file);
    assert.deepEqual(errors, [], file);
    assert.deepEqual(checkStoryShape(story, file), [], file);
    assert.equal(JSON.stringify(story).includes('{{'), false, `${file} rendered`);
  }
});

test('the loader refuses a pack with an undefined token, naming the token and the field', () => {
  const bad = { ...JSON.parse(fs.readFileSync(path.join(STORY_DIR, 'bank.json'), 'utf8')), id: 'bad' };
  bad.subtitle = 'Your {{vocab.nope}} earns trust.';
  const badDir = fs.mkdtempSync(path.join(dir, 'undef-'));
  fs.writeFileSync(path.join(badDir, 'bad.json'), JSON.stringify(bad));
  assert.throws(() => loadStories(badDir), /undefined token \{\{vocab\.nope\}\}/);
});

test('the loader refuses an unknown token kind, a malformed token, and a token inside a vocab value', () => {
  const base = JSON.parse(fs.readFileSync(path.join(STORY_DIR, 'bank.json'), 'utf8'));
  const cases = [
    [{ ...base, id: 'bad', title: '{{ui.org}}' }, /unknown token kind "ui"/],
    [{ ...base, id: 'bad', title: 'Use {{cast.}} here' }, /malformed token/],
    [{ ...base, id: 'bad', vocab: { ...base.vocab, org: 'Use {{cast.agent}}' } }, /must not hold a token/],
  ];
  for (const [pack, pattern] of cases) {
    const d = fs.mkdtempSync(path.join(dir, 'case-'));
    fs.writeFileSync(path.join(d, 'bad.json'), JSON.stringify(pack));
    assert.throws(() => loadStories(d), pattern);
  }
});

test('a pack with the wrong rung count, a duplicate rung name, or a file name that does not match its id is refused', () => {
  const base = JSON.parse(fs.readFileSync(path.join(STORY_DIR, 'bank.json'), 'utf8'));
  const three = { ...base, id: 'bad', rungs: base.rungs.slice(0, 3) };
  const dupe = { ...base, id: 'bad', rungs: base.rungs.map((r) => ({ ...r, name: 'Same' })) };
  for (const [pack, pattern] of [[three, /exactly 4 rungs/], [dupe, /must be unique/]]) {
    const d = fs.mkdtempSync(path.join(dir, 'shape-'));
    fs.writeFileSync(path.join(d, 'bad.json'), JSON.stringify(pack));
    assert.throws(() => loadStories(d), pattern);
  }
  const d = fs.mkdtempSync(path.join(dir, 'name-'));
  fs.writeFileSync(path.join(d, 'other.json'), JSON.stringify(base));
  assert.throws(() => loadStories(d), /file name must match id bank/);
});

test('the ladder is said in each vertical\'s words: the rung names differ from the bank pack', () => {
  const packs = loadStories();
  const bank = packs.get('bank').rungs.map((r) => r.name);
  assert.deepEqual(bank, ['Public', 'Signed in', 'Step-up satisfied', 'CIBA approved']);
  for (const id of ['airlines', 'travel', 'healthcare']) {
    const names = packs.get(id).rungs.map((r) => r.name);
    assert.equal(names.length, 4);
    assert.notDeepEqual(names, bank, id);
    assert.ok(names.every((n, i) => n !== bank[i]), `${id} uses its own words at every rung`);
  }
});

test('the app serves the story of the vertical the customer config names, and falls back to airlines for an unknown id', async () => {
  const app = createApp({ webDist: '/nonexistent-web-dist', customer: { vertical: 'travel' } });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/story`)).json();
    assert.equal(body.id, 'travel');
    assert.equal(body.rungs[0].name, 'Browsing');
  } finally { await new Promise((r) => server.close(r)); }
  const fallback = createApp({ webDist: '/nonexistent-web-dist', customer: { vertical: 'space' } });
  const fallbackServer = await new Promise((resolve) => { const s = fallback.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${fallbackServer.address().port}/api/story`)).json();
    assert.equal(body.id, 'airlines');
    assert.equal(body.vocab.firm, AIRLINE.name);
  } finally { await new Promise((r) => fallbackServer.close(r)); }
});

import { OVERRIDE_BRAND } from './brandFixtures.js';
const RETIRED = ['Meridian Air', 'Meridian Journeys', 'Vellum', 'Tessera', 'Fabrikam', 'Northwind', 'Contoso', 'Harbor', 'Skyline Air', 'Larkspur'];

test('the default vertical is airlines, and a fresh app (no customer config) tells the shared-brand story', async () => {
  assert.equal(DEFAULT_VERTICAL, 'airlines');
  const app = createApp({ webDist: '/nonexistent-web-dist' });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/story`)).json();
    assert.equal(body.id, 'airlines');
    assert.equal(body.vocab.firm, AIRLINE.name);
    assert.match(body.title, new RegExp(`^${AIRLINE.name}:`));
    assert.match(body.subtitle, new RegExp(`^At ${AIRLINE.name}, your passenger chat agent`)); // the page renders the subtitle, so the brand shows
  } finally { await new Promise((r) => server.close(r)); }
});

test('the airline run carries no retired name and no bank wording: story, talk track, example config', async () => {
  const story = loadStories().get('airlines');
  const talk = renderTalkTrack(loadTalkTrackData());
  const example = fs.readFileSync(path.join(STORY_DIR, '../../../customer.config.example.json'), 'utf8');
  const raw = fs.readFileSync(path.join(STORY_DIR, 'airlines.json'), 'utf8');
  for (const [where, text] of [['story', JSON.stringify(story)], ['raw pack', raw], ['talk track', talk], ['example config', example]]) {
    for (const old of RETIRED) assert.equal(text.includes(old), false, `${where} still says ${old}`);
    assert.deepEqual(findRetiredNames(text), [], where);
    assert.equal(/\bbank/i.test(text), false, `${where} still says bank`);
  }
});

test('a colleague cast.brand override replaces the airline firm while their display name remains', async () => {
  const brand = OVERRIDE_BRAND;
  const app = createApp({ webDist: '/nonexistent-web-dist', customer: { vertical: 'airlines', name: 'Example Customer', cast: { brand } } });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const story = await (await fetch(`http://127.0.0.1:${server.address().port}/api/story`)).json();
    const config = await (await fetch(`http://127.0.0.1:${server.address().port}/api/config`)).json();
    assert.equal(story.vocab.firm, brand);
    assert.ok(story.subtitle.startsWith(`At ${brand},`));
    assert.equal(config.customer.name, 'Example Customer');
  } finally { await new Promise((r) => server.close(r)); }
});

test('normal startup applies a colleague cast.brand to the story served by index.js', async (t) => {
  const file = path.join(dir, 'startup-override.json');
  fs.writeFileSync(file, JSON.stringify({ cast: { brand: OVERRIDE_BRAND } }));
  const probe = "const net=require('net');(async()=>{for(let p=6200;p<=6249;p++){const ok=await new Promise(r=>{const s=net.createServer();s.once('error',()=>r(false));s.listen(p,'127.0.0.1',()=>s.close(()=>r(true)));});if(ok){console.log(p);return;}}process.exit(1);})();";
  const port = Number(execFileSync(process.execPath, ['-e', probe], { encoding: 'utf8' }));
  const child = spawn(process.execPath, [path.join(STORY_DIR, '../../src/index.js')], {
    env: { ...process.env, PTL_CUSTOMER_CONFIG: file, PTL_PORT: String(port), STANDALONE_ENV: path.join(dir, 'no-settings.env') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill('SIGTERM'); });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  let story;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) assert.fail(`server exited (${child.exitCode}): ${output}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/story`);
      if (response.ok) { story = await response.json(); break; }
    } catch { /* wait for listen */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(story, `server did not become ready: ${output}`);
  assert.equal(story.vocab.firm, OVERRIDE_BRAND);
  assert.ok(story.subtitle.startsWith(`At ${OVERRIDE_BRAND},`));
});

test('the other packs still render under their own brand when a customer config names them', async () => {
  for (const [id, firm] of [['bank', 'Vellum Savings'], ['healthcare', null], ['travel', 'Tessera Travel'], ['airlines', AIRLINE.name]]) {
    const app = createApp({ webDist: '/nonexistent-web-dist', customer: { vertical: id } });
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
      const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/story`)).json();
      assert.equal(body.id, id);
      if (firm) assert.equal(body.vocab.firm, firm);
      assert.match(body.title, new RegExp(`^${body.vocab.firm}:`));
    } finally { await new Promise((r) => server.close(r)); }
  }
});

test('an airline pack that names a token it does not define is refused (the undefined-token check covers airlines)', () => {
  const bad = JSON.parse(fs.readFileSync(path.join(STORY_DIR, 'airlines.json'), 'utf8'));
  bad.rungs[3].needs = 'Approved by the {{vocab.tool}}.';
  const d = fs.mkdtempSync(path.join(dir, 'air-'));
  fs.writeFileSync(path.join(d, 'airlines.json'), JSON.stringify(bad));
  assert.throws(() => loadStories(d), /undefined token \{\{vocab\.tool\}\}/);
});
