import { describe, it, expect } from 'vitest';
import { moveStep } from '../commands/workflows.js';

const wf = () => ({ _id: 'w', workflowData: { templates: [
  { id: 'if', type: 'if_else', next: ['x', 'a'] },
  { id: 'a', parent: 'B', parentKey: 'if', order: 0, name: 'A', type: 't', next: 'b' },
  { id: 'b', parent: 'B', parentKey: 'a', order: 1, name: 'B', type: 't', next: 'c' },
  { id: 'c', parent: 'B', parentKey: 'b', order: 2, name: 'C', type: 't', next: 'd' },
  { id: 'd', parent: 'B', parentKey: 'c', order: 3, name: 'D', type: 't', next: ['e'] },
  { id: 'e', parent: 'B', parentKey: 'd', order: 4, name: 'E', type: 't', next: null },
] } });

function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 2 }; } } };
}

describe('moveStep', () => {
  it('moves a step later and re-links next/parentKey/order', async () => {
    const w = wf(); const { client, saved } = fake(w);
    const r = await moveStep(client, 'w', 'b', 'd', 'loc');
    expect(r.after).toEqual(['A', 'C', 'D', 'B', 'E']);
    const by = Object.fromEntries(saved[0].workflowData.templates.map(t => [t.id, t]));
    expect(by.a.next).toBe('c'); expect(by.c.parentKey).toBe('a');
    expect(by.d.next).toEqual(['b']); expect(by.b.parentKey).toBe('d'); expect(by.b.next).toBe('e');
    expect(by.e.parentKey).toBe('b'); expect(by.a.parentKey).toBe('if');
    expect([by.a, by.c, by.d, by.b, by.e].map(s => s.order)).toEqual([0, 1, 2, 3, 4]);
    expect(saved[0].modifiedSteps.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('dry run saves nothing', async () => {
    const { client, saved } = fake(wf());
    const r = await moveStep(client, 'w', 'a', 'e', 'loc', { dryRun: true });
    expect(r.after).toEqual(['B', 'C', 'D', 'E', 'A']); expect(saved.length).toBe(0);
  });
  it('refuses branching steps and other branches', async () => {
    const w = wf(); w.workflowData.templates.push({ id: 'z', parent: 'X', parentKey: 'if', order: 0, type: 't', next: null });
    await expect(moveStep(fake(w).client, 'w', 'z', 'a', 'loc')).rejects.toThrow(/different branches/);
  });
});

import { appendSteps } from '../commands/workflows.js';
describe('appendSteps', () => {
  const steps = [{ type: 'internal_notification', name: 'N', attributes: { type: 'sms', sms: { body: 'x' } } },
                 { type: 'slack_message', name: 'S', attributes: { text: 'y' } }];
  it('links a chain into an empty workflow and saves createdSteps', async () => {
    const w = { _id: 'w', allowMultiple: false, workflowData: { templates: [] } }; const { client, saved } = fake(w);
    const r = await appendSteps(client, 'w', steps, 'loc', { allowMultiple: true });
    const T = saved[0].workflowData.templates;
    expect(T.map(t => t.order)).toEqual([0, 1]); expect(T[0].next).toBe(T[1].id); expect(T[1].parentKey).toBe(T[0].id);
    expect(T[0].parentKey).toBeUndefined(); expect(T[1].next).toBeUndefined();
    expect(saved[0].createdSteps).toEqual([T[0].id, T[1].id]); expect(saved[0].allowMultiple).toBe(true);
    expect(T[0].attributes).toEqual(steps[0].attributes); expect(r.steps.length).toBe(2);
  });
  it('refuses a workflow that already has steps', async () => {
    await expect(appendSteps(fake(wf()).client, 'w', steps, 'loc')).rejects.toThrow(/already has steps/);
  });
});
