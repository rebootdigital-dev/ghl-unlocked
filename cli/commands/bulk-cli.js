import fs from 'fs';
import { buildSmartlistClient, buildClient } from '../lib/client-builder.js';
import { getSmartlist } from './smartlist.js';
import { getWorkflow } from './workflows.js';
import {
  BULK_OPS,
  buildSchedule,
  buildCreateRequest,
  checkPlan,
  createBulkAction,
  listBulkActions,
  getBulkAction,
  controlBulkAction,
  CONTROL_ACTIONS,
  searchAll,
  tagFilters,
  parseEvery,
  everyToMinutes,
  formatLocal,
  formatBulkRow,
  describeSchedule,
} from './bulk.js';

const collect = (v, prev) => [...(prev || []), v];

function fail(msg) {
  console.error(`bulk: ${msg}`);
  process.exit(1);
}

/** Append one line to the run log when GHL_UNLOCKED_BULK_LOG is set (for example by a wrapper script). Contact ids only. */
function logRun(entry) {
  const file = process.env.GHL_UNLOCKED_BULK_LOG;
  if (!file) return;
  try {
    fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  } catch (err) {
    console.warn(`Warning: could not write the bulk log (${err.message}).`);
  }
}

async function locationTimeZone(client, locationId, override) {
  if (override) return override;
  const res = await client.get(`/locations/${locationId}`);
  const tz = res && res.location && res.location.timezone;
  if (!tz) fail('could not read the location time zone; pass --tz.');
  return tz;
}

function readIds(file) {
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (raw.startsWith('[')) return JSON.parse(raw).map(String);
  return raw.split(/[\s,]+/).filter(Boolean);
}

export function registerBulkCommands(program) {
  const bulk = program
    .command('bulk')
    .description('Bulk actions on contacts: run now, scheduled or drip; list, status, pause, resume, cancel (internal API, Firebase token)');
  const root = (cmd) => cmd.parent.parent.opts();

  bulk.command('run <op> [value]')
    .description(`Create a bulk action. op: ${Object.keys(BULK_OPS).join(' | ')}. Preview only unless --go.`)
    .option('--tag <tag>', 'Contacts with this tag (repeat for AND)', collect)
    .option('--smartlist <id>', 'Contacts a saved smart list matches')
    .option('--ids <file>', 'File of contact ids (one per line, or a JSON array)')
    .option('--title <name>', 'Name shown on the Bulk Actions page')
    .option('--at <datetime>', 'Run once at "YYYY-MM-DD HH:MM" (location time)')
    .option('--drip <n>', 'Drip: contacts per batch')
    .option('--every <interval>', 'Drip: time between batches, e.g. 16m, 2h, 1d')
    .option('--start <datetime>', 'Drip: first batch, "YYYY-MM-DD HH:MM" (location time)')
    .option('--days <days>', 'Drip: send days, e.g. mon-fri, mon,wed,fri, all', 'all')
    .option('--window <from-to>', 'Drip: daily window, e.g. 09:30-17:00')
    .option('--tz <zone>', "Time zone (default: the location's own)")
    .option('--min-gap <interval>', 'Refuse any schedule that sends two contacts closer than this, e.g. 15m')
    .option('--max <n>', 'Refuse if more than this many contacts match', (v) => parseInt(v, 10))
    .option('--confirm', 'Required with --go for delete')
    .option('--go', 'Actually create the bulk action (otherwise preview only)')
    .action(async function (op, value, opts) {
      const def = BULK_OPS[op];
      if (!def) fail(`unknown op "${op}". Use: ${Object.keys(BULK_OPS).join(', ')}.`);
      const sources = [opts.tag ? 'tag' : null, opts.smartlist ? 'smartlist' : null, opts.ids ? 'ids' : null].filter(Boolean);
      if (sources.length !== 1) fail('pick exactly one contact source: --tag, --smartlist or --ids.');
      if (opts.at && opts.drip) fail('use --at or --drip, not both.');
      if (!opts.title) fail('--title is required (it shows on the Bulk Actions page).');

      const { client, locationId } = buildSmartlistClient(this);
      const g = root(this);

      // Contacts
      let contacts;
      let sourceLabel;
      if (opts.tag) {
        contacts = await searchAll(client, { filters: tagFilters(opts.tag), locationId });
        sourceLabel = `tag ${opts.tag.map((t) => `"${t}"`).join(' AND ')}`;
      } else if (opts.smartlist) {
        const { smartList } = await getSmartlist(client, opts.smartlist);
        const filters = (smartList && smartList.filterSpecs && smartList.filterSpecs.filters) || [];
        if (!filters.length) fail(`smart list ${opts.smartlist} has no filters; refusing to act on every contact.`);
        contacts = await searchAll(client, { filters, locationId });
        sourceLabel = `smart list "${smartList.listName}"`;
      } else {
        contacts = readIds(opts.ids).map((id) => ({ id }));
        sourceLabel = `ids from ${opts.ids}`;
      }
      const documentIds = contacts.map((c) => c.id);
      if (!documentIds.length) fail(`no contacts match ${sourceLabel}.`);
      if (opts.max && documentIds.length > opts.max) fail(`${documentIds.length} contacts match, over --max ${opts.max}.`);

      // Workflow name (the UI sends it; GHL shows it on the Bulk Actions page)
      let workflowName;
      let workflowStatus;
      if (op === 'add-to-workflow') {
        if (!value) fail('add-to-workflow needs a workflow id.');
        const { client: wfClient } = buildClient(this);
        const wf = await getWorkflow(wfClient, value, locationId);
        workflowName = wf && wf.name;
        workflowStatus = wf && wf.status;
        if (!workflowName) fail(`workflow ${value} not found.`);
      } else if (def.needsValue && !value) {
        fail(`${op} needs a ${def.needsValue}.`);
      }

      // Schedule
      const mode = opts.drip ? 'drip' : opts.at ? 'scheduled' : 'now';
      let tz = opts.tz;
      if (mode !== 'now') tz = await locationTimeZone(client, locationId, opts.tz);
      let schedule;
      try {
        schedule = buildSchedule({
          mode, tz, start: opts.at || opts.start, batch: opts.drip, every: opts.every, days: opts.days, window: opts.window,
        });
        if (mode === 'drip' && !opts.every) throw new Error('--every is required for a drip.');
      } catch (err) {
        fail(err.message);
      }
      const minGap = opts.minGap ? everyToMinutes(parseEvery(opts.minGap)) : 0;
      const check = checkPlan(schedule.plan, { contactCount: documentIds.length, minGapMinutes: minGap });

      let body;
      try {
        body = buildCreateRequest({ op, value, title: opts.title, workflowName, locationId, documentIds, schedule });
      } catch (err) {
        fail(err.message);
      }

      // Preview
      const go = opts.go && !check.errors.length && !(def.destructive && !opts.confirm);
      if (g.json && !go) {
        console.log(JSON.stringify({ preview: true, checks: check, request: body }, null, 2));
      } else if (!g.json) {
        console.log(go ? 'Creating bulk action:' : 'PREVIEW (nothing sent; add --go to create it):');
        console.log(`  Operation: ${op}${workflowName ? ` -> "${workflowName}" (${workflowStatus})` : value ? ` "${value}"` : ''}`);
        console.log(`  Title:     ${opts.title}`);
        console.log(`  Contacts:  ${documentIds.length} (${sourceLabel})`);
        if (mode === 'now') console.log('  Schedule:  now');
        else if (mode === 'scheduled') console.log(`  Schedule:  once at ${formatLocal(schedule.plan.startMs, tz)} (${tz})`);
        else {
          const p = schedule.plan;
          console.log(`  Schedule:  drip ${p.batch} every ${p.every.n} ${p.every.type}, ${p.days.join(',')}, ${p.window.start}-${p.window.end} (${tz})`);
          const t = check.times;
          console.log(`  Estimate:  ${t.length} batch(es), first ${formatLocal(t[0], tz)}, last ${formatLocal(t[t.length - 1], tz)} (our model of GHL's drip)`);
        }
        if (workflowStatus && workflowStatus !== 'published') console.log(`  !! Workflow is ${workflowStatus}, not published.`);
        check.warnings.forEach((w) => console.log(`  !! ${w}`));
        check.errors.forEach((e) => console.log(`  XX ${e}`));
        if (def.destructive && !opts.confirm) console.log('  XX delete needs --confirm as well as --go.');
      }
      if (!go) {
        if (opts.go) process.exit(1); // asked to run but a check refused it
        return;
      }

      const res = await createBulkAction(client, body);
      const id = res && res.bulkRequest && res.bulkRequest.id;
      logRun({
        profile: g.profile, locationId, action: 'create', id, title: opts.title, op, value,
        scheduleType: body.scheduleType, scheduleStartAt: body.scheduleStartAt, sprintSchedule: body.sprintSchedule,
        contacts: documentIds.length, source: sourceLabel, documentIds,
      });
      if (g.json) return console.log(JSON.stringify(res, null, 2));
      console.log(`Created bulk action ${id} for ${documentIds.length} contact(s). Check: bulk status ${id}`);
    });

  bulk.command('list')
    .description('List recent bulk actions (contacts)')
    .option('--days <n>', 'Look back this many days', (v) => parseInt(v, 10), 30)
    .option('--limit <n>', 'Max rows', (v) => parseInt(v, 10), 25)
    .option('--status <status>', 'Only this status, e.g. scheduled, complete, cancelled, paused')
    .option('--tz <zone>', "Time zone (default: the location's own)")
    .action(async function (opts) {
      const { client, locationId } = buildSmartlistClient(this);
      const tz = await locationTimeZone(client, locationId, opts.tz);
      let list = await listBulkActions(client, { locationId, tz, days: opts.days, limit: opts.limit });
      if (opts.status) list = list.filter((b) => b.status === opts.status);
      if (root(this).json) return console.log(JSON.stringify(list, null, 2));
      list.forEach((b) => console.log(formatBulkRow(b, tz)));
      console.log(`\n${list.length} bulk action(s).`);
    });

  bulk.command('status <id>')
    .description('Show one bulk action: status, progress, schedule')
    .option('--tz <zone>', "Time zone (default: the location's own)")
    .action(async function (id, opts) {
      const { client, locationId } = buildSmartlistClient(this);
      const tz = await locationTimeZone(client, locationId, opts.tz);
      const b = await getBulkAction(client, id, { locationId, tz });
      if (!b) fail(`bulk action ${id} not found in the last 90 days.`);
      if (root(this).json) return console.log(JSON.stringify(b, null, 2));
      const s = b.stats || {};
      const count = (o) => Object.values(o || {}).reduce((n, v) => n + (typeof v === 'number' ? v : 0), 0);
      console.log(`${b.title}\n  id:        ${b.id}\n  status:    ${b.status}`);
      console.log(`  operation: ${b.operationType || b.opType}${b.opSpecs && b.opSpecs.description ? ` (${b.opSpecs.description})` : ''}`);
      console.log(`  schedule:  ${describeSchedule(b, tz)}`);
      console.log(`  progress:  ${s.processed ?? b.processedCount ?? 0}/${s.total ?? b.totalCount ?? '?'} processed, ` +
        `${count(s.success)} ok, ${count(s.error)} errors, ${count(s.warning)} warnings`);
      if (b.sprintSchedule && b.sprintSchedule.nextResume) console.log(`  next:      ${formatLocal(b.sprintSchedule.nextResume, tz)}`);
    });

  for (const action of CONTROL_ACTIONS) {
    bulk.command(`${action} <id>`)
      .description(`${action[0].toUpperCase()}${action.slice(1)} a bulk action. Preview only unless --go.`)
      .option('--tz <zone>', "Time zone (default: the location's own)")
      .option('--go', `Actually ${action} it`)
      .action(async function (id, opts) {
        const { client, locationId } = buildSmartlistClient(this);
        const tz = await locationTimeZone(client, locationId, opts.tz);
        const b = await getBulkAction(client, id, { locationId, tz });
        if (!b) fail(`bulk action ${id} not found in the last 90 days.`);
        if (['cancelled', 'complete'].includes(b.status)) fail(`"${b.title}" is already ${b.status}; nothing to ${action}.`);
        console.log(`${opts.go ? `${action}:` : `PREVIEW (add --go to ${action}):`} "${b.title}" (${b.status}, ${describeSchedule(b, tz)})`);
        if (!opts.go) return;
        const res = await controlBulkAction(client, id, action);
        logRun({ profile: root(this).profile, locationId, action, id, title: b.title, before: b.status, result: res && res.code });
        console.log(root(this).json ? JSON.stringify(res, null, 2) : `${res && res.message ? res.message : 'done'} (${res && res.code})`);
      });
  }
}
