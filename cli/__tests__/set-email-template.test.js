import { describe, it, expect } from 'vitest';
import { setStepEmailTemplate } from '../commands/workflows.js';

const wf = () => ({ _id: 'w', workflowData: { templates: [
  { id: 'd1', type: 'email', name: 'Day 1', attributes: { subject: 's1', template_id: 'T1', templatesource: 'email-builder', previewUrl: 'p1' } },
  { id: 'd3', type: 'email', name: 'Day 3', attributes: { subject: 's3', template_id: 'T1', templatesource: 'email-builder', previewUrl: 'p1',
    from_email: 'a@b.co', trackingOptions: { sourceId: 'w:d3' } } },
  { id: 'd7', type: 'email', name: 'Day 7', attributes: { subject: 's7', template_id: 'T7', templatesource: 'email-builder', previewUrl: 'p7', trackingOptions: { sourceId: 'w:d7' } } },
  { id: 'if', type: 'if_else', attributes: {} },
] } });
function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 3 }; } } };
}

describe('setStepEmailTemplate', () => {
  it('copies template_id and previewUrl only', async () => {
    const { client, saved } = fake(wf());
    const r = await setStepEmailTemplate(client, 'w', 'd3', 'd7', 'T1', 'loc');
    expect(r.before).toBe('T1'); expect(r.after).toBe('T7');
    const by = Object.fromEntries(saved[0].workflowData.templates.map(t => [t.id, t]));
    expect(by.d3.attributes).toEqual({ subject: 's3', template_id: 'T7', templatesource: 'email-builder', previewUrl: 'p7',
      from_email: 'a@b.co', trackingOptions: { sourceId: 'w:d3' } });
    expect(by.d1.attributes.template_id).toBe('T1');
    expect(by.d7.attributes.subject).toBe('s7');
    expect(saved[0].modifiedSteps).toEqual(['d3']);
  });
  it('dry run saves nothing; guards refuse', async () => {
    const { client, saved } = fake(wf());
    await setStepEmailTemplate(client, 'w', 'd3', 'd7', 'T1', 'loc', { dryRun: true });
    expect(saved.length).toBe(0);
    await expect(setStepEmailTemplate(fake(wf()).client, 'w', 'd3', 'd7', 'T9', 'loc')).rejects.toThrow(/not --expect-template/);
    await expect(setStepEmailTemplate(fake(wf()).client, 'w', 'd3', 'd1', 'T1', 'loc')).rejects.toThrow(/same template/);
    await expect(setStepEmailTemplate(fake(wf()).client, 'w', 'd3', 'if', 'T1', 'loc')).rejects.toThrow(/not an email step/);
    await expect(setStepEmailTemplate(fake(wf()).client, 'w', 'nope', 'd7', 'T1', 'loc')).rejects.toThrow(/not found/);
  });
});
