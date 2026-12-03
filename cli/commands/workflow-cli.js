import fs from 'node:fs';
import { buildClient, buildPublicClient, buildTriggerClient } from '../lib/client-builder.js';
import { listWorkflows, getWorkflow, getWorkflowSteps, addAction, setConditionValue, swapStepField, addRemoveTarget, setStepFromEmail, setStepSubject, setStepSmsBody, setStepEmailTemplate, setStepFieldValue, setWebhookTarget, setWebhookCustomData, setAllowMultiple, copyStepConfig, moveStep, appendSteps, importSteps, createWorkflow, publishWorkflow, deleteWorkflow, cloneWorkflow, getWorkflowErrors } from './workflows.js';
import { listTriggers, addTrigger, deleteTrigger } from './triggers.js';
import { enrollInWorkflow, removeFromWorkflow } from './contacts.js';

export function registerWorkflowCommands(program) {
  const wf = program.command('wf').description('Workflow operations');

  wf
    .command('list')
    .description('List all workflows')
    .action(async function() {
      const { client } = buildClient(this);
      const workflows = await listWorkflows(client);
      if (this.parent.parent.opts().json) {
        console.log(JSON.stringify(workflows, null, 2));
      } else {
        for (const w of workflows) {
          console.log(`  ${w.id}  ${w.name}  [${w.status || 'unknown'}]`);
        }
      }
    });

  wf
    .command('create <name>')
    .description('Create a new workflow')
    .option('--status <status>', 'Initial status (draft or published)', 'draft')
    .action(async function(name, opts) {
      const { client, locationId } = buildClient(this);
      const result = await createWorkflow(client, name, locationId, { status: opts.status });
      if (this.parent.parent.opts().json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Workflow created: ${result._id || result.id} — "${name}" [${opts.status}]`);
      }
    });

  wf
    .command('get <id>')
    .description('Get full workflow detail including steps')
    .action(async function(id) {
      const { client, locationId } = buildClient(this);
      const workflow = await getWorkflow(client, id, locationId);
      console.log(JSON.stringify(workflow, null, 2));
    });

  wf
    .command('get-steps <id>')
    .description('Get workflow steps/actions only')
    .action(async function(id) {
      const { client, locationId } = buildClient(this);
      const steps = await getWorkflowSteps(client, id, locationId);
      console.log(JSON.stringify(steps, null, 2));
    });

  wf
    .command('add-action <workflowId>')
    .description('Add an action to a workflow')
    .requiredOption('--type <type>', 'Action type (e.g. add_contact_tag)')
    .requiredOption('--data <json>', 'Action data as JSON string')
    .option('--position <n>', 'Position in action list (0-indexed)', parseInt)
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const actionData = {
        type: opts.type,
        data: JSON.parse(opts.data),
      };
      if (opts.position !== undefined) {
        actionData.position = opts.position;
      }
      const result = await addAction(client, workflowId, actionData, locationId);
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-condition <workflowId>')
    .description('Change one If/Else condition value in a step (must match exactly once; --branch narrows to one branch)')
    .requiredOption('--step <stepId>', 'If/Else step (template) id')
    .requiredOption('--from <value>', 'Current condition value, exact')
    .requiredOption('--to <value>', 'New condition value')
    .option('--branch <branchId>', 'Only look in this branch of the step')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await setConditionValue(client, workflowId, opts.step, opts.from, opts.to, locationId,
        { branch: opts.branch, dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-reentry <workflowId>')
    .description('Turn "allow re-entry" (allowMultiple) on or off for a workflow')
    .option('--on', 'Allow a contact to enter again each time a trigger fires')
    .option('--off', 'Let a contact enter only once')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      if (!!opts.on === !!opts.off) throw new Error('Pass exactly one of --on or --off.');
      const { client, locationId } = buildClient(this);
      const result = await setAllowMultiple(client, workflowId, !!opts.on, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('swap-field <workflowId>')
    .description('Point one step at a different custom field: exact field-id values in its attributes go from --from to --to')
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--from <fieldId>', 'Field id the step uses now')
    .requiredOption('--to <fieldId>', 'Field id it should use')
    .option('--expect <n>', 'Number of matches you expect (guard)', v => parseInt(v, 10))
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await swapStepField(client, workflowId, opts.step, opts.from, opts.to, locationId,
        { expect: opts.expect, dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('add-remove-target <workflowId>')
    .description('Add one workflow to a Remove from Workflow step\'s list (the step then also removes contacts from --target)')
    .requiredOption('--step <stepId>', 'remove_from_workflow step (template) id')
    .requiredOption('--target <workflowId>', 'Workflow id to add to the list')
    .option('--dry-run', 'Show the list before and after without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await addRemoveTarget(client, workflowId, opts.step, opts.target, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-from-email <workflowId>')
    .description('Change one email step\'s From address: exact from_email value goes from --from to --to (from_name untouched)')
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--from <email>', 'From address the step uses now, exact')
    .requiredOption('--to <email>', 'From address it should use')
    .option('--expect <n>', 'Number of matches you expect (guard)', v => parseInt(v, 10))
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await setStepFromEmail(client, workflowId, opts.step, opts.from, opts.to, locationId,
        { expect: opts.expect, dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-subject <workflowId>')
    .description("Change one email step's subject line: exact subject goes from --from to --to (template, body and From untouched)")
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--from <subject>', 'Subject the step uses now, exact')
    .requiredOption('--to <subject>', 'Subject it should use')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await setStepSubject(client, workflowId, opts.step, opts.from, opts.to, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-sms-body <workflowId>')
    .description("Change one SMS step's message body: exact body in --from-file becomes --to-file (attachments untouched)")
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--from-file <path>', 'File holding the body the step sends now, exact (no newline is trimmed)')
    .requiredOption('--to-file <path>', 'File holding the body it should send (no newline is trimmed)')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await setStepSmsBody(client, workflowId, opts.step, fs.readFileSync(opts.fromFile, 'utf8'), fs.readFileSync(opts.toFile, 'utf8'), locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-email-template <workflowId>')
    .description("Point one email step at the template another email step in the same workflow uses (subject, From and tracking untouched)")
    .requiredOption('--step <stepId>', 'Email step (template) id to change')
    .requiredOption('--from-step <stepId>', 'Email step whose template it should use')
    .requiredOption('--expect-template <id>', 'template_id the step uses now (guard)')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await setStepEmailTemplate(client, workflowId, opts.step, opts.fromStep, opts.expectTemplate, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-field-value <workflowId>')
    .description('Set the value one update_contact_field step writes into one field (new value read from --to-file, exact)')
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--field <fieldId>', 'Field id inside the step whose value changes')
    .requiredOption('--to-file <path>', 'File holding the new value (one trailing newline is dropped)')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const to = fs.readFileSync(opts.toFile, 'utf8').replace(/\n$/, '');
      const result = await setStepFieldValue(client, workflowId, opts.step, opts.field, to, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-webhook <workflowId>')
    .description("Repoint one custom_webhook or webhook step: url goes from --url-from (exact) to --url-to; optional --body-file replaces the raw JSON body. Headers untouched.")
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--url-from <url>', 'URL the step posts to now, exact')
    .requiredOption('--url-to <url>', 'URL it should post to (https)')
    .option('--body-file <path>', 'File holding the new raw JSON body (merge tags inside strings)')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const rawData = opts.bodyFile ? fs.readFileSync(opts.bodyFile, 'utf8').replace(/\n$/, '') : undefined;
      const result = await setWebhookTarget(client, workflowId, opts.step, opts.urlFrom, opts.urlTo, locationId,
        { rawData, dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('set-custom-data <workflowId>')
    .description('Add one key/value row to a webhook step\'s Custom Data (sent as body.customData.<key>); refuses an existing key')
    .requiredOption('--step <stepId>', 'Step (template) id')
    .requiredOption('--key <key>', 'Custom data key (letters, digits, underscores)')
    .requiredOption('--value <value>', 'Value, merge tags allowed, e.g. {{custom_values.x}}')
    .option('--dry-run', 'Show what would change without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await setWebhookCustomData(client, workflowId, opts.step, opts.key, opts.value, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('append-steps <workflowId>')
    .description('Fill an EMPTY workflow with a chain of steps whose attributes come verbatim from a JSON file (copy known-good steps)')
    .requiredOption('--file <path>', 'JSON array of {type, name, attributes}')
    .option('--allow-multiple', 'Let a contact enter the workflow again each time the trigger fires')
    .option('--dry-run', 'Show the steps without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const steps = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      const result = await appendSteps(client, workflowId, steps, locationId,
        { allowMultiple: opts.allowMultiple ? true : undefined, dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('import-steps <workflowId>')
    .description('Fill an EMPTY workflow with already-linked steps (if/else branches too) from a JSON file; ids are remapped like clone')
    .requiredOption('--file <path>', 'JSON array of full step templates (id, type, name, attributes, next, parent, parentKey, ...)')
    .option('--allow-multiple', 'Let a contact enter the workflow again each time the trigger fires')
    .option('--dry-run', 'Show the steps without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const steps = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      const result = await importSteps(client, workflowId, steps, locationId,
        { allowMultiple: opts.allowMultiple ? true : undefined, dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('move-step <workflowId>')
    .description('Move one linear step to right after another step in the same branch (re-links next/parentKey/order)')
    .requiredOption('--step <stepId>', 'Step to move')
    .requiredOption('--after <stepId>', 'Step it should follow')
    .option('--dry-run', 'Show the new order without saving')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await moveStep(client, workflowId, opts.step, opts.after, locationId, { dryRun: !!opts.dryRun });
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('copy-step <workflowId>')
    .description("Replace one step's type and attributes with a copy of another step in the same workflow (keeps id, name and links)")
    .requiredOption('--step <stepId>', 'Step to change')
    .requiredOption('--from-step <stepId>', 'Step to copy type and attributes from')
    .requiredOption('--expect-type <type>', 'Current type of --step, exact (guard)')
    .requiredOption('--source-type <type>', 'Type of --from-step, exact (guard)')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildClient(this);
      const result = await copyStepConfig(client, workflowId, opts.step, opts.fromStep, opts.expectType, opts.sourceType, locationId);
      console.log(JSON.stringify(result, null, 2));
    });

  wf
    .command('publish <id>')
    .description('Publish a workflow (status only; add triggers with add-trigger)')
    .action(async function(id) {
      const { client, locationId } = buildClient(this);
      const result = await publishWorkflow(client, id, locationId, true);
      console.log(`Workflow published: ${result._id || result.id || id}`);
      console.log(`Check it can be entered: ghl-unlocked wf triggers ${id}`);
    });

  wf
    .command('unpublish <id>')
    .description('Unpublish a workflow (set to draft)')
    .action(async function(id) {
      const { client, locationId } = buildClient(this);
      const result = await publishWorkflow(client, id, locationId, false);
      console.log(`Workflow set to draft: ${result._id || result.id || id}`);
    });

  wf
    .command('enroll <workflowId>')
    .description('Add a contact to a workflow')
    .requiredOption('--contact <id>', 'Contact ID')
    .action(async function(workflowId, opts) {
      const { client } = buildPublicClient(this);
      const now = new Date();
      const offset = -now.getTimezoneOffset();
      const sign = offset >= 0 ? '+' : '-';
      const pad = n => String(Math.abs(n)).padStart(2, '0');
      const tz = sign + pad(Math.floor(offset / 60)) + ':' + pad(offset % 60);
      const eventTime = now.toISOString().slice(0, 19) + tz;
      const result = await enrollInWorkflow(client, opts.contact, workflowId, eventTime);
      console.log('Contact enrolled in workflow.');
    });

  wf
    .command('unenroll <workflowId>')
    .description('Remove a contact from a workflow')
    .requiredOption('--contact <id>', 'Contact ID')
    .action(async function(workflowId, opts) {
      const { client } = buildPublicClient(this);
      await removeFromWorkflow(client, opts.contact, workflowId);
      console.log('Contact removed from workflow.');
    });

  wf
    .command('delete <id>')
    .description('Delete a workflow')
    .action(async function(id) {
      const { client, locationId } = buildClient(this);
      await deleteWorkflow(client, id, locationId);
      console.log(`Workflow deleted: ${id}`);
    });

  wf
    .command('clone <id>')
    .description('Clone a workflow (with remapped step IDs)')
    .option('--name <name>', 'Name for the cloned workflow')
    .action(async function(id, opts) {
      const { client, locationId } = buildClient(this);
      const result = await cloneWorkflow(client, id, locationId, opts.name);
      if (this.parent.parent.opts().json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Workflow cloned: ${result.id || result._id}`);
      }
    });

  wf
    .command('triggers <workflowId>')
    .description('List triggers attached to a workflow')
    .action(async function(workflowId) {
      const { client, locationId } = buildTriggerClient(this);
      const triggers = await listTriggers(client, workflowId, locationId);
      if (this.parent.parent.opts().json) {
        console.log(JSON.stringify(triggers, null, 2));
      } else if (triggers.length === 0) {
        console.log('  (no triggers — contacts cannot enter this workflow yet)');
      } else {
        for (const t of triggers) {
          console.log(`  ${t.id}  ${t.name}  [${t.type}]  active=${t.active}`);
        }
      }
    });

  wf
    .command('add-trigger <workflowId>')
    .description('Add a trigger so contacts can enter the workflow')
    .requiredOption('--type <type>', 'Trigger type (e.g. contact_tag, form_submission, appointment)')
    .option('--name <name>', 'Display name (defaults per type)')
    .option('--tag <tag>', 'For contact_tag: the tag that fires the trigger')
    .option('--data <json>', 'Advanced: conditions filter array as JSON')
    .option('--force', 'Allow a --type not in the verified list (may not render/fire)')
    .action(async function(workflowId, opts) {
      const { client, locationId } = buildTriggerClient(this);
      const spec = { type: opts.type, name: opts.name, force: opts.force };
      if (opts.data) spec.conditions = JSON.parse(opts.data);
      if (opts.tag) spec.data = { tag: opts.tag };
      let result;
      try {
        result = await addTrigger(client, workflowId, spec, locationId);
      } catch (err) {
        console.error(err.message);
        process.exit(1);
      }
      if (this.parent.parent.opts().json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Trigger added: ${result.id} [${opts.type}]`);
      }
    });

  wf
    .command('delete-trigger <workflowId> <triggerId>')
    .description('Delete a trigger from a workflow')
    .action(async function(workflowId, triggerId) {
      const { client, locationId } = buildTriggerClient(this);
      await deleteTrigger(client, workflowId, triggerId, locationId);
      console.log(`Trigger deleted: ${triggerId}`);
    });

  wf
    .command('errors')
    .description('Get workflow error count')
    .action(async function() {
      const { client, locationId } = buildClient(this);
      const result = await getWorkflowErrors(client, locationId);
      console.log(JSON.stringify(result, null, 2));
    });
}
