// Endpoints confirmed via network inspection.
// GET/PUT workflow: /workflow/{locationId}/{workflowId}
// Steps are in workflowData.templates[]
// Save is a full PUT of the entire workflow object.

import crypto from 'crypto';

const LIST_ENDPOINT = '/workflows/';

const WORKFLOW_ENDPOINT = (locationId, workflowId) =>
  `/workflow/${locationId}/${workflowId}`;

const CREATE_ENDPOINT = (locationId) => `/workflow/${locationId}`;

export async function createWorkflow(client, name, locationId, { status = 'draft' } = {}) {
  return client.post(CREATE_ENDPOINT(locationId), {
    name,
    status,
    type: 'workflow',
    locationId,
  });
}

export async function listWorkflows(client) {
  const data = await client.get(LIST_ENDPOINT);
  return data.workflows || [];
}

export async function getWorkflow(client, workflowId, locationId) {
  return client.get(WORKFLOW_ENDPOINT(locationId, workflowId));
}

export async function getWorkflowSteps(client, workflowId, locationId) {
  const workflow = await getWorkflow(client, workflowId, locationId);
  return workflow.workflowData?.templates || [];
}

export async function publishWorkflow(client, workflowId, locationId, publish = true) {
  // Status only. This used to push a placeholder "Added to Workflow" trigger into
  // workflowData.triggers when that array was empty, but the builder keeps triggers
  // in the separate trigger store (see triggers.js), so workflowData.triggers is
  // empty on every workflow, real triggers or not, and the placeholder was written
  // on each publish. Add triggers with `wf add-trigger`; check them with `wf triggers`.
  return changeWorkflowStatus(client, workflowId, locationId, publish ? 'published' : 'draft');
}

export async function deleteWorkflow(client, workflowId, locationId) {
  return client.delete(WORKFLOW_ENDPOINT(locationId, workflowId));
}

export async function changeWorkflowStatus(client, workflowId, locationId, status) {
  // GHL now 400s this call ("Invalid value updatedBy") unless the body names the
  // user making the change (seen 2026-11-11). It is the signed-in user's id.
  const updatedBy = typeof client.getUserId === 'function' ? await client.getUserId() : null;
  if (!updatedBy) {
    throw new Error(
      'Cannot change workflow status: no user id found in the login token, and GHL requires updatedBy. ' +
      'Save the login again from the extension popup.'
    );
  }
  return client.put(`/workflow/${locationId}/change-status/${workflowId}`, {
    status,
    updatedBy,
  });
}

export async function cloneWorkflow(client, workflowId, locationId, newName) {
  // Read source workflow
  const source = await getWorkflow(client, workflowId, locationId);

  // Remap all template IDs to new UUIDs
  const idMap = new Map();
  const templates = source.workflowData?.templates || [];
  for (const t of templates) {
    const newId = crypto.randomUUID();
    idMap.set(t.id, newId);
  }

  // Step IDs are referenced all over the tree, not just in next/parentKey —
  // wait-for-reply steps carry them in attributes.reply, multi-path steps in
  // attributes.transitions, if/else steps in attributes.branches. Remap by
  // string replacement over the serialized tree so no reference is missed
  // (IDs are UUIDs, so substring collisions aren't possible).
  let serialized = JSON.stringify({ ...source.workflowData, templates });
  for (const [oldId, newId] of idMap) {
    serialized = serialized.split(oldId).join(newId);
  }
  const workflowData = JSON.parse(serialized);

  // Create new workflow with remapped templates
  const result = await client.post(CREATE_ENDPOINT(locationId), {
    name: newName || `${source.name} (Copy)`,
    status: 'draft',
    type: 'workflow',
    locationId,
    workflowData,
  });

  return result;
}

export async function getWorkflowErrors(client, locationId) {
  return client.get(`/workflow/${locationId}/error-notification/count`);
}

export async function saveWorkflow(client, workflow, locationId, { createdSteps = [], deletedSteps = [], modifiedSteps = [] } = {}) {
  const body = {
    ...workflow,
    createdSteps,
    deletedSteps,
    modifiedSteps,
  };
  return client.put(WORKFLOW_ENDPOINT(locationId, workflow._id || workflow.id), body);
}

/**
 * Change the value of one If/Else condition in an existing step (read-modify-write, modifiedSteps).
 * Refuses unless `from` matches exactly one condition value in that step, so a stale or wrong
 * value never edits anything.
 */
export async function setConditionValue(client, workflowId, stepId, from, to, locationId, { branch, dryRun = false } = {}) {
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}.`);
  if (step.type !== 'if_else') throw new Error(`Step ${stepId} is "${step.type}", not an if_else.`);
  const hits = [];
  const branches = step.attributes?.branches || [];
  if (branch && !branches.some(b => b.id === branch)) throw new Error(`Branch ${branch} not found in step ${stepId}. Nothing changed.`);
  for (const b of branches) {
    if (branch && b.id !== branch) continue;
    for (const s of b.segments || []) {
      for (const c of s.conditions || []) {
        if (c.conditionValue === from) hits.push(c);
      }
    }
  }
  if (hits.length !== 1) {
    throw new Error(`Expected exactly 1 condition with value ${JSON.stringify(from)} in step ${stepId}, found ${hits.length}. Nothing changed.`);
  }
  hits[0].conditionValue = to;
  if (dryRun) return { workflowId, stepId, branch: branch || null, from, to, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, branch: branch || null, from, to, version: result?.version };
}

/**
 * Turn "allow re-entry" (allowMultiple) on or off for an existing workflow. Saves the workflow record
 * with no step changes, the same field appendSteps/importSteps set. Refuses when already at that value.
 */
export async function setAllowMultiple(client, workflowId, value, locationId, { dryRun = false } = {}) {
  const workflow = await getWorkflow(client, workflowId, locationId);
  const before = !!workflow.allowMultiple;
  if (before === !!value) throw new Error(`allowMultiple is already ${before}. Nothing changed.`);
  workflow.allowMultiple = !!value;
  if (dryRun) return { workflowId, allowMultiple: { before, after: !!value }, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, {});
  return { workflowId, allowMultiple: { before, after: !!value }, version: result?.version };
}

/**
 * Point one step at a different custom field (read-modify-write, modifiedSteps): every string value in the step's
 * attributes that equals `from` exactly (an If/Else conditionSubType, an update_contact_field `field`) becomes `to`.
 * Nothing else changes. Refuses unless both are field-id shaped and at least one value matches; `expect` (optional)
 * must equal the number of matches, so a stale count never edits anything.
 */
export async function swapStepField(client, workflowId, stepId, from, to, locationId, { expect, dryRun = false } = {}) {
  const ID = /^[A-Za-z0-9]{20}$/;
  if (!ID.test(from) || !ID.test(to)) throw new Error('--from and --to must be 20-character field ids. Nothing changed.');
  if (from === to) throw new Error('--from and --to are the same. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  const paths = [];
  const walk = (o, path) => {
    if (Array.isArray(o)) { o.forEach((v, i) => (v === from ? (o[i] = to, paths.push(`${path}[${i}]`)) : walk(v, `${path}[${i}]`))); return; }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (o[k] === from) { o[k] = to; paths.push(`${path}.${k}`); } else walk(o[k], `${path}.${k}`);
      }
    }
  };
  walk(step.attributes, 'attributes');
  if (paths.length === 0) throw new Error(`No value ${from} in step ${stepId}. Nothing changed.`);
  if (expect !== undefined && paths.length !== expect) {
    throw new Error(`Expected ${expect} match(es) in step ${stepId}, found ${paths.length}. Nothing changed.`);
  }
  if (dryRun) return { workflowId, stepId, from, to, changed: paths, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, from, to, changed: paths, version: result?.version };
}

/**
 * Add one workflow id to a remove_from_workflow step's target list (read-modify-write, modifiedSteps).
 * Guards: step must exist and be remove_from_workflow; the target must be a UUID, not already listed,
 * and an existing workflow in this location. dryRun changes nothing.
 */
export async function addRemoveTarget(client, workflowId, stepId, targetId, locationId, { dryRun = false } = {}) {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!UUID.test(targetId)) throw new Error('--target must be a workflow id (UUID). Nothing changed.');
  if (targetId === workflowId) throw new Error('--target is this workflow. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (step.type !== 'remove_from_workflow') throw new Error(`Step ${stepId} is "${step.type}", not remove_from_workflow. Nothing changed.`);
  const list = Array.isArray(step.attributes?.workflow_id) ? step.attributes.workflow_id : null;
  if (!list) throw new Error(`Step ${stepId} has no workflow_id list. Nothing changed.`);
  if (list.includes(targetId)) throw new Error(`Step ${stepId} already removes from ${targetId}. Nothing changed.`);
  await getWorkflow(client, targetId, locationId); // throws if the target does not exist
  const before = [...list];
  list.push(targetId);
  if (dryRun) return { workflowId, stepId, before, after: list, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, before, after: list, version: result?.version };
}

/**
 * Change the From address of one email step (internal_notification or email) to a new exact value.
 * Same guards as swapStepField: step must exist, attributes.email.from_email (or attributes.from_email)
 * must equal `from` exactly, `expect` guards the match count, dryRun changes nothing. Only the
 * from_email value changes; from_name and everything else stay as they are.
 */
export async function setStepFromEmail(client, workflowId, stepId, from, to, locationId, { expect, dryRun = false } = {}) {
  const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[A-Za-z]{2,}$/;
  if (!EMAIL.test(from) || !EMAIL.test(to)) throw new Error('--from and --to must be plain email addresses. Nothing changed.');
  if (from === to) throw new Error('--from and --to are the same. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (!['internal_notification', 'email'].includes(step.type)) throw new Error(`Step ${stepId} is "${step.type}", not an email step. Nothing changed.`);
  const paths = [];
  for (const [holder, path] of [[step.attributes?.email, 'attributes.email'], [step.attributes, 'attributes']]) {
    if (holder && typeof holder === 'object' && holder.from_email === from) { holder.from_email = to; paths.push(`${path}.from_email`); }
  }
  if (paths.length === 0) throw new Error(`No from_email ${from} in step ${stepId}. Nothing changed.`);
  if (expect !== undefined && paths.length !== expect) throw new Error(`Expected ${expect} match(es) in step ${stepId}, found ${paths.length}. Nothing changed.`);
  if (dryRun) return { workflowId, stepId, from, to, changed: paths, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, from, to, changed: paths, version: result?.version };
}

/**
 * Change one email step's subject line (read-modify-write, modifiedSteps). Guards: step must exist and
 * be type "email"; attributes.subject must equal `from` exactly; `to` must be non-empty and different.
 * Only attributes.subject changes (template, body, From untouched). dryRun returns before/after without
 * saving. (Added 2026-11-23.)
 */
export async function setStepSubject(client, workflowId, stepId, from, to, locationId, { dryRun = false } = {}) {
  if (typeof to !== 'string' || !to.trim()) throw new Error('New subject is empty. Nothing changed.');
  if (from === to) throw new Error('--from and --to are the same. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (step.type !== 'email') throw new Error(`Step ${stepId} is "${step.type}", not an email step. Nothing changed.`);
  const before = step.attributes?.subject;
  if (before !== from) throw new Error(`Step ${stepId} subject is not --from (it is ${JSON.stringify(before)}). Nothing changed.`);
  step.attributes.subject = to;
  if (dryRun) return { workflowId, stepId, name: step.name, before, after: to, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, name: step.name, before, after: to, version: result?.version };
}

/**
 * Change one SMS step's message body (read-modify-write, modifiedSteps). Guards: step must exist and be
 * type "sms"; its current attributes.body must equal `from` exactly; `to` must be non-empty and differ.
 * Attachments and everything else stay. dryRun returns before/after without saving. (Added 2026-12-02.)
 */
export async function setStepSmsBody(client, workflowId, stepId, from, to, locationId, { dryRun = false } = {}) {
  if (typeof to !== 'string' || !to.trim()) throw new Error('New body is empty. Nothing changed.');
  if (from === to) throw new Error('--from-file and --to-file hold the same text. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (step.type !== 'sms') throw new Error(`Step ${stepId} is "${step.type}", not an sms step. Nothing changed.`);
  const before = step.attributes?.body;
  if (before !== from) throw new Error(`Step ${stepId} body is not --from-file (it is ${JSON.stringify(before)}). Nothing changed.`);
  step.attributes.body = to;
  if (dryRun) return { workflowId, stepId, name: step.name, before, after: to, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, name: step.name, before, after: to, version: result?.version };
}

/**
 * Point one email step at the email-builder template another email step in the same workflow uses
 * (read-modify-write, modifiedSteps). Copies template_id and previewUrl only; subject, From, conditions
 * and trackingOptions (its sourceId is step-specific) stay. Guards: both steps exist and are type
 * "email" with templatesource "email-builder"; the target's current template_id must equal
 * `expectTemplate`; the source's template must differ. dryRun returns before/after without saving.
 * (Added 2026-11-23.)
 */
export async function setStepEmailTemplate(client, workflowId, stepId, fromStepId, expectTemplate, locationId, { dryRun = false } = {}) {
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  const source = templates.find(t => t.id === fromStepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (!source) throw new Error(`Source step ${fromStepId} not found in workflow ${workflowId}. Nothing changed.`);
  for (const [t, label] of [[step, 'Step'], [source, 'Source step']]) {
    if (t.type !== 'email') throw new Error(`${label} ${t.id} is "${t.type}", not an email step. Nothing changed.`);
    if (t.attributes?.templatesource !== 'email-builder' || !t.attributes?.template_id) throw new Error(`${label} ${t.id} does not use an email-builder template. Nothing changed.`);
  }
  const before = step.attributes.template_id;
  const after = source.attributes.template_id;
  if (before !== expectTemplate) throw new Error(`Step ${stepId} template is ${before}, not --expect-template. Nothing changed.`);
  if (before === after) throw new Error('Both steps already use the same template. Nothing changed.');
  step.attributes.template_id = after;
  if (source.attributes.previewUrl) step.attributes.previewUrl = source.attributes.previewUrl;
  const out = { workflowId, stepId, name: step.name, fromStep: source.name, subject: step.attributes.subject, before, after };
  if (dryRun) return { ...out, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { ...out, version: result?.version };
}

/**
 * Set the value one update_contact_field step writes into one field (read-modify-write, modifiedSteps).
 * Guards: step must exist and be update_contact_field; exactly one entry in attributes.fields must have
 * field === `fieldId`; `to` must be a non-empty string different from the current value. Only that entry's
 * value changes. dryRun returns before/after without saving. (Added 2026-11-20.)
 */
export async function setStepFieldValue(client, workflowId, stepId, fieldId, to, locationId, { dryRun = false } = {}) {
  if (typeof to !== 'string' || !to.trim()) throw new Error('New value is empty. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (step.type !== 'update_contact_field') throw new Error(`Step ${stepId} is "${step.type}", not update_contact_field. Nothing changed.`);
  const hits = (step.attributes?.fields || []).filter(f => f && f.field === fieldId);
  if (hits.length !== 1) throw new Error(`Expected 1 entry for field ${fieldId} in step ${stepId}, found ${hits.length}. Nothing changed.`);
  const before = hits[0].value;
  if (before === to) throw new Error('Step already writes that value. Nothing changed.');
  hits[0].value = to;
  if (dryRun) return { workflowId, stepId, fieldId, before, after: to, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, fieldId, before, after: to, version: result?.version };
}

/**
 * Repoint one custom_webhook step (read-modify-write, modifiedSteps): attributes.url goes from `urlFrom`
 * (exact) to `urlTo`, and, when `rawData` is given, attributes.body.rawData is replaced with it.
 * Guards: step must exist and be custom_webhook; the current url must equal `urlFrom` exactly; `urlTo`
 * must be https; `rawData` must parse as JSON (merge tags sit inside strings). Headers, method and
 * everything else stay as they are. dryRun returns before/after without saving.
 */
export async function setWebhookTarget(client, workflowId, stepId, urlFrom, urlTo, locationId, { rawData, dryRun = false } = {}) {
  if (!/^https:\/\/\S+$/.test(urlTo || '')) throw new Error('--url-to must be an https URL. Nothing changed.');
  if (rawData !== undefined) {
    try { JSON.parse(rawData); } catch (e) { throw new Error(`Body is not valid JSON (${e.message}). Nothing changed.`); }
  }
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  // custom_webhook, or the plain `webhook` action (same attributes.url; it has no raw body), added 2026-12-03
  if (!['custom_webhook', 'webhook'].includes(step.type)) throw new Error(`Step ${stepId} is "${step.type}", not custom_webhook or webhook. Nothing changed.`);
  if (step.type === 'webhook' && rawData !== undefined) throw new Error(`Step ${stepId} is a plain webhook step; it has no raw body. Nothing changed.`);
  const a = step.attributes || {};
  if (a.url !== urlFrom) throw new Error(`Step ${stepId} url is ${JSON.stringify(a.url)}, not --url-from. Nothing changed.`);
  if (urlFrom === urlTo && rawData === undefined) throw new Error('Nothing to change. Nothing changed.');
  const before = { url: a.url, rawData: a.body?.rawData };
  a.url = urlTo;
  if (rawData !== undefined) {
    if (!a.body || typeof a.body !== 'object') throw new Error(`Step ${stepId} has no body object. Nothing changed.`);
    a.body.rawData = rawData;
  }
  const after = { url: a.url, rawData: a.body?.rawData };
  if (dryRun) return { workflowId, stepId, name: step.name, before, after, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, name: step.name, before, after, version: result?.version };
}

/**
 * Add one key/value row to a `webhook` step's Custom Data (read-modify-write, modifiedSteps).
 * GHL sends each row in the payload as body.customData.<key>. Refuses a step that is not `webhook`
 * and a key that is already there, so nothing existing is overwritten. dryRun returns before/after.
 */
export async function setWebhookCustomData(client, workflowId, stepId, key, value, locationId, { dryRun = false } = {}) {
  if (!/^[A-Za-z0-9_]+$/.test(key || '')) throw new Error('--key must be letters, digits or underscores. Nothing changed.');
  if (!value) throw new Error('--value is required. Nothing changed.');
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (step.type !== 'webhook') throw new Error(`Step ${stepId} is "${step.type}", not webhook. Nothing changed.`);
  const a = step.attributes || (step.attributes = {});
  const rows = Array.isArray(a.customData) ? a.customData : [];
  if (rows.some(r => r && r.key === key)) throw new Error(`Step ${stepId} already has custom data key ${key}. Nothing changed.`);
  const before = JSON.parse(JSON.stringify(rows));
  a.customData = [...rows, { key, value }];
  const after = a.customData;
  if (dryRun) return { workflowId, stepId, name: step.name, before, after, dryRun: true };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, name: step.name, before, after, version: result?.version };
}

/**
 * Replace one step's type and attributes with a copy of another step in the same workflow
 * (read-modify-write, modifiedSteps). The target keeps its id, name, order and tree links.
 * Refuses unless the target is currently `expectType` and the source is `sourceType`,
 * so a wrong or stale step id never edits anything.
 */
export async function copyStepConfig(client, workflowId, stepId, fromStepId, expectType, sourceType, locationId) {
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];
  const step = templates.find(t => t.id === stepId);
  const source = templates.find(t => t.id === fromStepId);
  if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (!source) throw new Error(`Source step ${fromStepId} not found in workflow ${workflowId}. Nothing changed.`);
  if (step.type !== expectType) throw new Error(`Step ${stepId} is "${step.type}", expected "${expectType}". Nothing changed.`);
  if (source.type !== sourceType) throw new Error(`Source step ${fromStepId} is "${source.type}", expected "${sourceType}". Nothing changed.`);
  const before = step.type;
  step.type = source.type;
  step.attributes = JSON.parse(JSON.stringify(source.attributes || {}));
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: [stepId] });
  return { workflowId, stepId, fromStepId, typeBefore: before, typeAfter: step.type, version: result?.version };
}

/**
 * Move one linear step to sit right after another step in the same branch (read-modify-write,
 * modifiedSteps). Re-links `next` / `parentKey` (docs/action-schemas.md: parentKey points back to
 * the preceding step) and renumbers `order` along the branch. Refuses branching steps, steps in
 * different branches, and anything that doesn't walk as one clean chain. dryRun returns the new
 * order without saving.
 */
export async function moveStep(client, workflowId, stepId, afterId, locationId, { dryRun = false } = {}) {
  const workflow = await getWorkflow(client, workflowId, locationId);
  const T = workflow.workflowData?.templates || [];
  const by = Object.fromEntries(T.map(t => [t.id, t]));
  const S = by[stepId], A = by[afterId];
  if (!S) throw new Error(`Step ${stepId} not found. Nothing changed.`);
  if (!A) throw new Error(`Step ${afterId} not found. Nothing changed.`);
  if (stepId === afterId) throw new Error('A step cannot move after itself. Nothing changed.');
  if (S.parent !== A.parent) throw new Error('Steps are in different branches. Nothing changed.');
  const one = s => (Array.isArray(s.next) ? (s.next.length <= 1 ? (s.next[0] ?? null) : undefined) : (s.next ?? null));
  for (const s of [S, A]) if (one(s) === undefined || s.type === 'if_else') throw new Error(`Step ${s.id} branches. Nothing changed.`);
  const setNext = (s, v) => { s.next = Array.isArray(s.next) ? (v ? [v] : []) : v; };
  // the branch as a chain, head first
  const sib = T.filter(t => t.parent === S.parent);
  const head = sib.find(t => !sib.some(o => one(o) === t.id));
  const chain = [];
  for (let s = head; s && s.parent === S.parent && !chain.includes(s); s = by[one(s)]) chain.push(s);
  if (chain.length !== sib.length || !chain.includes(S) || !chain.includes(A)) {
    throw new Error(`Branch does not walk as one chain (${chain.length} of ${sib.length} steps). Nothing changed.`);
  }
  const before = chain.map(s => s.name);
  const ids = chain.map(s => s.id).filter(id => id !== stepId);
  ids.splice(ids.indexOf(afterId) + 1, 0, stepId);
  const snap = Object.fromEntries(chain.map(s => [s.id, JSON.stringify([s.next, s.parentKey, s.order])]));
  const firstParentKey = chain[0].parentKey, lastNext = one(chain[chain.length - 1]);
  const baseOrder = Math.min(...chain.map(s => s.order ?? 0));
  ids.forEach((id, i) => {
    const s = by[id];
    s.parentKey = i === 0 ? firstParentKey : ids[i - 1];
    setNext(s, i === ids.length - 1 ? lastNext : ids[i + 1]);
    s.order = baseOrder + i;
  });
  const modified = chain.filter(s => JSON.stringify([s.next, s.parentKey, s.order]) !== snap[s.id]).map(s => s.id);
  const after = ids.map(id => by[id].name);
  if (dryRun) return { workflowId, dryRun: true, before, after, modifiedSteps: modified };
  const result = await saveWorkflow(client, workflow, locationId, { modifiedSteps: modified });
  return { workflowId, before, after, modifiedSteps: modified, version: result?.version };
}

/**
 * Fill an EMPTY workflow with a linear chain of steps whose attributes are given verbatim (copied
 * from known-good steps in a backup, not built from guesses). Assigns ids, order, next, parentKey
 * and saves with createdSteps. Refuses a workflow that already has steps. allowMultiple sets the
 * workflow's existing re-entry field. dryRun returns the templates without saving.
 */
export async function appendSteps(client, workflowId, steps, locationId, { allowMultiple, dryRun = false } = {}) {
  if (!Array.isArray(steps) || !steps.length) throw new Error('No steps given. Nothing changed.');
  for (const s of steps) {
    if (!s.type || !s.name || typeof s.attributes !== 'object') throw new Error('Each step needs type, name and attributes. Nothing changed.');
  }
  const workflow = await getWorkflow(client, workflowId, locationId);
  if ((workflow.workflowData?.templates || []).length) throw new Error('Workflow already has steps; append-steps only fills an empty workflow. Nothing changed.');
  const ids = steps.map(() => generateId());
  const templates = steps.map((s, i) => {
    const t = { id: ids[i], order: i, name: s.name, type: s.type, attributes: JSON.parse(JSON.stringify(s.attributes)) };
    if (i > 0) t.parentKey = ids[i - 1];
    if (i < ids.length - 1) t.next = ids[i + 1];
    return t;
  });
  workflow.workflowData = { ...(workflow.workflowData || {}), templates };
  if (allowMultiple !== undefined) workflow.allowMultiple = !!allowMultiple;
  if (dryRun) return { workflowId, dryRun: true, templates, allowMultiple: workflow.allowMultiple };
  const result = await saveWorkflow(client, workflow, locationId, { createdSteps: ids });
  return { workflowId, steps: templates.map(t => `${t.type} | ${t.name}`), allowMultiple: workflow.allowMultiple, version: result?.version };
}

/**
 * Fill an EMPTY workflow with steps that are already linked to each other (if/else branches too),
 * copied from known-good steps. Every step id is replaced with a new UUID by string replacement over
 * the whole tree, the same way cloneWorkflow does, so next/parent/parentKey/sibling and the ids
 * inside if/else attributes stay consistent. Refuses unless every link points at a step in the file
 * and the workflow is empty. Saves with createdSteps. dryRun returns the templates without saving.
 */
export async function importSteps(client, workflowId, steps, locationId, { allowMultiple, dryRun = false } = {}) {
  if (!Array.isArray(steps) || !steps.length) throw new Error('No steps given. Nothing changed.');
  const known = new Set(steps.map(s => s.id));
  if (known.size !== steps.length || steps.some(s => !s.id || !s.type || !s.name || typeof s.attributes !== 'object')) {
    throw new Error('Each step needs a unique id, type, name and attributes. Nothing changed.');
  }
  const refs = s => [...(Array.isArray(s.next) ? s.next : (s.next ? [s.next] : [])), s.parent, s.parentKey, ...(s.sibling || [])].filter(Boolean);
  for (const s of steps) {
    const bad = refs(s).filter(r => !known.has(r));
    if (bad.length) throw new Error(`Step ${s.id} links to ${bad.join(', ')}, which is not in the file. Nothing changed.`);
  }
  const workflow = await getWorkflow(client, workflowId, locationId);
  if ((workflow.workflowData?.templates || []).length) throw new Error('Workflow already has steps; import-steps only fills an empty workflow. Nothing changed.');
  let serialized = JSON.stringify(steps);
  const idMap = new Map(steps.map(s => [s.id, generateId()]));
  for (const [oldId, newId] of idMap) serialized = serialized.split(oldId).join(newId);
  const templates = JSON.parse(serialized);
  workflow.workflowData = { ...(workflow.workflowData || {}), templates };
  if (allowMultiple !== undefined) workflow.allowMultiple = !!allowMultiple;
  if (dryRun) return { workflowId, dryRun: true, templates, allowMultiple: workflow.allowMultiple };
  const result = await saveWorkflow(client, workflow, locationId, { createdSteps: templates.map(t => t.id) });
  return { workflowId, steps: templates.map(t => `${t.type} | ${t.name}`), allowMultiple: workflow.allowMultiple, version: result?.version };
}

// Template builders for supported action types
const TEMPLATE_BUILDERS = {
  // ── Original 6 ──────────────────────────────────────────────────────
  add_contact_tag: (data) => ({
    attributes: { tags: Array.isArray(data.tags) ? data.tags : [data.tag] },
    name: `Add Tag "${Array.isArray(data.tags) ? data.tags[0] : data.tag}"`,
    type: 'add_contact_tag',
  }),

  remove_contact_tag: (data) => ({
    attributes: { tags: Array.isArray(data.tags) ? data.tags : [data.tag], type: 'remove_contact_tag' },
    name: `Remove Tag "${Array.isArray(data.tags) ? data.tags[0] : data.tag}"`,
    type: 'remove_contact_tag',
  }),

  update_contact_field: (data) => ({
    attributes: {
      type: 'update_contact_field',
      actionType: 'update_field_data',
      fields: data.fields,
    },
    name: data.name || 'Update contact field',
    type: 'update_contact_field',
  }),

  wait: (data) => ({
    attributes: {
      type: 'time',
      startAfter: {
        type: data.unit || 'minutes',
        value: data.value || data.duration || 0,
        when: 'after',
      },
      name: data.name || `Wait ${data.value || data.duration} ${data.unit || 'minutes'}`,
      cat: '',
      isHybridAction: true,
      hybridActionType: 'wait',
      transitions: [],
    },
    name: data.name || `Wait ${data.value || data.duration} ${data.unit || 'minutes'}`,
    type: 'wait',
  }),

  sms: (data) => ({
    attributes: { body: data.body || data.message, attachments: [] },
    name: data.name || 'Send SMS',
    type: 'sms',
  }),

  webhook: (data) => ({
    attributes: {
      type: 'webhook',
      url: data.url,
      method: data.method || 'POST',
      headers: data.headers || [],
      body: data.body || '',
    },
    name: data.name || 'Webhook',
    type: 'webhook',
  }),

  // ── Communication ───────────────────────────────────────────────────
  email: (data) => ({
    attributes: {
      subject: data.subject || '',
      html: data.html || data.body || '',
      from_name: data.from_name,
      from_email: data.from_email,
      reply_to: data.reply_to,
      attachments: data.attachments || [],
      templateId: data.templateId,
      trackOpens: data.trackOpens !== false,
      trackClicks: data.trackClicks !== false,
    },
    name: data.name || 'Send Email',
    type: 'email',
  }),

  // Real builder shape (seen 2026-11-12 in a UI-built step): attributes.attachment = { name, url },
  // url from POST /medias/upload-file. The audioUrl/ttsMessage form is the old guess, kept for compatibility.
  voicemail: (data) => ({
    attributes: data.attachment
      ? { attachment: { name: data.attachment.name, url: data.attachment.url } }
      : {
          audioUrl: data.audioUrl,
          ttsMessage: data.ttsMessage || data.message,
          voiceType: data.voiceType || (data.audioUrl ? 'audio' : 'tts'),
        },
    name: data.name || 'Voicemail',
    type: 'voicemail',
  }),

  manual_call: (data) => ({
    attributes: {
      message: data.message || '',
      userType: data.userType || 'assigned',
      userId: data.userId,
    },
    name: data.name || 'Manual Call',
    type: 'manual_call',
  }),

  internal_notification: (data) => ({
    attributes: {
      type: data.notificationType || data.type || 'email',
      email: data.notificationType === 'email' || !data.notificationType ? {
        subject: data.subject || '',
        html: data.html || data.body || '',
        userType: data.userType || 'assigned',
      } : undefined,
      message: data.message,
      userType: data.userType || 'assigned',
      userId: data.userId,
    },
    name: data.name || 'Send Internal Notification',
    type: 'internal_notification',
  }),

  conversation_ai: (data) => ({
    attributes: { ...data },
    name: data.name || 'Conversation AI',
    type: 'conversation_ai',
  }),

  live_chat_message: (data) => ({
    attributes: { body: data.body || data.message, mediaUrls: data.mediaUrls || [] },
    name: data.name || 'Send Live Chat',
    type: 'live_chat_message',
  }),

  whatsapp: (data) => ({
    attributes: { body: data.body || data.message, mediaUrls: data.mediaUrls || [] },
    name: data.name || 'Send WhatsApp',
    type: 'whatsapp',
  }),

  facebook_messenger: (data) => ({
    attributes: { body: data.body || data.message, mediaUrls: data.mediaUrls || [] },
    name: data.name || 'Send Facebook Message',
    type: 'facebook_messenger',
  }),

  instagram_dm: (data) => ({
    attributes: { body: data.body || data.message, mediaUrls: data.mediaUrls || [] },
    name: data.name || 'Send Instagram DM',
    type: 'instagram_dm',
  }),

  gmb_message: (data) => ({
    attributes: { body: data.body || data.message, mediaUrls: data.mediaUrls || [] },
    name: data.name || 'Send GMB Message',
    type: 'gmb_message',
  }),

  // ── Contact Management ──────────────────────────────────────────────
  create_contact: (data) => ({
    attributes: { ...data },
    name: data.name || 'Create Contact',
    type: 'create_contact',
  }),

  find_contact: (data) => ({
    attributes: { ...data },
    name: data.name || 'Find Contact',
    type: 'find_contact',
  }),

  delete_contact: (data) => ({
    attributes: {},
    name: data.name || 'Delete Contact',
    type: 'delete_contact',
  }),

  assign_user: (data) => ({
    attributes: {
      user_list: Array.isArray(data.users) ? data.users : [data.userId || data.user],
      traffic_split: data.trafficSplit || 'equally',
      only_unassigned_contact: data.onlyUnassigned || false,
      skipIfAssigned: data.skipIfAssigned || false,
    },
    name: data.name || 'Assign to User',
    type: 'assign_user',
  }),

  remove_assigned_user: (data) => ({
    attributes: {},
    name: data.name || 'Remove Assigned User',
    type: 'remove_assigned_user',
  }),

  add_contact_to_dnd: (data) => ({
    attributes: { channel: data.channel || 'all' },
    name: data.name || 'Add to DND',
    type: 'add_contact_to_dnd',
  }),

  remove_contact_from_dnd: (data) => ({
    attributes: { channel: data.channel || 'all' },
    name: data.name || 'Remove from DND',
    type: 'remove_contact_from_dnd',
  }),

  set_dnd: (data) => ({
    attributes: { channel: data.channel || 'all', enabled: data.enabled !== false },
    name: data.name || 'Set DND',
    type: 'set_dnd',
  }),

  add_note: (data) => ({
    attributes: { body: data.body || data.note || data.text },
    name: data.name || 'Add Note',
    type: 'add_note',
  }),

  add_task: (data) => ({
    attributes: {
      title: data.title,
      description: data.description,
      dueDate: data.dueDate,
      assignedTo: data.assignedTo,
    },
    name: data.name || `Add Task "${data.title || ''}"`,
    type: 'add_task',
  }),

  copy_contact: (data) => ({
    attributes: { locationId: data.locationId || data.targetLocation },
    name: data.name || 'Copy Contact',
    type: 'copy_contact',
  }),

  edit_conversation: (data) => ({
    attributes: { action: data.action || 'mark_read' },
    name: data.name || 'Edit Conversation',
    type: 'edit_conversation',
  }),

  // ── Workflow Control ────────────────────────────────────────────────
  if_else: (data) => ({
    attributes: {
      conditions: data.conditions || [],
      matchType: data.matchType || 'all',
      cat: 'conditions',
      nodeType: 'condition-node',
    },
    name: data.name || 'If/Else',
    type: 'if_else',
  }),

  goto: (data) => ({
    attributes: {
      targetId: data.targetId || data.target,
      maxIterations: data.maxIterations || 10,
    },
    name: data.name || 'Go To',
    type: 'goto',
  }),

  add_to_workflow: (data) => ({
    attributes: {
      workflowId: data.workflowId,
      allowMultiple: data.allowMultiple || false,
    },
    name: data.name || 'Add to Workflow',
    type: 'add_to_workflow',
  }),

  remove_from_workflow: (data) => ({
    attributes: {
      allWorkflows: data.allWorkflows || false,
      includeCurrent: data.includeCurrent || false,
      workflowId: data.workflowId || '',
    },
    name: data.name || 'Remove from Workflow',
    type: 'remove_from_workflow',
  }),

  goal_event: (data) => ({
    attributes: { goalName: data.goalName || data.goal, goalValue: data.goalValue },
    name: data.name || `Goal: ${data.goalName || data.goal || ''}`,
    type: 'goal_event',
  }),

  end: (data) => ({
    attributes: {},
    name: data.name || 'End',
    type: 'end',
  }),

  split: (data) => ({
    attributes: {
      splitType: data.splitType || 'percentage',
      paths: data.paths || [{ name: 'Path A', percentage: 50 }, { name: 'Path B', percentage: 50 }],
    },
    name: data.name || 'A/B Split',
    type: 'split',
  }),

  drip: (data) => ({
    attributes: { batchSize: data.batchSize || 1, interval: data.interval || 60 },
    name: data.name || 'Drip Mode',
    type: 'drip',
  }),

  custom_code: (data) => ({
    attributes: {
      code: data.code,
      language: data.language || 'javascript',
      timeout: data.timeout || 30,
    },
    name: data.name || 'Custom Code',
    type: 'custom_code',
  }),

  math_operation: (data) => ({
    attributes: { ...data },
    name: data.name || 'Math Operation',
    type: 'math_operation',
  }),

  // ── Pipeline / Opportunity ──────────────────────────────────────────
  internal_create_opportunity: (data) => ({
    attributes: {
      pipelineId: data.pipelineId || data.pipeline,
      stageId: data.stageId || data.stage,
      name: data.opportunityName || data.dealName || '{{contact.first_name}} {{contact.last_name}}',
      monetaryValue: data.monetaryValue || data.value,
      source: data.source || 'workflow',
      assignedTo: data.assignedTo,
      status: data.status || 'open',
      tags: data.tags || [],
    },
    name: data.name || 'Create Opportunity',
    type: 'internal_create_opportunity',
  }),

  internal_update_opportunity: (data) => ({
    attributes: {
      pipelineId: data.pipelineId || data.pipeline,
      pipelineStageId: data.stageId || data.stage,
      allowBackward: data.allowBackward || false,
      status: data.status,
      monetaryValue: data.monetaryValue || data.value,
    },
    name: data.name || 'Update Opportunity',
    type: 'internal_update_opportunity',
  }),

  find_opportunity: (data) => ({
    attributes: {
      sorting: data.sorting || 'latest',
      __customInputFields__: data.filters || [],
      cat: 'multi-path',
      convertToMultipath: true,
      transitions: data.transitions || [
        { id: crypto.randomUUID(), name: 'Found' },
        { id: crypto.randomUUID(), name: 'Not Found' },
      ],
    },
    name: data.name || 'Find Opportunity',
    type: 'find_opportunity',
  }),

  delete_opportunity: (data) => ({
    attributes: { pipelineId: data.pipelineId || data.pipeline },
    name: data.name || 'Delete Opportunity',
    type: 'delete_opportunity',
  }),

  remove_opportunity: (data) => ({
    attributes: { pipelineId: data.pipelineId || data.pipeline },
    name: data.name || 'Remove Opportunity',
    type: 'remove_opportunity',
  }),

  // ── Integrations ───────────────────────────────────────────────────
  slack_message: (data) => ({
    attributes: {
      channel: data.channel || { id: data.channelId, name: data.channelName },
      text: data.text || data.message || data.body,
      action: data.action || { id: '', name: '' },
      integration: data.integration || { id: data.integrationId, name: data.integrationName },
    },
    name: data.name || 'Send Slack Message',
    type: 'slack_message',
  }),

  google_sheets: (data) => ({
    attributes: {
      spreadsheetId: data.spreadsheetId,
      sheetName: data.sheetName,
      action: data.action || 'append',
      columns: data.columns || [],
      integration: data.integration || { id: data.integrationId, name: data.integrationName },
      lookupColumn: data.lookupColumn,
      lookupValue: data.lookupValue,
    },
    name: data.name || 'Google Sheets',
    type: 'google_sheets',
  }),

  // ── Payments ────────────────────────────────────────────────────────
  send_invoice: (data) => ({
    attributes: { ...data },
    name: data.name || 'Send Invoice',
    type: 'send_invoice',
  }),

  stripe_one_time_charge: (data) => ({
    attributes: {
      amount: data.amount,
      currency: data.currency || 'usd',
      description: data.description,
      integration: data.integration || { id: data.integrationId },
    },
    name: data.name || 'Stripe Charge',
    type: 'stripe_one_time_charge',
  }),

  // ── AI ──────────────────────────────────────────────────────────────
  ai_prompt: (data) => ({
    attributes: { ...data },
    name: data.name || 'AI Prompt',
    type: 'ai_prompt',
  }),

  // ── Appointments ────────────────────────────────────────────────────
  update_appointment_status: (data) => ({
    attributes: { status: data.status },
    name: data.name || `Update Appointment: ${data.status || ''}`,
    type: 'update_appointment_status',
  }),

  booking_link: (data) => ({
    attributes: { calendarId: data.calendarId },
    name: data.name || 'Generate Booking Link',
    type: 'booking_link',
  }),

  // ── Marketing ───────────────────────────────────────────────────────
  fb_conversion_api: (data) => ({
    attributes: {
      eventName: data.eventName || 'Lead',
      pixelId: data.pixelId,
      customData: data.customData || {},
      integration: data.integration || { id: data.integrationId },
    },
    name: data.name || 'Facebook Conversion',
    type: 'fb_conversion_api',
  }),

  // ── IVR ─────────────────────────────────────────────────────────────
  ivr_gather_input: (data) => ({
    attributes: { ...data },
    name: data.name || 'Gather Input on Call',
    type: 'ivr_gather_input',
  }),

  ivr_play_message: (data) => ({
    attributes: { message: data.message, audioUrl: data.audioUrl },
    name: data.name || 'Play Message',
    type: 'ivr_play_message',
  }),

  ivr_connect_call: (data) => ({
    attributes: { ...data },
    name: data.name || 'Connect Call',
    type: 'ivr_connect_call',
  }),

  ivr_end_call: (data) => ({
    attributes: {},
    name: data.name || 'End Call',
    type: 'ivr_end_call',
  }),

  // ── Review ──────────────────────────────────────────────────────────
  send_review_request: (data) => ({
    attributes: { ...data },
    name: data.name || 'Send Review Request',
    type: 'send_review_request',
  }),

  // ── Courses ─────────────────────────────────────────────────────────
  course_grant_offer: (data) => ({
    attributes: { offerId: data.offerId },
    name: data.name || 'Grant Course Access',
    type: 'course_grant_offer',
  }),

  course_revoke_offer: (data) => ({
    attributes: { offerId: data.offerId },
    name: data.name || 'Revoke Course Access',
    type: 'course_revoke_offer',
  }),
};

function generateId() {
  return crypto.randomUUID();
}

/**
 * Add an action to a workflow via read-modify-write.
 * 1. GET the workflow
 * 2. Build a new template and insert it into workflowData.templates
 * 3. Fix next/order linkage
 * 4. PUT the full workflow back
 */
export async function addAction(client, workflowId, actionSpec, locationId) {
  // 1. Get current workflow
  const workflow = await getWorkflow(client, workflowId, locationId);
  const templates = workflow.workflowData?.templates || [];

  // 2. Build the new template
  const builder = TEMPLATE_BUILDERS[actionSpec.type];
  if (!builder) {
    throw new Error(
      `Unknown action type "${actionSpec.type}". Supported: ${Object.keys(TEMPLATE_BUILDERS).join(', ')}`
    );
  }

  const newId = generateId();
  const built = builder(actionSpec.data);
  const position = actionSpec.position ?? templates.length; // default: append at end

  // 3. Build the template entry
  const newTemplate = {
    id: newId,
    order: position,
    attributes: built.attributes,
    name: built.name,
    type: built.type,
  };

  // Insert into templates array
  // Find the template currently at the target position to wire next/parentKey
  if (templates.length === 0) {
    // First action in workflow — no linkage needed
    templates.push(newTemplate);
  } else if (position === 0) {
    // Inserting at the beginning — new template points to current first
    const currentFirst = templates.find(t => t.order === 0);
    if (currentFirst) {
      newTemplate.next = currentFirst.id;
      currentFirst.parentKey = newId;
    }
    // Shift orders
    for (const t of templates) {
      t.order = t.order + 1;
    }
    newTemplate.order = 0;
    templates.unshift(newTemplate);
  } else {
    // Insert at position — wire between previous and next
    // Sort by order to find neighbors
    const sorted = [...templates].sort((a, b) => a.order - b.order);
    const prevTemplate = sorted[position - 1];

    if (prevTemplate) {
      newTemplate.next = prevTemplate.next;
      newTemplate.parentKey = prevTemplate.id;
      prevTemplate.next = newId;
    }

    // Shift orders for templates at or after the insertion point
    for (const t of templates) {
      if (t.order >= position) {
        t.order = t.order + 1;
      }
    }
    newTemplate.order = position;
    templates.splice(position, 0, newTemplate);
  }

  workflow.workflowData.templates = templates;

  // 4. Save with createdSteps
  const result = await saveWorkflow(client, workflow, locationId, {
    createdSteps: [newId],
  });

  return { id: newId, template: newTemplate, result };
}
