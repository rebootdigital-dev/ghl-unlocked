import { buildSmartlistClient } from '../lib/client-builder.js';
import { decodeUserId } from '../lib/smartlist-api-client.js';
import {
  listSmartlists,
  getSmartlist,
  createSmartlist,
  updateSmartlist,
  deleteSmartlist,
  shareSmartlist,
  evalSmartlist,
  applyBulkAction,
  exportSmartlist,
  formatSmartlist,
} from './smartlist.js';

function parseData(raw) {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Invalid --data JSON: ${err.message}`);
    process.exit(1);
  }
}

export function registerSmartlistCommands(program) {
  const sl = program.command('smartlist').description('Smart Lists — CRUD + mass-update contacts (internal API, Firebase token)');
  const jsonOut = (cmd) => cmd.parent.parent.opts().json;

  sl.command('list')
    .description('List smart lists (own + global) for the location')
    .action(async function () {
      const { client, locationId, getIdToken } = buildSmartlistClient(this);
      const userId = decodeUserId(await getIdToken());
      if (!userId) console.warn('Warning: could not derive userId from token; listing global lists only.');
      const res = await listSmartlists(client, { locationId, userId });
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      const lists = res.smartLists || [];
      lists.forEach((l) => console.log(formatSmartlist(l)));
      console.log(`\n${lists.length} smart list(s).`);
    });

  sl.command('get <id>')
    .description('Get one smart list (columns, filterSpecs, sortSpecs)')
    .action(async function (id) {
      const { client } = buildSmartlistClient(this);
      const res = await getSmartlist(client, id);
      console.log(JSON.stringify(res, null, 2));
    });

  sl.command('create')
    .description('Create a smart list (supply filterSpecs via --data; columns default if omitted)')
    .requiredOption('--name <name>', 'List name')
    .option('--data <json>', 'JSON with filterSpecs (and optionally columns)')
    .action(async function (opts) {
      const { client } = buildSmartlistClient(this);
      const res = await createSmartlist(client, { name: opts.name, data: parseData(opts.data) });
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      console.log(`Created smart list ${res.smartList && res.smartList.id}`);
    });

  sl.command('update <id>')
    .description('Update a smart list (full object via --data)')
    .requiredOption('--data <json>', 'Full smart list JSON (columns, filterSpecs, locationId)')
    .action(async function (id, opts) {
      const { client } = buildSmartlistClient(this);
      const res = await updateSmartlist(client, id, parseData(opts.data));
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      console.log(`Updated smart list ${id}`);
    });

  sl.command('delete <id>')
    .description('Delete a smart list (the list definition, not its contacts)')
    .action(async function (id) {
      const { client } = buildSmartlistClient(this);
      await deleteSmartlist(client, id);
      console.log(`Deleted smart list ${id}`);
    });

  sl.command('share <id>')
    .description('Update a smart list\'s sharing (via --data)')
    .option('--data <json>', 'Sharing JSON (e.g. {"sharedWith":[...]})')
    .action(async function (id, opts) {
      const { client } = buildSmartlistClient(this);
      await shareSmartlist(client, id, parseData(opts.data) || {});
      console.log(`Updated sharing for smart list ${id}`);
    });

  sl.command('eval <id>')
    .description('Show the contacts a smart list currently matches')
    .option('--page <n>', 'Page (1-indexed)', (v) => parseInt(v, 10), 1)
    .option('--limit <n>', 'Page size', (v) => parseInt(v, 10), 50)
    .action(async function (id, opts) {
      const { client, locationId } = buildSmartlistClient(this);
      const res = await evalSmartlist(client, id, { locationId, page: opts.page, limit: opts.limit });
      if (jsonOut(this)) return console.log(JSON.stringify(res, null, 2));
      (res.contacts || []).forEach((c) => console.log(`  ${c.id}  ${c.contactName || ''}  ${c.email || ''}`));
      console.log(`\n${(res.contacts || []).length} shown of ${res.total} total.`);
    });

  sl.command('apply <id>')
    .description('Mass-update the contacts a smart list matches')
    .option('--add-tag <tag>', 'Add a tag')
    .option('--remove-tag <tag>', 'Remove a tag')
    .option('--add-to-workflow <workflowId>', 'Add to a workflow')
    .option('--delete', 'Delete the matched contacts (requires --confirm)')
    .option('--export', 'Export matched contacts to CSV (async job)')
    .option('--data <json>', 'Raw bulkActionType/opSpecs override')
    .option('--confirm', 'Required to actually run --delete')
    .option('--dry-run', 'Resolve IDs + print payload without sending')
    .option('--limit <n>', 'Max contacts to act on', (v) => parseInt(v, 10), 500)
    .action(async function (id, opts) {
      const { client, locationId } = buildSmartlistClient(this);

      // Export is a distinct endpoint.
      if (opts.export) {
        if (opts.dryRun) {
          console.log(`DRY RUN — would start an export job for smart list ${id}`);
          return;
        }
        const { smartList } = await getSmartlist(client, id);
        const res = await exportSmartlist(client, id, {
          locationId,
          name: smartList && smartList.listName,
        });
        return console.log(jsonOut(this) ? JSON.stringify(res, null, 2) : `Export job started for ${id}`);
      }

      // Pick the action.
      let action, value, data;
      if (opts.data) {
        data = parseData(opts.data);
      } else if (opts.addTag) { action = 'add-tag'; value = opts.addTag; }
      else if (opts.removeTag) { action = 'remove-tag'; value = opts.removeTag; }
      else if (opts.addToWorkflow) { action = 'add-to-workflow'; value = opts.addToWorkflow; }
      else if (opts.delete) { action = 'delete'; }
      else {
        console.error('Pick an action: --add-tag, --remove-tag, --add-to-workflow, --delete, --export, or --data');
        process.exit(1);
      }

      // Delete is irreversible: without --confirm, force dry-run.
      // A raw --data payload can also resolve to a delete (bulkActionType or opSpecs.opType).
      const dataType = (data && (data.bulkActionType || (data.opSpecs && data.opSpecs.opType))) || '';
      const isDelete = action === 'delete' || /delete/i.test(dataType);
      const send = !opts.dryRun && !(isDelete && !opts.confirm);

      const out = await applyBulkAction(client, id, { action, value, data, locationId, limit: opts.limit, send });

      if (out.documentIds.length === opts.limit) {
        console.warn(`Warning: acted on the first ${opts.limit} matching contact(s); more may match — raise --limit to include them.`);
      }

      if (!send) {
        console.log(`DRY RUN — would act on ${out.documentIds.length} contact(s):`);
        console.log(JSON.stringify(out.payload, null, 2));
        if (isDelete && !opts.confirm) console.log('\nRe-run with --confirm to actually delete.');
        return;
      }
      console.log(jsonOut(this)
        ? JSON.stringify(out.result, null, 2)
        : `Bulk job ${out.result && out.result.bulkRequest && out.result.bulkRequest.id} queued for ${out.documentIds.length} contact(s).`);
    });
}
