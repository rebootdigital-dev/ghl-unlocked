import { describe, it, expect, vi, beforeEach } from 'vitest';
import { listTriggers, addTrigger, deleteTrigger, KNOWN_TRIGGER_TYPES } from '../commands/triggers.js';

describe('trigger commands', () => {
  let mockClient;

  beforeEach(() => {
    mockClient = {
      get: vi.fn(),
      post: vi.fn(),
      delete: vi.fn(),
    };
  });

  describe('listTriggers', () => {
    it('GETs /workflow/{loc}/trigger?workflowId={wf} and drops deleted', async () => {
      mockClient.get.mockResolvedValueOnce([
        { id: 't1', name: 'Contact Tag', type: 'contact_tag', deleted: false },
        { id: 't2', name: 'Gone', type: 'contact_tag', deleted: true },
      ]);

      const result = await listTriggers(mockClient, 'wf1', 'LOC_ABC');

      expect(mockClient.get).toHaveBeenCalledWith('/workflow/LOC_ABC/trigger?workflowId=wf1');
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('t1');
    });
  });

  describe('addTrigger', () => {
    it('POSTs canonical body with add_to_workflow action', async () => {
      mockClient.post.mockResolvedValueOnce({ id: 'new-trig' });

      const result = await addTrigger(
        mockClient,
        'wf1',
        { type: 'contact_tag', name: 'On Tag', data: { tag: 'tester' } },
        'LOC_ABC'
      );

      expect(mockClient.post).toHaveBeenCalledOnce();
      const [url, body] = mockClient.post.mock.calls[0];
      expect(url).toBe('/workflow/LOC_ABC/trigger');
      expect(body.type).toBe('contact_tag');
      expect(body.name).toBe('On Tag');
      expect(body.active).toBe(true);
      expect(body.workflowId).toBe('wf1');
      expect(body.actions).toEqual([{ workflow_id: 'wf1', type: 'add_to_workflow' }]);
      expect(result.id).toBe('new-trig');
    });

    it('builds the contact_tag condition filter from --tag', async () => {
      mockClient.post.mockResolvedValueOnce({ id: 't' });

      await addTrigger(mockClient, 'wf1', { type: 'contact_tag', data: { tag: 'vip' } }, 'LOC');

      const [, body] = mockClient.post.mock.calls[0];
      expect(body.conditions).toEqual([
        { operator: 'index-of-true', field: 'tagsAdded', value: 'vip', title: 'Tag added', type: 'select', id: 'tag-added' },
      ]);
    });

    it('passes through explicit conditions verbatim (advanced --data)', async () => {
      mockClient.post.mockResolvedValueOnce({ id: 't' });
      const custom = [{ operator: '==', field: 'foo', value: 'bar' }];

      await addTrigger(mockClient, 'wf1', { type: 'form_submission', conditions: custom }, 'LOC');

      const [, body] = mockClient.post.mock.calls[0];
      expect(body.conditions).toEqual(custom);
    });

    it('defaults conditions to [] for a type with no convenience builder', async () => {
      mockClient.post.mockResolvedValueOnce({ id: 't' });

      await addTrigger(mockClient, 'wf1', { type: 'form_submission' }, 'LOC');

      const [, body] = mockClient.post.mock.calls[0];
      expect(body.conditions).toEqual([]);
    });

    it('throws when type is missing', async () => {
      await expect(
        addTrigger(mockClient, 'wf1', { name: 'no type' }, 'LOC')
      ).rejects.toThrow(/type/i);
      expect(mockClient.post).not.toHaveBeenCalled();
    });

    it('rejects an unknown/typo type by default (no POST)', async () => {
      await expect(
        addTrigger(mockClient, 'wf1', { type: 'contact_tag_added' }, 'LOC')
      ).rejects.toThrow(/unknown trigger type/i);
      expect(mockClient.post).not.toHaveBeenCalled();
    });

    it('allows an unknown type when force is set', async () => {
      mockClient.post.mockResolvedValueOnce({ id: 't' });
      await addTrigger(mockClient, 'wf1', { type: 'some_new_type', force: true }, 'LOC');
      const [, body] = mockClient.post.mock.calls[0];
      expect(body.type).toBe('some_new_type');
    });

    it('accepts every verified type in KNOWN_TRIGGER_TYPES', async () => {
      for (const type of Object.keys(KNOWN_TRIGGER_TYPES)) {
        mockClient.post.mockResolvedValueOnce({ id: type });
        await expect(addTrigger(mockClient, 'wf1', { type }, 'LOC')).resolves.toBeTruthy();
      }
    });
  });

  describe('deleteTrigger', () => {
    it('DELETEs /workflow/{loc}/trigger/{triggerId}', async () => {
      mockClient.delete.mockResolvedValueOnce('OK');

      await deleteTrigger(mockClient, 'wf1', 'trig9', 'LOC_ABC');

      expect(mockClient.delete).toHaveBeenCalledWith('/workflow/LOC_ABC/trigger/trig9');
    });
  });
});
