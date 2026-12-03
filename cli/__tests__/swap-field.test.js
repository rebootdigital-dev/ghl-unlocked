import { describe, it, expect } from 'vitest';
import { swapStepField } from '../commands/workflows.js';

const A = 'FIELDAAAAAAAAAAAAAAA', B = 'FIELDBBBBBBBBBBBBBBB';
const wf = () => ({ _id: 'w', workflowData: { templates: [
  { id: 'if', type: 'if_else', attributes: { branches: [{ segments: [{ conditions: [
    { conditionType: 'contact_detail', conditionSubType: A, conditionValue: 'Example value' },
    { conditionType: 'contact_detail', conditionSubType: A, conditionValue: 'pinged the team' },
  ] }] }] } },
  { id: 'clr', type: 'update_contact_field', attributes: { fields: [{ field: A, value: '', title: 'Chat-GPT' }] } },
  { id: 'other', type: 'update_contact_field', attributes: { fields: [{ field: A }] } },
] } });
function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 2 }; } } };
}

describe('swapStepField', () => {
  it('swaps every exact match in one step only', async () => {
    const { client, saved } = fake(wf());
    const r = await swapStepField(client, 'w', 'if', A, B, 'loc', { expect: 2 });
    expect(r.changed.length).toBe(2);
    const by = Object.fromEntries(saved[0].workflowData.templates.map(t => [t.id, t]));
    expect(by.if.attributes.branches[0].segments[0].conditions.map(c => c.conditionSubType)).toEqual([B, B]);
    expect(by.if.attributes.branches[0].segments[0].conditions[0].conditionValue).toBe('Example value');
    expect(by.other.attributes.fields[0].field).toBe(A);
    expect(saved[0].modifiedSteps).toEqual(['if']);
  });
  it('works on an update_contact_field step', async () => {
    const { client, saved } = fake(wf());
    await swapStepField(client, 'w', 'clr', A, B, 'loc');
    expect(saved[0].workflowData.templates.find(t => t.id === 'clr').attributes.fields[0].field).toBe(B);
  });
  it('dry run saves nothing; guards refuse', async () => {
    const { client, saved } = fake(wf());
    await swapStepField(client, 'w', 'if', A, B, 'loc', { dryRun: true });
    expect(saved.length).toBe(0);
    await expect(swapStepField(fake(wf()).client, 'w', 'if', A, B, 'loc', { expect: 3 })).rejects.toThrow(/Expected 3/);
    await expect(swapStepField(fake(wf()).client, 'w', 'if', B, A, 'loc')).rejects.toThrow(/No value/);
    await expect(swapStepField(fake(wf()).client, 'w', 'if', 'short', B, 'loc')).rejects.toThrow(/20-character/);
  });
});
