/**
 * Builds n8n/website-enquiry/bolagio-website-enquiry.json — the importable n8n workflow for the
 * seven public website enquiries (docs/website-enquiry.md).
 *
 *   node n8n/website-enquiry/build.mjs           write the workflow
 *   node n8n/website-enquiry/build.mjs --check   fail if the committed file is stale
 *
 * Flow:
 *   Webhook (POST, Header Auth, respond via node)
 *     → Validate & render (Code: render.mjs, embedded verbatim)
 *     → Valid? ── no ──→ Respond 422 {accepted:false}
 *        └ yes → Find earlier (Data Table: same enquiry_id OR same dedupe_key)
 *                → Already processed? ── yes ──→ Respond 200 {accepted:true,id,duplicate:true}  (no second e-mail)
 *                   └ no → Send via Microsoft Graph (HTTP Request, existing credential)
 *                          ├ error → Respond 502 {accepted:false}            (website shows its error)
 *                          └ 202 → Record enquiry (Data Table, no personal data; failure tolerated)
 *                                  → Respond 200 {accepted:true,id}
 *
 * Success is answered only after Microsoft Graph accepted the message for delivery.
 * Successful executions are not saved (no guest data in the execution log).
 * A failed execution is reported by W6 "BoLaGio · Error Handler" (n8n/build.mjs) — import that
 * package first, or n8n will not find the error workflow (E-07).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDS } from '../build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'bolagio-website-enquiry.json');
export const WEBHOOK_PATH = 'bolagio-website-enquiry';
export const DATA_TABLE = 'bolagio_website_enquiries';
export const RECIPIENT = 'info@bolagio-residences.de';

const uuid = (seed) => {
  const h = createHash('sha256').update(`bolagio-website-enquiry:${seed}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export function buildWorkflow() {
  const render = fs.readFileSync(path.join(here, 'render.mjs'), 'utf8').replace(/^export \{[^}]*\};?\s*$/m, '').trim();
  const jsCode = [
    '// BoLaGio website enquiry — generated from n8n/website-enquiry/render.mjs. Edit there, not here.',
    '// Configuration: the internal recipient and the mailbox Microsoft Graph sends from.',
    "// mailbox: the sending mailbox (/users/<mailbox>/sendMail), or 'me' for /me/sendMail —",
    '// use whichever URL form the Galerie 26 workflow\'s Graph node already uses successfully.',
    `const CONFIG = { recipient: '${RECIPIENT}', mailbox: '${RECIPIENT}' };`,
    '',
    render,
    '',
    'return [{ json: renderEnquiry($input.first().json.body, CONFIG, new Date()) }];',
  ].join('\n');

  const V = "$('Validate & render').first().json";
  const respond = (name, code, body, position) => ({
    parameters: { respondWith: 'json', responseBody: `={{ JSON.stringify(${body}) }}`, options: { responseCode: code } },
    id: uuid(name),
    name,
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.1,
    position,
  });
  const ifNode = (name, left, position) => ({
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ id: uuid(`${name}:c`), leftValue: left, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and',
      },
      options: {},
    },
    id: uuid(name),
    name,
    type: 'n8n-nodes-base.if',
    typeVersion: 2,
    position,
  });
  const table = { __rl: true, mode: 'list', value: '', cachedResultName: DATA_TABLE };

  const nodes = [
    {
      parameters: { httpMethod: 'POST', path: WEBHOOK_PATH, authentication: 'headerAuth', responseMode: 'responseNode', options: {} },
      id: uuid('Webhook'),
      name: 'Website enquiry',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [0, 300],
      webhookId: uuid('webhookId'),
    },
    {
      parameters: { jsCode },
      id: uuid('Validate & render'),
      name: 'Validate & render',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [220, 300],
    },
    ifNode('Valid?', '={{ $json.valid === true }}', [440, 300]),
    respond('Respond 422 invalid', 422, `{ accepted: false, error: ${V}.error }`, [660, 520]),
    {
      parameters: {
        resource: 'row',
        operation: 'get',
        dataTableId: table,
        matchType: 'anyCondition',
        filters: {
          conditions: [
            { keyName: 'enquiry_id', condition: 'eq', keyValue: `={{ ${V}.id }}` },
            { keyName: 'dedupe_key', condition: 'eq', keyValue: `={{ ${V}.dedupeKey }}` },
          ],
        },
        returnAll: false,
        limit: 1,
      },
      id: uuid('Find earlier'),
      name: 'Find earlier',
      type: 'n8n-nodes-base.dataTable',
      typeVersion: 1,
      position: [660, 200],
      alwaysOutputData: true,
    },
    ifNode('Already processed?', '={{ !!$json.enquiry_id }}', [880, 200]),
    respond('Respond 200 duplicate', 200, `{ accepted: true, id: ${V}.id, duplicate: true }`, [1100, 60]),
    {
      parameters: {
        method: 'POST',
        url: `={{ ${V}.graphUrl }}`,
        authentication: 'predefinedCredentialType',
        nodeCredentialType: 'microsoftOutlookOAuth2Api',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: `={{ JSON.stringify(${V}.graph) }}`,
        options: { timeout: 6000 },
      },
      id: uuid('Send via Microsoft Graph'),
      name: 'Send via Microsoft Graph',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1100, 300],
      onError: 'continueErrorOutput',
    },
    respond('Respond 502 not sent', 502, '{ accepted: false, error: "mail_not_accepted" }', [1320, 480]),
    {
      parameters: {
        resource: 'row',
        operation: 'insert',
        dataTableId: table,
        columns: {
          mappingMode: 'defineBelow',
          value: {
            enquiry_id: `={{ ${V}.record.enquiry_id }}`,
            dedupe_key: `={{ ${V}.record.dedupe_key }}`,
            kind: `={{ ${V}.record.kind }}`,
            environment: `={{ ${V}.record.environment }}`,
            received_at: `={{ ${V}.record.received_at }}`,
          },
          matchingColumns: [],
          schema: ['enquiry_id', 'dedupe_key', 'kind', 'environment', 'received_at'].map((id) => ({
            id,
            displayName: id,
            required: false,
            defaultMatch: false,
            display: true,
            type: 'string',
            canBeUsedToMatch: true,
          })),
        },
        options: {},
      },
      id: uuid('Record enquiry'),
      name: 'Record enquiry',
      type: 'n8n-nodes-base.dataTable',
      typeVersion: 1,
      position: [1320, 240],
      onError: 'continueRegularOutput',
    },
    respond('Respond 200 accepted', 200, `{ accepted: true, id: ${V}.id }`, [1540, 240]),
  ];

  const main = (...targets) => ({ main: targets.map((t) => (t ? [{ node: t, type: 'main', index: 0 }] : [])) });
  const connections = {
    'Website enquiry': main('Validate & render'),
    'Validate & render': main('Valid?'),
    'Valid?': main('Find earlier', 'Respond 422 invalid'),
    'Find earlier': main('Already processed?'),
    'Already processed?': main('Respond 200 duplicate', 'Send via Microsoft Graph'),
    'Send via Microsoft Graph': main('Record enquiry', 'Respond 502 not sent'),
    'Record enquiry': main('Respond 200 accepted'),
  };

  return {
    name: 'BoLaGio · Website Enquiry',
    nodes,
    connections,
    active: false,
    settings: {
      executionOrder: 'v1',
      saveDataSuccessExecution: 'none',
      saveDataErrorExecution: 'all',
      saveManualExecutions: false,
      callerPolicy: 'workflowsFromSameOwner',
      errorWorkflow: IDS.error,
    },
    pinData: {},
    meta: { templateCredsSetupCompleted: false },
    tags: [],
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const json = `${JSON.stringify(buildWorkflow(), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (current !== json) {
      console.error(`${path.relative(process.cwd(), OUT)} is stale — run node n8n/website-enquiry/build.mjs`);
      process.exit(1);
    }
    console.log('✓ workflow is current');
  } else {
    fs.writeFileSync(OUT, json);
    console.log(`→ ${path.relative(process.cwd(), OUT)}`);
  }
}
