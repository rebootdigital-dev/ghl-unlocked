import { describe, it, expect } from 'vitest';
import { setWebhookTarget } from '../commands/workflows.js';

const OPEN = 'https://example.com/hooks/open';
const BOUNCE = 'https://example.com/hooks/bounce';
const wf = () => ({ _id: 'w', workflowData: { templates: [
  { id: 'b', type: 'custom_webhook', name: 'Bounced', attributes: { method: 'POST', url: OPEN,
    headers: [{ key: 'x-webhook-secret', value: 's' }], body: { contentType: 'application/json', rawData: '{"a":"{{contact.id}}"}' } } },
  { id: 'o', type: 'custom_webhook', name: 'Opened', attributes: { url: OPEN, body: { rawData: '{}' } } },
  { id: 'if', type: 'if_else', attributes: {} },
  { id: 'p', type: 'webhook', name: 'Send To ChatGPT', attributes: { method: 'POST', url: '{{custom_values.hook}}',
    customData: [{ key: 'k', value: '{{custom_values.k}}' }], headers: [] } },
] } });
function fake(w) {
  const saved = [];
  return { saved, client: { get: async () => w, put: async (_u, body) => { saved.push(body); return { version: 3 }; } } };
}

describe('setWebhookTarget', () => {
  it('changes url and body of one step only, keeps headers', async () => {
    const { client, saved } = fake(wf());
    const body = '{"event":"email_bounced","contactId":"{{contact.id}}"}';
    const r = await setWebhookTarget(client, 'w', 'b', OPEN, BOUNCE, 'loc', { rawData: body });
    expect(r.after.url).toBe(BOUNCE);
    const by = Object.fromEntries(saved[0].workflowData.templates.map(t => [t.id, t]));
    expect(by.b.attributes.url).toBe(BOUNCE);
    expect(by.b.attributes.body.rawData).toBe(body);
    expect(by.b.attributes.headers).toEqual([{ key: 'x-webhook-secret', value: 's' }]);
    expect(by.o.attributes.url).toBe(OPEN);
    expect(saved[0].modifiedSteps).toEqual(['b']);
  });
  it('dry run saves nothing; guards refuse', async () => {
    const { client, saved } = fake(wf());
    await setWebhookTarget(client, 'w', 'b', OPEN, BOUNCE, 'loc', { dryRun: true });
    expect(saved.length).toBe(0);
    await expect(setWebhookTarget(fake(wf()).client, 'w', 'b', BOUNCE, OPEN, 'loc')).rejects.toThrow(/not --url-from/);
    await expect(setWebhookTarget(fake(wf()).client, 'w', 'if', OPEN, BOUNCE, 'loc')).rejects.toThrow(/not custom_webhook or webhook/);
    await expect(setWebhookTarget(fake(wf()).client, 'w', 'b', OPEN, 'http://plain', 'loc')).rejects.toThrow(/https/);
    await expect(setWebhookTarget(fake(wf()).client, 'w', 'b', OPEN, BOUNCE, 'loc', { rawData: '{bad' })).rejects.toThrow(/not valid JSON/);
    await expect(setWebhookTarget(fake(wf()).client, 'w', 'nope', OPEN, BOUNCE, 'loc')).rejects.toThrow(/not found/);
  });
  it('repoints a plain webhook step, keeps its custom data, refuses a body', async () => {
    const { client, saved } = fake(wf());
    await setWebhookTarget(client, 'w', 'p', '{{custom_values.hook}}', BOUNCE, 'loc');
    const p = saved[0].workflowData.templates.find(t => t.id === 'p');
    expect(p.attributes.url).toBe(BOUNCE);
    expect(p.attributes.customData).toEqual([{ key: 'k', value: '{{custom_values.k}}' }]);
    expect(saved[0].modifiedSteps).toEqual(['p']);
    await expect(setWebhookTarget(fake(wf()).client, 'w', 'p', '{{custom_values.hook}}', BOUNCE, 'loc', { rawData: '{}' })).rejects.toThrow(/no raw body/);
  });
});
