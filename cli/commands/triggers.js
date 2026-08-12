// Workflow triggers — the internal API's separate trigger store.
// Verified live (2026-08-02): the builder reads triggers from here, NOT from
// workflowData.triggers. Endpoints live on backend.leadconnectorhq.com and use
// the Firebase `token-id` header (see trigger-api-client.js), unlike the rest of
// the wf domain which uses the GHL session JWT.
//
//   Create: POST   /workflow/{locationId}/trigger
//   List:   GET    /workflow/{locationId}/trigger?workflowId={wf}
//   Delete: DELETE /workflow/{locationId}/trigger/{triggerId}

const TRIGGER_BASE = (locationId) => `/workflow/${locationId}/trigger`;

// Trigger type strings VERIFIED to render in the workflow builder v2, mapped to
// their UI names. Confirmed 2026-08 by creating each via the API and reading back
// how the builder rendered it (recognized name+icon vs a dead generic `{}` box).
// GHL's workflow builder uses the CAMPAIGN-style strings (form_submission,
// trigger_link, dnd_contact, pipeline_stage_updated, note_add, …), NOT the
// `_added` / `_submitted` variants the old docs claimed. 52 verified across an
// 86-candidate sweep; the ~16 remaining catalog items are Apps-tab / ad-network
// integration triggers whose strings aren't guessable. Extend as more are
// verified; unverified strings can still be sent with { force: true }.
export const KNOWN_TRIGGER_TYPES = {
  // Contact
  contact_created: 'Contact created',
  contact_changed: 'Contact changed',
  contact_tag: 'Contact tag',
  dnd_contact: 'Contact DND',
  birthday_reminder: 'Birthday reminder',
  note_add: 'Note added',
  note_changed: 'Note changed',
  task_added: 'Task added',
  task_completed: 'Task completed',
  task_due_date_reminder: 'Task reminder',
  custom_date_reminder: 'Custom date reminder',
  contact_engagement_score: 'Contact engagement score',
  // Events
  form_submission: 'Form submitted',
  two_step_form_submission: 'Order form submission',
  survey_submission: 'Survey submitted',
  trigger_link: 'Trigger link clicked',
  mailgun_email_event: 'Email events',
  customer_reply: 'Customer replied',
  inbound_webhook: 'Inbound webhook',
  scheduler_trigger: 'Scheduler',
  call_status: 'Call details',
  validation_error: 'Number validation',
  facebook_lead_gen: 'Facebook lead form submitted',
  conv_ai_trigger: 'Conversation AI trigger',
  external_tracking: 'External tracking event',
  quiz_submitted: 'Quiz submitted',
  // Appointments
  appointment: 'Appointment status',
  customer_appointment: 'Customer booked appointment',
  service_booking: 'Service booking',
  rental_booking: 'Rental booking',
  // Opportunities
  opportunity_created: 'Opportunity created',
  opportunity_changed: 'Opportunity changed',
  opportunity_status_changed: 'Opportunity status changed',
  pipeline_stage_updated: 'Pipeline stage changed',
  opportunity_decay: 'Stale opportunities',
  // Memberships / Courses
  membership_contact_created: 'New signup',
  user_log_in: 'User login',
  product_access_granted: 'Product access granted',
  product_access_removed: 'Product access removed',
  product_completed: 'Product completed',
  offer_access_granted: 'Offer access granted',
  offer_access_removed: 'Offer access removed',
  category_started: 'Category started',
  category_completed: 'Category completed',
  lesson_started: 'Lesson started',
  lesson_completed: 'Lesson completed',
  // Affiliate
  affiliate_created: 'Affiliate created',
  affiliate_sales: 'New affiliate sales',
  // Ecommerce
  shopify_order_placed: 'Shopify order placed',
  shopify_order_fulfilled: 'Shopify order fulfilled',
  shopify_abandoned_cart: 'Shopify abandoned cart',
  abandoned_checkout: 'Abandoned checkout',
};

// Convenience builders that turn simple flags into the exact `conditions` filter
// shape the builder expects. Captured by round-tripping UI-created triggers.
const CONDITION_BUILDERS = {
  contact_tag: (data) => {
    const tag = data.tag ?? data.value;
    if (!tag) return [];
    return [{
      operator: 'index-of-true',
      field: 'tagsAdded',
      value: tag,
      title: 'Tag added',
      type: 'select',
      id: 'tag-added',
    }];
  },
};

/** Triggers attached to a workflow (excludes soft-deleted ones). */
export async function listTriggers(client, workflowId, locationId) {
  const triggers = await client.get(`${TRIGGER_BASE(locationId)}?workflowId=${workflowId}`);
  return (Array.isArray(triggers) ? triggers : []).filter(t => !t.deleted);
}

/**
 * Attach a trigger to a workflow so contacts can enter it.
 * spec: { type, name?, active?, conditions?, data? }
 *   - conditions: explicit filter array (advanced) — passed through verbatim
 *   - data: simple inputs (e.g. { tag }) fed to a per-type convenience builder
 */
export async function addTrigger(client, workflowId, spec, locationId) {
  const { type, name, conditions, data = {}, active, force } = spec;
  if (!type) throw new Error('Trigger requires a --type (e.g. contact_tag, form_submission, appointment).');
  if (!force && !KNOWN_TRIGGER_TYPES[type]) {
    throw new Error(
      `Unknown trigger type "${type}". The server would accept it, but the builder ` +
      `renders unverified types as a dead generic {} box that never fires.\n` +
      `Verified types: ${Object.keys(KNOWN_TRIGGER_TYPES).join(', ')}.\n` +
      `If you're sure this string is valid, re-run with --force.`
    );
  }

  let finalConditions = conditions;
  if (finalConditions === undefined) {
    const builder = CONDITION_BUILDERS[type];
    finalConditions = builder ? builder(data) : [];
  }

  const body = {
    type,
    name: name || KNOWN_TRIGGER_TYPES[type] || type,
    active: active !== false,
    workflowId,
    conditions: finalConditions,
    actions: [{ workflow_id: workflowId, type: 'add_to_workflow' }],
  };

  return client.post(TRIGGER_BASE(locationId), body);
}

/** Remove a trigger from a workflow. */
export async function deleteTrigger(client, workflowId, triggerId, locationId) {
  return client.delete(`${TRIGGER_BASE(locationId)}/${triggerId}`);
}
