import { describe, it, expect } from 'vitest';
import { importSteps } from '../commands/workflows.js';

const steps = () => [
  { id: 'if1', type: 'if_else', name: 'yes', attributes: { branches: [{ id: 'yes1' }] }, next: ['yes1', 'no1'] },
  { id: 'yes1', type: 'if_else', name: 'Yes', attributes: {}, parent: 'if1', parentKey: 'if1', sibling: ['no1'], next: 'n1' },
  { id: 'n1', type: 'internal_notification', name: 'N', attributes: {}, parent: 'yes1', parentKey: 'yes1' },
  { id: 'no1', type: 'if_else', name: 'None', attributes: { else: true }, parent: 'if1', parentKey: 'if1', sibling: ['yes1'] },
];
function fake(templates = []) {
  const saved = [];
  return { saved, client: { get: async () => ({ _id: 'w', workflowData: { templates } }), put: async (_u, b) => { saved.push(b); return { version: 2 }; } } };
}

describe('importSteps', () => {
  it('remaps every id consistently, including ids inside attributes', async () => {
    const { client, saved } = fake();
    await importSteps(client, 'w', steps(), 'loc', { allowMultiple: true });
    const T = saved[0].workflowData.templates;
    const ids = new Set(T.map(t => t.id));
    expect(ids.has('if1')).toBe(false);
    const [i, y, n, no] = T;
    expect(i.next).toEqual([y.id, no.id]); expect(i.attributes.branches[0].id).toBe(y.id);
    expect(y.parent).toBe(i.id); expect(y.sibling).toEqual([no.id]); expect(y.next).toBe(n.id);
    expect(n.parentKey).toBe(y.id); expect(saved[0].createdSteps.sort()).toEqual([...ids].sort());
    expect(saved[0].allowMultiple).toBe(true);
  });
  it('refuses a dangling link and a non-empty workflow', async () => {
    const bad = steps(); bad[2].next = 'ghost';
    await expect(importSteps(fake().client, 'w', bad, 'loc')).rejects.toThrow(/not in the file/);
    await expect(importSteps(fake([{ id: 'x' }]).client, 'w', steps(), 'loc')).rejects.toThrow(/already has steps/);
  });
  it('dry run saves nothing', async () => {
    const { client, saved } = fake();
    const r = await importSteps(client, 'w', steps(), 'loc', { dryRun: true });
    expect(r.templates.length).toBe(4); expect(saved.length).toBe(0);
  });
});
