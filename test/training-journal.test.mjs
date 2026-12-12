import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { journal } from '../src/training-journal.mjs';

test('training and handoff append independently, preserve prior notes and deduplicate reruns', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'regulation-notes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = join(dir, 'TRAINING.md');
  const handoff = join(dir, '交接.md');
  writeFileSync(join(dir, 'journal.json'), JSON.stringify({ handoff }));
  writeFileSync(handoff, '# earlier notes');
  const run = { title: 'Tiny', details: 'metrics 1', next: 'resume 1' };
  await journal(run, dir);
  await journal(run, dir);
  await journal({ ...run, details: 'metrics 2', next: 'resume 2' }, dir);
  const text = readFileSync(report, 'utf8');
  assert.deepEqual(text.match(/metrics \d/g), ['metrics 1', 'metrics 2']);
  assert.doesNotMatch(text, /resume/);
  const notes = readFileSync(handoff, 'utf8');
  assert.match(notes, /^# earlier notes\n/);
  assert.deepEqual(notes.match(/resume \d/g), ['resume 1', 'resume 2']);
  assert.doesNotMatch(notes, /metrics/);
  writeFileSync(join(dir, 'journal.json'), JSON.stringify({ handoff: 'TRAINING.md' }));
  await assert.rejects(journal(run, dir), /路径无效/);
});

test('retrying an interrupted handoff does not duplicate the training record', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'regulation-retry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, 'journal.json');
  writeFileSync(config, JSON.stringify({ handoff: 'journal.json/blocked.md' }));
  const run = { title: 'Small', details: 'completed', next: 'evaluate' };
  await assert.rejects(journal(run, dir));
  writeFileSync(config, '{}');
  await journal(run, dir);
  assert.equal(readFileSync(join(dir, 'TRAINING.md'), 'utf8').match(/completed/g).length, 1);
  assert.equal(readFileSync(join(dir, 'HANDOFF.md'), 'utf8').match(/evaluate/g).length, 1);
});
