import { describe, it, expect } from 'vitest';
import { setStepSubject } from '../commands/workflows.js';

const ES = 'Revisión del expediente #{{contact.application_file_number}}.';
const EN = 'File#{{contact.application_file_number}} Review';
const wf = () => ({ _id: 'w', workflowData: { templates: [
  { id: 'e', type: 'email', name: 'Day 1', attributes: { subject: ES, template_id: 't1', from_email: 'a@b.co' } },
  { id: 'e2', type: 'email', name: 'Day 1 (Spanish)', attributes: { subject: ES, template_id: 't2' } },
  { id: 'if', type: 'if_else', attributes: {} },
] } });
function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 3 }; } } };
}

describe('setStepSubject', () => {
  it('changes the subject of one step only', async () => {
    const { client, saved } = fake(wf());
    const r = await setStepSubject(client, 'w', 'e', ES, EN, 'loc');
    expect(r.before).toBe(ES); expect(r.after).toBe(EN);
    const by = Object.fromEntries(saved[0].workflowData.templates.map(t => [t.id, t]));
    expect(by.e.attributes).toEqual({ subject: EN, template_id: 't1', from_email: 'a@b.co' });
    expect(by.e2.attributes.subject).toBe(ES);
    expect(saved[0].modifiedSteps).toEqual(['e']);
  });
  it('dry run saves nothing; guards refuse', async () => {
    const { client, saved } = fake(wf());
    await setStepSubject(client, 'w', 'e', ES, EN, 'loc', { dryRun: true });
    expect(saved.length).toBe(0);
    await expect(setStepSubject(fake(wf()).client, 'w', 'e', EN, ES, 'loc')).rejects.toThrow(/not --from/);
    await expect(setStepSubject(fake(wf()).client, 'w', 'if', ES, EN, 'loc')).rejects.toThrow(/not an email step/);
    await expect(setStepSubject(fake(wf()).client, 'w', 'e', ES, '  ', 'loc')).rejects.toThrow(/empty/);
    await expect(setStepSubject(fake(wf()).client, 'w', 'e', ES, ES, 'loc')).rejects.toThrow(/the same/);
    await expect(setStepSubject(fake(wf()).client, 'w', 'nope', ES, EN, 'loc')).rejects.toThrow(/not found/);
  });
});
