import { describe, it, expect } from 'vitest';
import { setStepSmsBody } from '../commands/workflows.js';

const A = 'Hi {{contact.first_name}}. File #{{contact.application_file_number}}.\n\n bye';
const B = 'Hi {{contact.first_name}}. Access Code {{contact.application_file_number}}.\n\n bye';
const wf = () => ({ _id: 'w', workflowData: { templates: [
  { id: 's', type: 'sms', name: 'Day 2', attributes: { body: A, attachments: [] } },
  { id: 's2', type: 'sms', name: 'Day 5', attributes: { body: A, attachments: [] } },
  { id: 'e', type: 'email', attributes: { subject: 'x' } },
] } });
function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 3 }; } } };
}

describe('setStepSmsBody', () => {
  it('changes the body of one step only', async () => {
    const { client, saved } = fake(wf());
    const r = await setStepSmsBody(client, 'w', 's', A, B, 'loc');
    expect(r.after).toBe(B);
    const by = Object.fromEntries(saved[0].workflowData.templates.map(t => [t.id, t]));
    expect(by.s.attributes).toEqual({ body: B, attachments: [] });
    expect(by.s2.attributes.body).toBe(A);
    expect(saved[0].modifiedSteps).toEqual(['s']);
  });
  it('dry run saves nothing; guards refuse', async () => {
    const { client, saved } = fake(wf());
    await setStepSmsBody(client, 'w', 's', A, B, 'loc', { dryRun: true });
    expect(saved.length).toBe(0);
    await expect(setStepSmsBody(fake(wf()).client, 'w', 's', B, A, 'loc')).rejects.toThrow(/not --from-file/);
    await expect(setStepSmsBody(fake(wf()).client, 'w', 'e', A, B, 'loc')).rejects.toThrow(/not an sms step/);
    await expect(setStepSmsBody(fake(wf()).client, 'w', 's', A, ' ', 'loc')).rejects.toThrow(/empty/);
    await expect(setStepSmsBody(fake(wf()).client, 'w', 's', A, A, 'loc')).rejects.toThrow(/same/);
    await expect(setStepSmsBody(fake(wf()).client, 'w', 'no', A, B, 'loc')).rejects.toThrow(/not found/);
  });
});
