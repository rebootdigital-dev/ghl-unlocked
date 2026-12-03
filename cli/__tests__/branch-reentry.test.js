import { describe, it, expect } from 'vitest';
import { setConditionValue, setAllowMultiple } from '../commands/workflows.js';

const C = 'complainedTrig', K = 'clickedTrig';
const wf = () => ({ _id: 'w', allowMultiple: false, workflowData: { templates: [
  { id: 'root', type: 'if_else', attributes: { branches: [
    { id: 'bClick', name: 'Clicked', segments: [{ conditions: [{ conditionType: 'trigger', conditionValue: C }] }] },
    { id: 'bComp', name: 'Complained', segments: [{ conditions: [{ conditionType: 'trigger', conditionValue: C }] }] },
  ] } },
] } });
function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 9 }; } } };
}

describe('setConditionValue --branch', () => {
  it('refuses a value that appears twice without --branch', async () => {
    await expect(setConditionValue(fake(wf()).client, 'w', 'root', C, K, 'loc')).rejects.toThrow(/exactly 1/);
  });
  it('changes only the named branch', async () => {
    const { client, saved } = fake(wf());
    await setConditionValue(client, 'w', 'root', C, K, 'loc', { branch: 'bClick' });
    const br = saved[0].workflowData.templates[0].attributes.branches;
    expect(br[0].segments[0].conditions[0].conditionValue).toBe(K);
    expect(br[1].segments[0].conditions[0].conditionValue).toBe(C);
    expect(saved[0].modifiedSteps).toEqual(['root']);
  });
  it('dry run saves nothing; unknown branch refuses', async () => {
    const { client, saved } = fake(wf());
    await setConditionValue(client, 'w', 'root', C, K, 'loc', { branch: 'bClick', dryRun: true });
    expect(saved.length).toBe(0);
    await expect(setConditionValue(fake(wf()).client, 'w', 'root', C, K, 'loc', { branch: 'nope' })).rejects.toThrow(/not found/);
  });
});

describe('setAllowMultiple', () => {
  it('turns re-entry on with no step changes', async () => {
    const { client, saved } = fake(wf());
    const r = await setAllowMultiple(client, 'w', true, 'loc');
    expect(r.allowMultiple).toEqual({ before: false, after: true });
    expect(saved[0].allowMultiple).toBe(true);
    expect(saved[0].modifiedSteps).toEqual([]);
  });
  it('refuses when already set; dry run saves nothing', async () => {
    await expect(setAllowMultiple(fake(wf()).client, 'w', false, 'loc')).rejects.toThrow(/already/);
    const { client, saved } = fake(wf());
    await setAllowMultiple(client, 'w', true, 'loc', { dryRun: true });
    expect(saved.length).toBe(0);
  });
});
