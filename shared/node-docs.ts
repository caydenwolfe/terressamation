/**
 * Documentation data for every built-in node, every app integration, and
 * custom API nodes. The in-app Documentation page and tests read this list;
 * docs/NODES.md carries the same reference for people reading the repo.
 */

import { NODE_TYPES } from './catalog';
import { getIntegrationDef } from './integrations/index';
import type { NodeTypeDef } from './types';

export type NodeDocCategory =
  | 'trigger'
  | 'ai'
  | 'core'
  | 'logic'
  | 'data'
  | 'action'
  | 'integration'
  | 'custom';

export interface NodeDocField {
  /** Config key in the node settings. */
  key: string;
  label: string;
  description?: string;
  required?: boolean;
}

export interface NodeDocEntry {
  /** Catalog node type, for example `core.http`, `app.google-calendar`, or `custom` for custom API nodes. */
  type: string;
  name: string;
  category: NodeDocCategory;
  categoryLabel: string;
  /** Optional grouping label, for example Google, Microsoft, Core, or Developer tools. */
  group?: string;
  /** One or two plain sentences about what the node does. */
  summary: string;
  /** Plain explanation of what happens at run time. */
  howItWorks: string;
  /** How the node is implemented in code: files, functions, and the mechanism. */
  code: string;
  fields?: NodeDocField[];
  outputs?: string;
  tips?: string[];
  keywords?: string[];
}

/** Category order and labels used by the Documentation tab and Markdown docs. */
export const NODE_DOC_CATEGORIES: { id: NodeDocCategory; label: string }[] = [
  { id: 'trigger', label: 'Triggers' },
  { id: 'ai', label: 'AI' },
  { id: 'core', label: 'Core' },
  { id: 'logic', label: 'Logic' },
  { id: 'data', label: 'Data' },
  { id: 'action', label: 'Actions' },
  { id: 'integration', label: 'Integrations' },
  { id: 'custom', label: 'Custom API' },
];

const CATEGORY_LABEL: Record<NodeDocCategory, string> = Object.fromEntries(
  NODE_DOC_CATEGORIES.map((entry) => [entry.id, entry.label]),
) as Record<NodeDocCategory, string>;

interface NodeDocText {
  group: string;
  summary: string;
  howItWorks: string;
  code: string;
  outputs: string;
  tips: string[];
  keywords: string[];
  extraFields?: NodeDocField[];
}

/** Shared code note for app integration nodes. */
function integrationCode(file: string, extra = ''): string {
  const base =
    `shared/integrations/${file} defines this service (base URL, auth, operations, fields). ` +
    'shared/integrations/index.ts builds the app.* catalog node from that definition. ' +
    'server/engine.ts default branch calls executeIntegration() in server/integrations.ts, which resolves expressions, ' +
    'applies auth from node settings or a saved connection (credentialHeaders), sends the request with integrationRequest() ' +
    'and shapes results with resultKey or emitArray.';
  const browser =
    ' The browser edition runs the same executor from src/lib/browser/backend.ts, so requests go directly from the browser and the service must allow CORS.';
  return `${base}${extra ? ` ${extra}` : ''}${browser}`;
}

/**
 * Generated docs for app integrations that do not have a hand-written DOC_TEXT
 * entry. The text comes from the integration definition so every new service
 * ships with useful documentation and code notes.
 */
function fallbackIntegrationText(def: NodeTypeDef): NodeDocText | undefined {
  if (!def.type.startsWith('app.')) return undefined;
  const integration = getIntegrationDef(def.type);
  if (!integration) return undefined;
  const ops = integration.operations.map((op) => op.label).join(', ');
  const authText =
    integration.auth.kind === 'none'
      ? 'no API key'
      : integration.auth.kind === 'bearer'
        ? 'a bearer token'
        : integration.auth.kind === 'basic'
          ? 'a username and password'
          : `an API key in the ${integration.auth.headerName} header`;
  const summary =
    def.description.trim().length > 20
      ? def.description
      : `${def.label} connects your workflow to the ${def.label} API.`;
  const setupStep =
    integration.auth.kind === 'none'
      ? 'Fill any account, site, or token field the operation needs. Some operations need no key at all.'
      : integration.auth.kind === 'bearer'
        ? `Get your ${integration.auth.tokenLabel.toLowerCase()} from your ${def.label} account and paste it in the node settings, or pick a saved HTTP connection.`
        : integration.auth.kind === 'basic'
          ? `Enter your ${integration.auth.usernameLabel.toLowerCase()} and ${integration.auth.passwordLabel.toLowerCase()} from your ${def.label} account, or pick a saved HTTP connection.`
          : `Get your ${integration.auth.tokenLabel.toLowerCase()} from your ${def.label} account and paste it as the ${integration.auth.headerName} value, or pick a saved HTTP connection.`;
  return {
    group: 'App integrations',
    summary,
    howItWorks:
      `${def.label} sends requests to ${integration.baseUrl} using ${authText} and returns the JSON response as items. ` +
      `Operations: ${ops}. Each input item runs the selected operation once, and the response is shaped by the operation result key or array setting. ` +
      `To use it: add the node, pick an operation, enter the credentials and fields, then click Run and open this step to see the response.`,
    code: integrationCode(
      'index.ts',
      `The ${def.label} service definition uses ${authText}; server/integrations.ts executeIntegration() handles auth, templates, and result shaping for app.${integration.id}.`,
    ),
    outputs: `main: the ${def.label} API response as one item, or one item per record for list operations, with _http.statusCode.`,
    tips: [
      `Add the ${def.label} node from the palette and pick an operation in the node settings.`,
      setupStep,
      'Fill the operation fields. Use {{ $json.field }} to pass a value from an earlier step, for example {{ $json.email }}.',
      'Token, password, and other credential fields are masked in the Inspector. Click the eye icon to show a value. Exports remove these credentials.',
      'Click Run or Test workflow, then open this step in the Run panel to see the returned data and any error message.',
      'The browser edition sends requests directly from this tab, so the service must allow cross-origin browser requests.',
    ],
    keywords: [integration.id, 'integration', 'api', ...(integration.aliases ?? [])],
  };
}

const DOC_TEXT: Record<string, NodeDocText> = {
  /* ------------------------------- Triggers ------------------------------ */
  'trigger.manual': {
    group: 'Triggers',
    summary: 'Start the workflow by hand from the editor or a test run.',
    howItWorks:
      'Emits one item. A live run uses the trigger data supplied by the caller, such as the test payload; otherwise it reads the Sample payload JSON from the node settings. If the payload is not an object, it is wrapped as { data: value }.',
    code:
      'shared/catalog.ts defines trigger.manual with samplePayload. server/engine.ts executeNode case "trigger.manual" picks options.triggerData or parses samplePayload with parseJsonValue() and returns one main item. runWorkflow() starts here when no startNodeId is given.',
    outputs: 'main: one item with the payload object.',
    tips: ['Use the Sample payload tab in the inspector to set test data.', 'Paste any object to simulate the input of the next steps.'],
    keywords: ['manual', 'start', 'run', 'test', 'payload', 'button'],
  },
  'trigger.webhook': {
    group: 'Triggers',
    summary: 'Run when an HTTP request hits the workflow webhook path.',
    howItWorks:
      'Emits one item with { body, query, headers, method }. When a request carries body, query, headers, or method fields, those become the trigger item. Choose open access, a shared secret header, HTTP Basic auth with a username and password, or an HMAC-SHA256 signature of the raw request body (sent in a configurable header as sha256=<hex> or plain hex). HMAC verification signs the exact bytes received, so send JSON with Content-Type: application/json. There is no timestamp tolerance or replay protection. An optional Link expiry blocks requests with HTTP 410 after the date and time; an invalid expiry blocks the link with HTTP 410 "This link is not available." A revoked link (config revoked: true) is blocked with HTTP 410 "This link has been revoked." until you restore it. Rotating the link replaces the path with a new random value, so the old URL returns HTTP 404, while keeping the same expiry, submission limit, and used count. An optional Submission limit accepts only that many requests before returning HTTP 429. Accepted requests consume one count; failed method or auth checks do not. Counters persist per trigger in the data folder (server) or browser local storage and count only accepted requests, even when the workflow later fails. Headers and auth values are redacted before the run is saved. In the server edition the endpoint is /api/webhooks/<path>; in the browser edition a local tester page (#/webhooks/<path>) calls the in-browser backend, and external URLs need the server edition. The local tester signs the compact JSON body it sends.',
    code:
      'shared/catalog.ts defines path, method, sampleBody, auth, authHeader, authToken, basicUsername, basicPassword, hmacSecret, hmacHeader, expiresAt, maxSubmissions, and the revoked key. shared/webhook-auth.ts provides verifyBasicAuth(), verifyHmacSignature(), hmacSha256Hex(), and normalizeHmacHeaderName() using Web Crypto only. shared/public-limits.ts provides parseLinkExpiry(), normalizeSubmissionLimit(), evaluatePublicLimit(), publicLimitKey(), and rotatePublicPath(); server Store and BrowserStore keep counters in public-limits.json or browser publicCounters. server/engine.ts case "trigger.webhook" shapes the trigger item. server/app.ts handles /api/webhooks/:path: finds active workflows with a matching enabled node, checks method, revocation or expiry, auth, and the submission cap, then runs runWorkflowWithStore() with mode "webhook"; it captures the raw JSON body for HMAC checks. A revoked link is logged with outcome revoked. The browser uses webhookRoutes() in src/lib/browser/backend.ts and src/pages/WebhookTester.tsx with the same helpers, and src/builder/Inspector.tsx adds Revoke link, Restore link, and Rotate link controls.',
    outputs: 'main: one item with { body, query, headers, method }.',
    tips: [
      'Flip Live in the top bar before sending requests.',
      'Use a long random value and store it in Connections or a password manager, not in chat or email.',
      'HMAC signatures cover the raw body bytes. There is no replay protection, so use HTTPS and check timestamps in a first step if you need them.',
      'Use Revoke link or Rotate link in the trigger card if the URL was shared too widely. Old links return HTTP 404 after rotation.',
      'Set a Link expiry or Submission limit before sharing the webhook URL with other people. An invalid expiry blocks the link.',
    ],
    keywords: ['webhook', 'http', 'endpoint', 'request', 'post', 'trigger', 'local tester', 'basic auth', 'hmac', 'signature', 'expiry', 'limit', 'revoke', 'rotate'],
  },
  'trigger.schedule': {
    group: 'Triggers',
    summary: 'Run on a repeating interval, once a day at a set time, or on a cron schedule.',
    howItWorks:
      'Emits one item with executedAt and scheduledAt ISO times. Simple modes add N minutes or hours or run daily at a 24h time. Custom cron mode accepts 5 fields (minute hour day-of-month month day-of-week) or 6 fields with leading seconds, with lists, ranges, steps, and month or weekday names. When day-of-month and day-of-week are both restricted, either match runs the workflow. Daily at-times and cron schedules use the workflow Timezone setting when it is a valid IANA name, and local time otherwise; daylight-saving gaps are skipped and repeated times run in order. The server edition polls active workflows every 15 seconds; the first time a trigger is seen its clock starts at now, then it runs when getNextScheduleRun() says it is due. The browser edition does the same while the site is open in a tab. Missed runs run once when the tab or server is available again.',
    code:
      'shared/schedule.ts exports parseCronExpression(), isValidCronExpression(), getNextCronRun(), getNextScheduleRun(), isValidTimeZone(), and describeSchedule(). It converts wall-clock times with Intl.DateTimeFormat and no dependencies. server/engine.ts case "trigger.schedule" builds the timestamp item. server/scheduler.ts startScheduler() drives the server edition (started in server/index.ts) and passes workflow.settings.timezone; it stores state in schedules.json. src/lib/browser/scheduler.ts startBrowserScheduler() drives the browser edition (started in src/main.tsx) with the same timezone argument and stores state in browser scheduleRuns.',
    outputs: 'main: one item with { executedAt, scheduledAt }.',
    tips: [
      'Browser schedules run only while a tab with the site is open.',
      'Set Timezone in Workflow settings for daily and cron triggers; leave it blank to use local time.',
      'Invalid cron expressions never run; fix them before publishing.',
    ],
    keywords: ['schedule', 'timer', 'cron', 'daily', 'interval', 'every', 'repeat', 'timezone', 'seconds'],
  },
  'trigger.form': {
    group: 'Triggers',
    summary: 'Show a hosted form page and run when someone submits it.',
    howItWorks:
      'Emits one item with { body, query, headers, method }, where body holds the validated answers. Required fields, email format, number values, and select options are checked before the workflow runs. A Respond to Webhook node can send a custom reply. An optional Link expiry blocks the form with HTTP 410 after the date and time; an invalid expiry blocks the link with HTTP 410 "This link is not available." A revoked link (config revoked: true) returns HTTP 410 "This link has been revoked." until restored. Rotating the link replaces the path with a new random value, so the old link returns HTTP 404, while keeping the same expiry, submission limit, and used count. An optional Submission limit accepts only that many replies before returning HTTP 429. Accepted submissions consume one count; invalid submissions do not. Counters persist per trigger in the data folder (server) or browser local storage, even when the workflow later fails. In the browser edition the form link (#/forms/<path>) is local to this browser and works while the workflow is Live; a public link for other people needs the server edition.',
    code:
      'shared/catalog.ts stores fields as JSON, plus expiresAt, maxSubmissions, and the revoked key. shared/public-limits.ts provides parseLinkExpiry(), normalizeSubmissionLimit(), evaluatePublicLimit(), publicLimitKey(), and rotatePublicPath(); server Store and BrowserStore keep counters in public-limits.json or browser publicCounters. src/lib/browser/backend.ts formSchemaFor() and validateSubmission() parse and check fields. server/app.ts serves GET and POST /api/forms/:path in the server edition and checks revocation or expiry and the cap before running; src/lib/browser/backend.ts formRoutes() runs the same logic locally. src/pages/PublicForm.tsx renders the page. src/builder/Inspector.tsx adds Revoke link, Restore link, and Rotate link controls.',
    outputs: 'main: one item with { body, query, headers, method }.',
    tips: ['Fields is a JSON array with name, label, type, and required.', 'Add Respond to Webhook after the trigger to control the thank-you reply.', 'Use Revoke link or Rotate link in the trigger card to close or replace a link you shared by mistake. Old links return HTTP 404 after rotation.', 'Set a Link expiry or Submission limit to stop replies automatically. Leave both blank for an open form.'],
    keywords: ['form', 'hosted', 'submit', 'feedback', 'public', 'trigger', 'expiry', 'limit', 'revoke', 'rotate'],
  },
  'trigger.chat': {
    group: 'Triggers',
    summary: 'Give the workflow a chat page that runs on each message.',
    howItWorks:
      'Emits one item with { message, sessionId, history }. The reply comes from the execution response body, a field named reply, text, answer, message, or output, or the matching field on the first output item. An optional Link expiry blocks the chat page with HTTP 410 after the date and time; an invalid expiry blocks the link with HTTP 410 "This link is not available." A revoked link (config revoked: true) returns HTTP 410 "This link has been revoked." until restored. Rotating the link replaces the path with a new random value, so the old link returns HTTP 404, while keeping the same expiry, submission limit, and used count. An optional Submission limit accepts only that many messages before returning HTTP 429. Each accepted message consumes one count; empty or invalid messages do not. Counters persist per trigger in the data folder (server) or browser local storage, even when the workflow later fails. In the browser edition the chat link (#/chat/<path>) works locally in this browser while Live; a public page for other people needs the server edition.',
    code:
      'shared/catalog.ts defines path, title, greeting, placeholder, sampleMessage, expiresAt, maxSubmissions, and the revoked key. shared/public-limits.ts provides parseLinkExpiry(), normalizeSubmissionLimit(), evaluatePublicLimit(), publicLimitKey(), and rotatePublicPath(); server Store and BrowserStore keep counters in public-limits.json or browser publicCounters. server/engine.ts case "trigger.chat" shapes the message item. server/app.ts handles GET and POST /api/chat/:path and checks revocation or expiry; src/lib/browser/backend.ts chatRoutes() and replyFromExecution() run it locally. src/pages/PublicChat.tsx renders the page. src/builder/Inspector.tsx adds Revoke link, Restore link, and Rotate link controls.',
    outputs: 'main: one item with { message, sessionId, history }.',
    tips: ['Return a field called reply or text for a clean chat answer.', 'History keeps the last messages from the same session.', 'Use Revoke link or Rotate link in the trigger card to close or replace a link you shared by mistake. Old links return HTTP 404 after rotation.', 'Set a Link expiry or Submission limit to stop new messages automatically.'],
    keywords: ['chat', 'message', 'assistant', 'public', 'bot', 'trigger', 'expiry', 'limit', 'revoke', 'rotate'],
  },

  /* ---------------------------------- AI --------------------------------- */
  'ai.agent': {
    group: 'AI',
    summary: 'Write, draft, or reason with a prompt and the incoming data.',
    howItWorks:
      'For each item it resolves the system prompt and prompt with expressions. In Demo AI mode it builds a deterministic reply from the item data; with Ollama, an OpenAI-compatible connection, or AI Horde it sends the messages to completeChat(). The answer is saved in the output field on a copy of the item.',
    code:
      'shared/catalog.ts defines ai.agent fields. server/engine.ts case "ai.agent" resolves prompts with resolveText()/resolveValue(), calls demoAgentReply() for Demo AI or callAi() otherwise. aiSettings() reads provider, model, temperature, and the credentialId lookup from state.options.credentials. callAi() delegates to completeChat() in server/ai.ts.',
    outputs: 'main: each item with the answer saved in outputField (default "text").',
    tips: ['Demo AI is free and offline; pick a saved connection for real model output.', 'If the prompt is empty, the whole item JSON is sent.'],
    keywords: ['ai', 'agent', 'llm', 'openai', 'ollama', 'horde', 'prompt', 'generate'],
  },
  'ai.summarize': {
    group: 'AI',
    summary: 'Turn long text into a short, clear summary.',
    howItWorks:
      'Resolves the text expression, then either uses the built-in extractive summarizer in Demo AI mode or asks the chosen model for a summary within Max words. It adds the summary field and keeps the other item fields.',
    code:
      'server/engine.ts case "ai.summarize" uses demoSummarize() and wordCount() for Demo AI or callAi() with a summarizer system message. server/ai.ts completeChat() handles real providers.',
    outputs: 'main: each item with the summary saved in outputField (default "summary").',
    tips: ['Set Max words to control length.', 'Great after HTTP, Gmail, or form nodes.'],
    keywords: ['summarize', 'summary', 'shorten', 'text', 'ai'],
  },
  'ai.classify': {
    group: 'AI',
    summary: 'Sort text into one of your categories.',
    howItWorks:
      'Splits the Categories text on commas. Demo AI scores keywords for each label; real models return JSON that is checked against the allowed labels. Each item gets the chosen category, a confidence from 0 to 1, and a short reason.',
    code:
      'server/engine.ts case "ai.classify" calls demoClassify() for Demo AI or parseAiObject() on the model reply; it matches the label case-insensitively and clamps confidence. Categories come from configValue("categories").',
    outputs: 'main: each item plus category (outputField), confidence, and reason.',
    tips: ['Use two to ten clear labels.', 'Keep labels short and different from each other.'],
    keywords: ['classify', 'category', 'route', 'label', 'triage', 'ai'],
  },
  'ai.extract': {
    group: 'AI',
    summary: 'Pull structured fields out of messy text.',
    howItWorks:
      'Reads a comma-separated list of field names from Fields to extract. Demo AI matches names, emails, dates, amounts, and similar values with rules; real models return a JSON object. The object is saved in the output field on the item.',
    code:
      'server/engine.ts case "ai.extract" calls demoExtract() in Demo AI mode or parseAiObject() with callAi() for real providers; keys come from splitting schema on commas.',
    outputs: 'main: each item with an object in outputField (default "data").',
    tips: ['Use simple key names like name, email, company, priority.', 'Missing values are left out of the extracted object.'],
    keywords: ['extract', 'parse', 'fields', 'structured', 'json', 'ai'],
  },
  'ai.sentiment': {
    group: 'AI',
    summary: 'Read the mood of a message as positive, neutral, or negative.',
    howItWorks:
      'Demo AI uses a word-scoring function; real models return JSON with sentiment, score, and reason. The result adds the sentiment label, a score from -1 to 1, and a reason to each item.',
    code:
      'server/engine.ts case "ai.sentiment" uses demoClassifySentiment() for Demo AI or parseAiObject() with callAi(); score is clamped to -1..1 and the label falls back from the score when needed.',
    outputs: 'main: each item plus sentiment (outputField), score, and reason.',
    tips: ['Use it to flag angry replies before routing.', 'Score near zero means neutral.'],
    keywords: ['sentiment', 'mood', 'positive', 'negative', 'feeling', 'ai'],
  },
  'ai.translate': {
    group: 'AI',
    summary: 'Translate text into another language.',
    howItWorks:
      'Resolves the text and Target language, then asks the chosen model for a translation that keeps meaning and tone. Demo AI cannot translate and returns a note plus the original text, so connect a model provider for real translations.',
    code:
      'server/engine.ts case "ai.translate" builds a translator system prompt and calls callAi(); the reply is stored in outputField. Demo mode returns a fixed explanation string.',
    outputs: 'main: each item with the translation in outputField (default "translation").',
    tips: ['Connect Ollama or an OpenAI-compatible provider for real output.', 'Language names like Spanish or Japanese work well.'],
    keywords: ['translate', 'language', 'localize', 'ai'],
  },
  'ai.route': {
    group: 'AI',
    summary: 'Send each item to a path chosen by AI.',
    howItWorks:
      'Reads the text and sorts it into your categories, up to three. The first category label uses the category1 output, the second uses category2, and the third uses category3. Items that match no label go to fallback. Demo AI picks the label by matching keywords, so it works offline; a real provider reads the whole message.',
    code:
      'shared/catalog.ts defines text, categories, and the shared AI provider fields. server/engine.ts case "ai.route" uses demoClassify() in demo mode or callAi() with a JSON reply for real providers, then pushes each item to category1, category2, category3, or fallback.',
    outputs: 'category1, category2, category3, and fallback lists of items.',
    tips: ['Put the labels in the order of the outputs you want.', 'Connect AI Router straight to actions instead of adding a Switch step.', 'Use AI Classifier and Switch if you need more than three paths.'],
    keywords: ['router', 'route', 'triage', 'branch', 'intent', 'assign', 'ai'],
  },
  'ai.knowledge': {
    group: 'AI',
    summary: 'Find the best answer in your notes and reply with it.',
    howItWorks:
      'Splits your notes into one line per note and scores each note by how many words it shares with the question. The top matches are listed in matches and the best line becomes the answer. Demo AI returns the best matching line with no API key. A real provider reads the top matches and writes a short answer from them, and says it does not know when the notes do not cover the question.',
    code:
      'server/engine.ts case "ai.knowledge" tokenizes with knowledgeTokens() and stop words, scores notes by shared words, keeps topMatches notes, and returns the answer with matches and score. Demo mode picks the best note; real providers call callAi() with the notes as context.',
    outputs: 'main: each item with the answer in outputField (default "answer"), matches, and score.',
    tips: ['Put one fact or answer on each line of Your notes.', 'Set topMatches to 3 or more for better answers with a real model.', 'Demo AI is free and offline: try your notes before connecting a provider.'],
    keywords: ['rag', 'knowledge', 'faq', 'docs', 'support', 'answer', 'notes', 'search', 'ai'],
  },
  'ai.safety': {
    group: 'AI',
    summary: 'Find private data or banned words in text.',
    howItWorks:
      'Scans the text for emails, phone numbers, card-like numbers, and any banned words you list. It adds safe (true when nothing was found), flags (a list like email, phone number, card number, or word: spam), and redacted, which replaces the matches with [email], [phone], [card], or [hidden]. It works offline with no API key.',
    code:
      'server/engine.ts case "ai.safety" runs email, card, phone, and banned-word checks with regular expressions per item and returns safe, flags, and redacted fields. shared/catalog.ts defines text and bannedWords.',
    outputs: 'main: each item plus safe, flags, and redacted.',
    tips: ['Use IF with {{ $json.safe }} equals false to send flagged messages to a person.', 'Use {{ $json.redacted }} in a prompt or message to keep private data out of it.', 'Banned words can be single words or short phrases.'],
    keywords: ['moderate', 'moderation', 'pii', 'redact', 'sensitive', 'profanity', 'spam', 'private', 'ai'],
  },

  /* --------------------------------- Logic -------------------------------- */
  'logic.if': {
    group: 'Logic',
    summary: 'Send each item down a true or false path.',
    howItWorks:
      'Checks every item against the condition list. With Match set to AND every condition must pass; with OR one is enough. Matching items go to true and the rest go to false. Left and right values support expressions and operators such as equals, contains, gt, exists, and regex.',
    code:
      'shared/catalog.ts defines combinator and conditions. server/engine.ts case "logic.if" calls evaluateConditions() (which calls evaluateCondition() and looseEquals()) per item and returns { true, false } outputs. The workflow runner only runs nodes connected to a handle that received items.',
    outputs: 'true and false: two lists of items.',
    tips: ['Both branches are optional; connect only the one you need.', 'Use {{ $json.field }} on either side of a condition.'],
    keywords: ['if', 'condition', 'branch', 'true', 'false', 'logic'],
  },
  'logic.filter': {
    group: 'Logic',
    summary: 'Keep only the items that match a condition.',
    howItWorks:
      'Runs the same condition checks as IF on each item. Matching items leave on kept; the others leave on discarded so you can handle or ignore them separately.',
    code:
      'server/engine.ts case "logic.filter" calls evaluateConditions() per item and returns { kept, discarded }. Condition helpers live in the same file (evaluateCondition, looseEquals, isEmptyValue).',
    outputs: 'kept and discarded: two lists of items.',
    tips: ['Connect discarded if you want to log rejected items.', 'Use exists or isNotEmpty to drop blank values.'],
    keywords: ['filter', 'where', 'keep', 'condition', 'logic'],
  },
  'logic.switch': {
    group: 'Logic',
    summary: 'Route items to one of several cases.',
    howItWorks:
      'Compares the Value to compare with each case value using loose equality. The first match wins; items that match no case go to fallback. Each case value is a full expression, so you can write a fixed word or a value from the item.',
    code:
      'server/engine.ts case "logic.switch" loops cases case1..case3 and pushes items to outputs case1, case2, case3, or fallback based on looseEquals().',
    outputs: 'case1, case2, case3, and fallback lists.',
    tips: ['Case values are expressions: use text for constants or {{ $json.x }} for dynamic values.', 'Leave a case blank if you do not need it.'],
    keywords: ['switch', 'case', 'route', 'branch', 'logic'],
  },
  'logic.noop': {
    group: 'Logic',
    summary: 'Let items pass through unchanged.',
    howItWorks:
      'Returns the incoming items exactly as they arrived. Use it as a placeholder on a branch, as a clean end point for a path, or while you plan the next step.',
    code:
      'server/engine.ts case "logic.noop" returns { main: inputItems }. shared/catalog.ts defines the node with one input and one output and no settings.',
    outputs: 'main: the same items, unchanged.',
    extraFields: [{ key: 'none', label: 'No settings needed', description: 'Items pass through unchanged. There is nothing to set.' }],
    tips: ['Use it to mark the end of a branch so the flow is easy to read.', 'Disabled nodes already pass items through, so this is best for an active step.'],
    keywords: ['noop', 'pass', 'nothing', 'continue', 'placeholder', 'end', 'logic'],
  },
  'logic.chance': {
    group: 'Logic',
    summary: 'Send each item to one path by chance.',
    howItWorks:
      'Each item rolls a random number from 0 to 99. It goes to true when the roll is below the chance value and to false otherwise. A value of 0 sends every item to false and 100 sends every item to true. This is useful for A/B tests, samples, or adding a little randomness.',
    code:
      'server/engine.ts case "logic.chance" clamps percent to 0..100 and uses Math.random() per item to fill the true and false outputs.',
    outputs: 'true and false: two lists of items.',
    tips: ['Set 50 for an even split, or 10 to send about one item in ten to the True path.', 'Runs are random, so repeated runs can split items differently.'],
    keywords: ['random', 'chance', 'ab', 'split', 'percent', '50/50', 'test', 'logic'],
  },
  'logic.errorCheck': {
    group: 'Logic',
    summary: 'Send failed items to one path and clean items to another.',
    howItWorks:
      'Checks an error field on each item. Items with an empty or missing value go to ok; items with any other value go to error. When an earlier step fails and its error handling is set to Continue with an error field, it adds an error field to the items it passes on, so this node can separate them. You can also set an earlier step to Send to error output and connect its Error port directly to a handler, without this node.',
    code:
      'server/engine.ts case "logic.errorCheck" reads the error field from item.json, checks it with isEmptyValue(), and returns error and ok outputs.',
    outputs: 'error and ok: two lists of items.',
    tips: ['Connect the Has error output to a Slack message or a cleanup step.', 'Change the error field if an earlier step uses a different field name.', 'To send failures straight to a handler, set the failing step to Send to error output and connect its Error port instead.'],
    keywords: ['error', 'catch', 'failed', 'try', 'ok', 'success', 'logic'],
  },
  'logic.compare': {
    group: 'Logic',
    summary: 'Find what is the same or different between two lists.',
    howItWorks:
      'Reads each list and builds a key for every item with the match fields. Items in Input 1 whose key also appears in Input 2 go to same. Items only in Input 1 go to onlyInFirst, and items only in Input 2 go to onlyInSecond. If both match fields are empty, the whole item JSON is the key. Values are compared as loose text, so the number 7 and the text 7 match.',
    code:
      'server/engine.ts case "logic.compare" uses inputByHandle.input1 and inputByHandle.input2, resolves key1 and key2 per item, builds key sets, and returns onlyInFirst, onlyInSecond, and same outputs.',
    outputs: 'onlyInFirst, onlyInSecond, and same lists.',
    tips: ['Use it to find new records, missing records, or overlaps between two sources.', 'Match on a stable value like an email address or order ID.', 'Connect just the outputs you need; unused outputs are ignored.'],
    keywords: ['compare', 'diff', 'difference', 'match', 'missing', 'duplicate', 'lists', 'logic'],
  },
  'logic.waitUntil': {
    group: 'Logic',
    summary: 'Pause until a date and time, then continue.',
    howItWorks:
      'Reads the Wait until value as a date and time. If the time is in the future, the step sleeps until then and passes the items on. If the time has already passed, it continues at once. Choose a longest wait from 0 to 300 seconds; if the target is later than that, the step stops with a clear error so runs never hang for a long time. Tests can replace the sleep with a fake timer.',
    code:
      'server/engine.ts case "logic.waitUntil" resolves the until value, parses it with Date.parse(), checks the maxSeconds limit, uses state.options.sleep when provided or sleepReal(), and returns inputItems.',
    outputs: 'main: the original input items after the wait.',
    tips: ['Use it with a date field from an earlier step, like {{ $json.sendAt }}.', 'Keep waits short in editor tests. For hours or days, use a schedule trigger instead.'],
    keywords: ['wait', 'until', 'delay', 'schedule', 'time', 'later', 'sleep', 'logic'],
  },
  'logic.lookup': {
    group: 'Logic',
    summary: 'Map a value to another value with a lookup table.',
    howItWorks:
      'For each item it resolves the value expression, looks it up in a JSON object table, and adds the mapped value under outputField. Matched items go to the Matched output. Items with no key go to the No match output unchanged, so you can route or fix them. Matching ignores capital letters by default and trims surrounding spaces. Table values can be any JSON type, including objects and lists. If the table is not valid JSON or is not an object, the step stops with a clear error.',
    code:
      'shared/catalog.ts defines value, table, ignoreCase, and outputField. server/engine.ts case "logic.lookup" parses the table with parseJsonValue(), checks isPlainObject(), builds a Map from Object.entries(), resolves each value with resolveValue() and ctxFor(), and returns { matched, missing }. No network calls are made; both editions share the engine.',
    outputs: 'matched: items with the mapped value in outputField. missing: unmatched items, unchanged.',
    tips: [
      'Use it to rename status codes, country codes, or plan names before sending a message.',
      'Connect the No match output to a Set step to give unknown values a default label.',
      'Keys are matched as text, so numbers like 200 match "200" in the table.',
    ],
    keywords: ['lookup', 'map', 'mapping', 'table', 'dictionary', 'translate', 'rename', 'convert', 'logic'],
  },
  'logic.timeWindow': {
    group: 'Logic',
    summary: 'Route items by the time of day and weekday.',
    howItWorks:
      'Resolves the Time to check value ({{ $now }} by default) for each item and reads its hour, minute, and weekday in the chosen timezone. Items inside the Start time to End time window on a listed day go to Inside window; the rest go to Outside window. The start time is included and the end time is excluded. A start later than the end covers the night and early morning, and equal start and end times stay open all day. Days accept Mon through Sun, numbers 0-6 with 0 as Sunday, weekdays, and weekends. The timezone field uses an IANA name; when blank, the workflow timezone is used, then the device timezone.',
    code:
      'shared/catalog.ts defines time, start, end, weekdays, and timezone. server/engine.ts case "logic.timeWindow" uses parseClockMinutes(), parseWindowDays(), wallClockAt(), and timeWindowZone() with Intl.DateTimeFormat formatToParts(), resolves each item time with resolveText(), and returns { inside, outside }. Invalid times, days, or timezones stop the step with a clear error.',
    outputs: 'inside: items inside the window. outside: items outside the window or on another day.',
    tips: [
      'Leave Time to check as {{ $now }} for business-hours routing, or point it at a date field like {{ $json.createdAt }}.',
      'Set the workflow Timezone in workflow settings and leave the node Timezone blank to reuse it everywhere.',
      'For a night shift, set Start to 22:00 and End to 06:00. The window crosses midnight.',
    ],
    keywords: ['time window', 'business hours', 'office hours', 'working hours', 'weekday', 'hours', 'shift', 'logic'],
  },
  'logic.topPerGroup': {
    group: 'Logic',
    summary: 'Keep the top or bottom items in each group.',
    howItWorks:
      'Groups items by the Group by value (all items share one group when it is blank), ranks each group by the Rank by value, and keeps at most Keep per group items. Numbers compare as numbers and other values compare as text, with ties kept in input order in both directions. Kept items go out in their original input order. Set Keep per group to 1 to get the single best item for each customer, region, or category.',
    code:
      'shared/catalog.ts defines groupBy, sortBy, order, and max. server/engine.ts case "logic.topPerGroup" builds a Map of groups from resolveValue(), sorts each bucket with toFiniteNumber() and localeCompare(), adds the first max indexes per bucket to a Set, and returns main in original input order. A max of 0 or less returns no items.',
    outputs: 'main: at most config.max items per group, in their original input order.',
    tips: [
      'Sort first when you need a different order, or use topPerGroup to pick the items and keep their original order.',
      'Set Rank by to a total, score, or date field. Text and dates sort as text.',
      'Leave Group by blank to get one overall top list, like a leaderboard.',
    ],
    keywords: ['top', 'best', 'rank', 'per group', 'group', 'limit', 'largest', 'highest', 'logic'],
  },
  'logic.firstValue': {
    group: 'Logic',
    summary: 'Use the first value that is not empty.',
    howItWorks:
      'For each item it checks the First, Second, and Third values in order and writes the first one that has data under outputField. Empty text, null, undefined, empty lists, and empty objects count as empty; 0 and false count as real values. When all three are empty, the field becomes null. Every other field on the item is kept. Use it for fallback emails, names, IDs, or default text without a long IF chain.',
    code:
      'shared/catalog.ts defines first, second, third, and outputField. server/engine.ts case "logic.firstValue" resolves each source with resolveValue() and ctxFor(), picks the first value where isEmptyValue() is false, and returns main with outputField set to null when none match. Both editions share the engine and make no network calls.',
    outputs: 'main: each input item with outputField set to the first non-empty value, or null when all are empty.',
    tips: [
      'Use expressions like {{ $json.email }} and {{ $json.contactEmail }} to create a fallback order.',
      'Zero and false are kept as real values; only blank text, null, and empty lists or objects are skipped.',
      'Use First Value before an email or message step so a missing field does not break the message.',
    ],
    keywords: ['first value', 'coalesce', 'fallback', 'default', 'first', 'empty', 'missing', 'pick', 'logic'],
  },
  'logic.pick': {
    group: 'Logic',
    summary: 'Pick random items from the incoming list.',
    howItWorks:
      'Takes the incoming items as candidates and returns a random selection. Each input item is one choice; split a list into items first with Split Out. How many to pick sets the count (1 to 50). With No repeats on, each item appears at most once and asking for more items than the list holds returns the whole list in random order; turn it off to allow repeats. A Repeatable key makes picks repeat for the same list. Leave it blank for true random picks from secure Web Crypto randomness.',
    code:
      'shared/everyday-random.ts pickItems() uses a Fisher-Yates shuffle with crypto.getRandomValues when no seed is set, or a seeded sfc32 generator for a repeatable order. server/engine.ts case "logic.pick" passes inputItems, count, unique, and seed, then returns the picked items unchanged in main. It runs offline in both editions.',
    outputs: 'main: the randomly chosen items, unchanged.',
    tips: [
      'Use it to pick a dinner, assign chores, or draw a giveaway winner from a list of items.',
      'Add a repeatable key like friday-dinner to get the same pick while testing.',
      'Turn off No repeats when the same item may be picked more than once.',
    ],
    keywords: ['random', 'pick', 'choose', 'shuffle', 'raffle', 'winner', 'dinner', 'chore', 'logic'],
  },

  /* --------------------------------- Core --------------------------------- */
  'core.http': {
    group: 'Core',
    summary: 'Call any REST API, with no code.',
    howItWorks:
      'For each item it resolves the URL, query parameters, headers, and body with expressions, then sends the request with a timeout. A saved HTTP headers connection can add auth headers without pasting tokens. JSON responses become fields on the output item with _http.statusCode; other responses are stored in data. Non-2xx responses stop the node with the status and a short body.',
    code:
      'shared/catalog.ts defines method, url, headers, query, bodyType, body, credentialId, timeout. server/engine.ts case "core.http" calls executeHttp(), which merges credential headers from state.options.credentials, builds the URL, encodes JSON or form bodies, uses AbortController for the timeout, and shapes outputs. The browser uses the same engine with bound fetch().',
    outputs: 'main: one item per input item with response fields and _http.statusCode (or { data, _http }).',
    tips: ['Use {{ $json.field }} inside the URL, headers, or body.', 'Pick a saved HTTP headers connection for tokens instead of typing them into the node.'],
    keywords: ['http', 'request', 'rest', 'api', 'fetch', 'webhook', 'curl'],
  },
  'core.webReader': {
    group: 'Core',
    summary: 'Open a web page and get its title, text, and links.',
    howItWorks:
      'Fetches the URL for each item with a 30 second timeout, the outbound guard, and a 2 MB size limit. HTML pages are cleaned into plain text with the title and up to 100 links; JSON, CSV, and plain text are kept as text. The longest text setting caps how much text is returned. Non-2xx responses stop the step with the status. In the browser edition the page must allow cross-origin requests.',
    code:
      'shared/catalog.ts defines url and maxChars. server/engine.ts case "core.webReader" calls fetchOutboundText() from server/outbound.ts and reuses extractHtmlTitle(), htmlToText(), and extractHtmlLinks() from shared/html.ts, then stores url, title, text, links, and statusCode on each item.',
    outputs: 'main: each item plus url, title, text, links, and statusCode.',
    tips: ['Use {{ $json.url }} to read a link from an earlier step.', 'Pass {{ $json.text }} to AI Summarizer or Knowledge Base Answer.', 'Some sites block bots or browser requests; use the server edition for pages that block CORS.'],
    keywords: ['web', 'webpage', 'scrape', 'reader', 'article', 'extract page', 'browse'],
  },
  'core.template': {
    group: 'Core',
    summary: 'Fill a text template with values from each item.',
    howItWorks:
      'For each item it replaces every {{ expression }} in the template with the value from that item and stores the filled text under outputField. Plain words stay as they are. Use it to build prompts, emails, and messages before sending them.',
    code:
      'shared/catalog.ts defines template and outputField. server/engine.ts case "core.template" resolves the template with resolveText() using ctxFor() per item and writes the result to outputField.',
    outputs: 'main: each item plus the filled text in outputField (default "text").',
    tips: ['Use {{ $json.name }} and {{ $json.orderId }} inside a sentence.', 'Pass the filled text to AI Agent or a Send Email step.'],
    keywords: ['prompt', 'compose', 'message', 'text', 'format', 'merge text', 'template'],
  },
  'core.graphql': {
    group: 'Core',
    summary: 'Run a GraphQL query or mutation and keep the data.',
    howItWorks:
      'For each item it resolves the endpoint URL, query, JSON variables, and headers with expressions, then sends a POST request with { query, variables }. A saved HTTP headers connection can add auth headers without pasting tokens. The output item is { data, errors, _http }. GraphQL errors in a 200 response stay in errors and add a log note; non-2xx responses or invalid JSON stop the node with the status and a short message. Requests use the outbound guard, timeout, and response size limit.',
    code:
      'shared/catalog.ts defines url, query, variables, headers, credentialId, timeout. server/engine.ts case "core.graphql" calls executeGraphql(), which merges credential headers, parses the variables object, and sends the request through fetchOutboundText() from server/outbound.ts.',
    outputs: 'main: one item per input item with { data, errors, _http: { statusCode } }.',
    tips: ['Store API tokens in an HTTP headers connection instead of typing them into the node.', 'Use variables instead of pasting values into the query text.', 'GraphQL errors with HTTP 200 stay in errors so the next step can check them.'],
    keywords: ['graphql', 'gql', 'api', 'query', 'mutation', 'http'],
  },
  'core.set': {
    group: 'Core',
    summary: 'Add or overwrite values on each item.',
    howItWorks:
      'For every item it resolves each field value with expressions and writes it to the item. Keep incoming fields controls whether the old fields stay. Values can be text, numbers, booleans, JSON, or expressions.',
    code:
      'server/engine.ts case "core.set" normalizes the fields array from configValue("fields") with normalizeKv(), resolves each value with resolveValue(), and returns new items. Undefined results become null.',
    outputs: 'main: each item with the configured fields set.',
    tips: ['Turn off Keep incoming fields to send only the new shape.', 'Use it to rename or tidy data before a database or API step.'],
    keywords: ['set', 'edit', 'fields', 'map', 'transform', 'assign'],
  },
  'core.code': {
    group: 'Core',
    summary: 'Shape data with JavaScript for full control.',
    howItWorks:
      'Your code runs in an async function with $input ($input.all(), $input.first(), $input.last(), $input.item), $json, $itemIndex, $now, input, console, and fetch. Return an array of objects, a single object, or { json: {...} } items. In each mode it runs once per item; in all mode it runs once with every item. Console lines appear in the step logs.',
    code:
      'shared/catalog.ts defines mode and code. server/engine.ts compileCode() builds an AsyncFunction with the allowed arguments and executeCode() calls it, converts results with entriesToItems(), and makes console logs through makeLogConsole(). In each mode a null result drops the item and undefined keeps the original item.',
    outputs: 'main: items built from the code return value.',
    tips: ['Code is trusted JavaScript; only run workflows you wrote or reviewed.', 'Use all mode for sorting or grouping across every item.'],
    keywords: ['code', 'javascript', 'function', 'custom', 'script', 'js'],
  },
  'core.markdown': {
    group: 'Core',
    summary: 'Convert Markdown to safe HTML or HTML back to Markdown.',
    howItWorks:
      'Markdown to HTML escapes all raw HTML first, then turns headings, paragraphs, emphasis, inline and fenced code, lists, blockquotes, horizontal rules, and links into HTML. Links allow only http, https, mailto, and relative targets, so javascript, data, and vbscript links are dropped. HTML to Markdown removes script, style, and similar blocks, keeps safe links, drops unsafe link targets to plain text, and strips all remaining tags. Each output item keeps the input fields plus the converted text in outputField and a format value of html or markdown.',
    code:
      'shared/catalog.ts defines mode, text, outputField. shared/markdown.ts exports markdownToHtml(), htmlToMarkdown(), escapeHtml(), decodeHtmlEntities(), and sanitizeLinkUrl(). server/engine.ts case "core.markdown" resolves expressions with resolveText() and converts each item.',
    outputs: 'main: each input item plus outputField (default "output") and format (html or markdown).',
    tips: ['Markdown to HTML escapes raw HTML so pasted text cannot inject tags.', 'Unsafe links such as javascript: are dropped; the link text stays.', 'Use HTML to Markdown to clean rich text before sending it to a text-only field.'],
    keywords: ['markdown', 'md', 'html', 'convert', 'format', 'text'],
  },
  'core.xml': {
    group: 'Core',
    summary: 'Parse XML text into JSON or build XML text from JSON.',
    howItWorks:
      'Parse reads XML text and returns JSON. The root element content is returned directly without a wrapper key. An element with only text becomes a trimmed string; attributes become keys prefixed with @; repeated sibling elements become arrays; text on an element with attributes or children becomes #text. Build takes a JSON value (a JSON string is parsed first) and wraps it in rootName: object keys become child elements, arrays repeat the element, @ keys become attributes, and #text adds text content. DOCTYPE and ENTITY declarations are rejected, entities are limited to the predefined five and numeric references, and input and output are capped at 1 MB, 64 levels, 50,000 elements, and 100 attributes per element. Bad XML or JSON stops the node with a clear message.',
    code:
      'shared/catalog.ts defines operation, value, rootName, outputField. shared/xml.ts exports parseXml() and buildXml() with secure limits. server/engine.ts case "core.xml" resolves expressions per item, calls parseXml() or buildXml(), and writes the result under outputField (default "data").',
    outputs: 'main: each input item keeps its fields plus outputField with parsed JSON or built XML text.',
    tips: ['DOCTYPE and ENTITY declarations are rejected to block external-entity attacks.', 'Use @id in build JSON to add an id attribute to the parent element.', 'Parse returns the root element content directly; add your own wrapper field if you need the root tag name.'],
    keywords: ['xml', 'soap', 'sitemap', 'rss', 'feed', 'parse', 'build', 'markup'],
  },
  'core.html': {
    group: 'Core',
    summary: 'Extract text, title, or links from HTML without running scripts.',
    howItWorks:
      'For each item the node resolves the HTML text and applies the chosen operation. Extract text removes the head element, comments, declarations, scripts, styles, templates, and tags, turns block tags into line breaks, decodes common entities, and collapses extra whitespace. Extract title returns the first title element text. Extract links returns an array of { text, href } pairs, decodes entities in attributes, ignores anchors without href, and skips javascript, vbscript, and data targets. Nothing is fetched or executed. Input is capped at 1 MB, link results at 500 links, and text at 200,000 characters.',
    code:
      'shared/catalog.ts defines operation, value, outputField. shared/html.ts exports htmlToText(), extractHtmlTitle(), and extractHtmlLinks() using a linear scanner with quote-aware tag skipping. server/engine.ts case "core.html" resolves expressions with resolveValue(), runs the chosen helper per item, and stores the result under outputField (default "data").',
    outputs: 'main: each input item keeps its fields plus outputField with a text string, title string, or links array.',
    tips: ['Use Extract title after HTTP Request to label pages or feeds.', 'Extract links skips unsafe javascript: and data: targets.', 'Pair with Markdown when you need to turn HTML into Markdown instead.'],
    keywords: ['html', 'scrape', 'links', 'title', 'text', 'parse', 'markup'],
  },
  'core.base64': {
    group: 'Core',
    summary: 'Encode or decode text or JSON as Base64.',
    howItWorks:
      'Encode turns the resolved text, or a JSON value when Format is JSON, into UTF-8 Base64. URL-safe mode uses - and _ and drops padding. Decode accepts standard or URL-safe Base64, ignores whitespace, and returns text or parsed JSON. Bad characters or an invalid length stop the node with a clear message.',
    code:
      'shared/encoding.ts exports encodeBase64(), decodeBase64(), encodeBase64Json(), and decodeBase64Json(). server/engine.ts case "core.base64" resolves the value per item with resolveValue() and resolveText(), then writes the result under outputField (default "data").',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['Use JSON format for API payloads that need Base64, such as Basic auth user:pass strings.', 'URL-safe Base64 is for query parameters and file names.'],
    keywords: ['base64', 'encode', 'decode', 'btoa', 'atob'],
  },
  'core.jwt': {
    group: 'Core',
    summary: 'Sign or verify an HS256 JSON Web Token.',
    howItWorks:
      'Sign reads the payload JSON, adds iat and an exp when Expires in is greater than zero, then signs header and payload with HMAC-SHA256 from the Web Crypto API. Verify splits the token, decodes the header and payload, checks the signature with a constant-time compare, and checks exp and nbf against the run time. Verify returns an object with valid, reason, header, payload, and expired instead of stopping, so an IF step can branch on the result.',
    code:
      'shared/jwt.ts exports signJwt(), verifyJwt(), and parseJwtJson() using globalThis.crypto.subtle. server/engine.ts case "core.jwt" calls the helper per item with the run time and stores the token or result object in outputField.',
    outputs: 'main: Sign stores the token text in outputField. Verify stores an object with valid, reason, header, payload, and expired.',
    tips: ['Only HS256 is supported. Other algorithms return valid: false.', 'The secret field is masked in the Inspector. Exports strip the secret and token fields, scrub secret-named keys in the payload JSON, and redact JWT-shaped tokens in pinned data and free text.'],
    keywords: ['jwt', 'token', 'hs256', 'sign', 'verify'],
  },
  'core.url': {
    group: 'Core',
    summary: 'Parse a URL or build a URL with query parameters.',
    howItWorks:
      'Parse returns an object with href, protocol, host, hostname, port, pathname, search, hash, origin, and a query object. Repeated query names join with a comma. Build starts from the base URL and adds each query entry from an object or a list of name/value rows (name or key), skipping empty values and appending list values as repeated names. Query input that is not an object or a list stops the node with a clear message. Relative URLs are resolved against http://localhost.',
    code:
      'shared/url-tools.ts exports parseUrlParts(), buildUrl(), parseQueryString(), and buildQueryString() using the standard URL and URLSearchParams classes. server/engine.ts case "core.url" stores the object or the URL text under outputField.',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['The node only parses or builds URLs. It never fetches them.', 'Use HTTP Request to call a URL you built.'],
    keywords: ['url', 'uri', 'query', 'link', 'parse', 'build'],
  },
  'core.text': {
    group: 'Core',
    summary: 'Change case, trim, replace, split, join, and search text.',
    howItWorks:
      'The node resolves the text and applies the chosen operation. Replace works with or without case sensitivity. Split turns a text into trimmed lines and Join turns lines into one line with the chosen separator. Find returns the zero-based position or -1. Count returns the number of non-overlapping matches. Length returns the character count. Wrap adds a prefix and suffix. Input is capped at 1 MB.',
    code:
      'shared/text-tools.ts exports transformText() and findTextIndex(). server/engine.ts case "core.text" resolves every field per item and stores the result under outputField.',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['Use Split then List or Delimited Text when you need one item per line.', 'Case-insensitive replace uses a literal search, not a regular expression.'],
    keywords: ['text', 'string', 'replace', 'split', 'join', 'trim', 'case'],
  },
  'core.regex': {
    group: 'Core',
    summary: 'Test, match, extract, or replace text with a regular expression.',
    howItWorks:
      'The node builds a JavaScript RegExp from the pattern and flags. Patterns are limited to 500 characters and input to 1 MB. Test returns true or false. Match returns the first match or an empty string. Extract returns all matches. Groups returns a list of group lists. Replace returns the text with matches replaced. Unknown patterns stop the node with the message from the regex engine.',
    code:
      'shared/regex-tools.ts exports regexTest(), regexMatch(), regexExtractAll(), and regexReplace(). server/engine.ts case "core.regex" handles the groups operation and stores the result under outputField.',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['Write the pattern without slashes, for example \\d+ or [a-z]+@[a-z]+.', 'Use flags g, i, m, s, u, or y. Other letters are dropped.'],
    keywords: ['regex', 'regexp', 'match', 'pattern', 'replace'],
  },
  'core.number': {
    group: 'Core',
    summary: 'Sum, average, min, max, round, or format numbers.',
    howItWorks:
      'The node reads one number, a JSON list, or numbers on separate lines or commas. Sum, average, min, max, and count work on the whole list. Abs, ceil, floor, round, and format work on one number. Round and format use the Decimals field. Empty or non-numeric input stops the node with a clear message.',
    code:
      'shared/number-tools.ts exports computeNumbers(), numbersFrom(), and formatNumber(). server/engine.ts case "core.number" resolves the value per item and stores the result under outputField.',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['Use Format with 2 decimals for money totals.', 'The result of Sum stays a number. Convert it to text with Text or Format if needed.'],
    keywords: ['number', 'math', 'sum', 'average', 'round', 'format'],
  },
  'core.list': {
    group: 'Core',
    summary: 'Pick, slice, chunk, reverse, flatten, dedupe, sort, or join a list.',
    howItWorks:
      'The node reads a JSON list or one item per line. First, Last, Pick, and Slice select entries by index. Chunk splits a list into groups of the chosen size. Reverse, Flatten, Unique, and Sort return a new list. Unique compares objects by their JSON text. Join turns entries into one text line. Length returns the count. Chunk size is limited to 1000 and lists to 100,000 entries.',
    code:
      'shared/list-tools.ts exports applyListOperation(). server/engine.ts case "core.list" resolves the list and options per item and stores the result under outputField.',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['Chunk then Split Out is a common way to work in batches.', 'An End value of 0 means the end of the list.'],
    keywords: ['list', 'array', 'chunk', 'flatten', 'unique', 'sort'],
  },
  'core.htmlTable': {
    group: 'Core',
    summary: 'Extract rows from an HTML table into items.',
    howItWorks:
      'The node finds table elements, reads rows and cells, and uses the first header row as column names. Without header cells, columns are named Column 1, Column 2, and so on. Cell text is decoded and tags are removed. colSpan adds empty cells. Up to 20 tables and 1,000 rows per table are read. Table number picks which table to use.',
    code:
      'shared/html-table.ts exports extractHtmlTables() and htmlTableToItems(). server/engine.ts case "core.htmlTable" resolves the HTML and outputs one item per row.',
    outputs: 'main: one item per table row with columns named from the header row.',
    tips: ['Use HTML first if the table is inside a script or has broken tags.', 'Read Table number 1 for the second table on a page.'],
    keywords: ['html', 'table', 'scrape', 'rows', 'extract'],
  },
  'core.textTable': {
    group: 'Core',
    summary: 'Convert CSV-like text to items or items to delimited text.',
    howItWorks:
      'Text to items reads lines, splits each line on the delimiter, and uses the first row as headers when enabled. Quoted cells support doubled quotes. Items to text writes the selected columns as a header row and quoted cells. The delimiter can be up to 4 characters, such as a comma, tab, semicolon, or pipe. Input is capped at 1 MB and 5,000 rows.',
    code:
      'shared/text-table.ts exports textToItems() and itemsToText(). server/engine.ts case "core.textTable" parses input items or stores one text value under outputField.',
    outputs: 'main: Text to items outputs one item per row. Items to text stores the text in the first item under outputField.',
    tips: ['Use the CSV node for more CSV features, and this node for quick delimited text.', 'Set Columns to choose the column order for Items to text.'],
    keywords: ['csv', 'tsv', 'delimited', 'table', 'parse', 'stringify'],
  },
  'core.file': {
    group: 'Core',
    summary: 'Read, write, or list files inside the server data folder.',
    howItWorks:
      'The node works only in the server edition. Paths must be relative to the files folder inside the server data folder. Leading slashes, Windows drive letters, and path segments with . or .. are rejected. Read returns UTF-8 text up to 1 MB. Write saves text atomically with mode 600 and returns the path and byte count. List returns files with their path and size. In the browser edition the node stops with a clear message that file access needs the server edition.',
    code:
      'shared/file-tools.ts exports normalizeFilePath() and checkFileContent(). server/file-node.ts has the Node fs implementation used by server/runner.ts and server/engine.ts. The web build swaps it for src/lib/browser/file-node.ts, which returns the server-edition error. server/engine.ts case "core.file" calls readDataFile(), writeDataFile(), or listDataFiles().',
    outputs: 'main: Read stores text in outputField. Write stores { path, bytes }. List stores an array of { path, size }.',
    tips: ['Run the server edition to use this node. The browser edition cannot access the file system.', 'Files are kept under the files folder in the server data folder.'],
    keywords: ['file', 'fs', 'read', 'write', 'folder', 'server'],
  },
  'core.gzip': {
    group: 'Core',
    summary: 'Compress text to gzip Base64 or decompress gzip Base64 to text.',
    howItWorks:
      'Compress turns UTF-8 text into gzip bytes with CompressionStream and returns Base64. Decompress reads Base64 gzip data, inflates it with DecompressionStream, and returns text. Input and output are capped at 1 MB. If the runtime lacks Compression Streams, the node stops with a clear message.',
    code:
      'shared/compress.ts exports gzipText(), gunzipText(), and supportsGzip(). server/engine.ts case "core.gzip" calls the helper per item and stores the result under outputField.',
    outputs: 'main: each input item keeps its fields plus outputField.',
    tips: ['Use Compress before storing large text in a file, then Decompress when you read it back.', 'The output is Base64 text, not a binary file.'],
    keywords: ['gzip', 'zip', 'compress', 'decompress'],
  },
  'core.rss': {
    group: 'Core',
    summary: 'Parse RSS 2.0 or Atom feed text into items.',
    howItWorks:
      'The node reads feed XML from the Feed XML field, for example the body of an HTTP Request step. It detects RSS 2.0 and Atom, returns one item per entry with title, link, summary, published, updated, author, id, and categories, and adds feedTitle, feedLink, and feedFormat. Feeds with DOCTYPE or ENTITY are rejected. Max items is limited to 200 and input to 1 MB. The node does not fetch URLs.',
    code:
      'shared/feed.ts exports parseFeed() with a dependency-free scanner. server/engine.ts case "core.rss" resolves the feed text per item, parses it, and outputs one item per entry.',
    outputs: 'main: one item per feed entry with the entry fields and feed fields.',
    tips: ['Fetch the feed with HTTP Request first, then pass the response body to RSS Feed.', 'Use IF to keep only entries that match a keyword.'],
    keywords: ['rss', 'atom', 'feed', 'news', 'parse'],
  },
  'core.mask': {
    group: 'Data',
    summary: 'Hide emails, phone numbers, card numbers, or field values.',
    howItWorks:
      'Mask patterns in text replaces matching card numbers with [card], emails with [email], and phone numbers with [phone], in that order, and saves the masked text under the output field while keeping the original fields. Choose all, emails, phones, or cards. Mask item fields finds comma- or newline-separated field names (dot paths walk nested objects), keeps the last N characters (0 to 64, default 4), and replaces earlier characters with *. Missing fields, null values, objects, and lists are left alone. Input objects are never changed; a new item is returned. Text is capped at 1 MB. The node runs fully offline in both editions and makes no network calls.',
    code:
      'shared/mask-data.ts exports maskText() and maskItemFields() using local regular expressions and cloned objects. server/engine.ts case "core.mask" resolves the text or field list per item and writes the masked text to outputField or returns the masked item.',
    outputs: 'main: Mask patterns in text stores the result in outputField (default masked). Mask item fields updates the chosen fields on each item.',
    tips: ['Use Mask patterns in text before sending free text to an AI step or another service.', 'Mask item fields keeps the last 4 characters by default so a support agent can still match a value.', 'The original input item is not modified; the output is a new item with masked values.'],
    keywords: ['mask', 'redact', 'hide', 'privacy', 'pii', 'anonymize', 'local'],
  },
  'core.jsonSchema': {
    group: 'Data',
    summary: 'Validate a value against a JSON Schema before the next step.',
    howItWorks:
      'The node resolves the value (default the whole item) and the schema, then checks them locally. Supported keywords are type (single or a list), enum, const, properties, required, additionalProperties (true, false, or a schema), items, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength, maxLength, pattern, minItems, maxItems, uniqueItems, allOf, anyOf, and oneOf. Other keywords such as $ref, format, and patternProperties are ignored and never fetched. Each item gains { valid, errors } under the output field, where every error has a JSON Pointer path (empty for the whole value) and a message; up to 100 errors are listed. JSON text that starts with { or [ is parsed before checking. With Stop on invalid value on, the run stops with a clear error listing the first problems. Bad schemas, unknown types, invalid patterns, and oversized values stop the node with a clear message. Runs fully offline with no network calls.',
    code:
      'shared/json-schema-check.ts exports parseJsonSchema(), prepareJsonSchemaValue(), validateJsonSchema(), JSON_SCHEMA_LIMITS, and JSON_SCHEMA_SUPPORTED_KEYWORDS with a dependency-free recursive checker. server/engine.ts case "core.jsonSchema" resolves fields per item, stores the result under outputField (default validation), and optionally throws when invalid.',
    outputs: 'main: each item keeps its fields plus outputField { valid, errors: [{ path, message }] }. With Stop on invalid value, an invalid item stops the run instead.',
    tips: ['Use the result in an IF step: {{ $json.validation.valid }} equals true.', 'Turn on Stop on invalid value when bad data should fail the run instead of continuing.', 'Only the documented keywords are checked; $ref and format are ignored, so do not rely on them.'],
    keywords: ['schema', 'validate', 'json schema', 'check', 'contract', 'local'],
  },
  'core.diff': {
    group: 'Data',
    summary: 'Compare two texts line by line and show what changed.',
    howItWorks:
      'The node resolves the left (old) and right (new) values per item. Objects and lists are pretty-printed as JSON. Non-strings are turned into text, line endings are normalized, and a line-based longest common subsequence diff produces changed, added, removed, summary, and diff. Lines that stay the same start with a space, removed lines start with -, and added lines start with +. The whole result is stored under the output field. Each side is capped at 1 MB and 2,000 lines, with a clear error when a cap is exceeded. Runs offline with no network calls.',
    code:
      'shared/text-diff.ts exports diffText() and DIFF_LIMITS using an Int32Array LCS table. server/engine.ts case "core.diff" resolves both values per item and stores the result under outputField (default diff).',
    outputs: 'main: each item keeps its fields plus outputField { changed, added, removed, summary, diff }.',
    tips: ['Use it to compare an old and new contract or config passed in from earlier steps.', 'Branch on {{ $json.diff.changed }} with an IF step to send only changed records onward.', 'For two objects, pass {{ $json }} or nested fields; they are pretty-printed before comparing.'],
    keywords: ['diff', 'compare', 'changes', 'delta', 'text', 'local'],
  },
  'core.yaml': {
    group: 'Data',
    summary: 'Convert YAML text to JSON or JSON to YAML text.',
    howItWorks:
      'YAML to JSON parses block mappings and sequences, comments, single- and double-quoted strings, plain scalars (null, true/false, decimal numbers, strings), JSON-style and simple flow [] and {} values, and literal | or folded > block scalars with optional + or - chomping. Anchors, aliases, tags, directives, document markers (--- or ...), tabs for indentation, duplicate keys, and multi-line plain values are rejected with a line number. JSON to YAML writes readable YAML and quotes keys or strings when needed so the text parses back to the same value. Input is capped at 1 MB and 20,000 lines, nesting at 64 levels, and output at 1 MB. Runs fully offline with no dependencies and no network calls.',
    code:
      'shared/yaml.ts exports parseYaml(), buildYaml(), and YAML_LIMITS with a line-aware parser and serializer. server/engine.ts case "core.yaml" resolves the value per item and stores parsed JSON or YAML text under outputField (default data).',
    outputs: 'main: YAML to JSON stores the parsed value in outputField. JSON to YAML stores YAML text in outputField.',
    tips: ['Quote strings that contain ": " or start with special characters like #, -, or *.', 'The YAML subset is intentionally small and safe: anchors, aliases, tags, and multiple documents are rejected.', 'Use JSON to YAML after Edit Fields to make readable configuration files.'],
    keywords: ['yaml', 'yml', 'config', 'convert', 'local'],
  },
  'core.jsonl': {
    group: 'Data',
    summary: 'Parse newline-delimited JSON into items or build JSON Lines text.',
    howItWorks:
      'JSON Lines to items reads text from each input item, skips blank lines, parses one JSON value per line with JSON.parse, and outputs one item per line. Values that are plain objects become the item directly; lists and simple values become { value }. Invalid lines stop the node with the line number and parser message. Items to JSON Lines writes every input item as one compact JSON line and stores the joined text under the output field on a single item. Input is capped at 1 MB and 10,000 lines, output at 1 MB, with clear errors for empty or non-JSON values. Runs offline with no network calls.',
    code:
      'shared/jsonl.ts exports parseJsonLines(), stringifyJsonLines(), and JSONL_LIMITS. server/engine.ts case "core.jsonl" parses resolved text into items or joins input items into one text value under outputField (default data).',
    outputs: 'main: Parse outputs one item per line (non-object values become { value }). Stringify stores one text value in outputField.',
    tips: ['JSON Lines is handy for logs, exports, and bulk API payloads.', 'Use Edit Fields before Items to JSON Lines to choose which fields each line keeps.', 'Blank lines are skipped when parsing; line numbers in errors match the input text.'],
    keywords: ['jsonl', 'ndjson', 'json lines', 'newline json', 'local'],
  },
  'core.merge': {
    group: 'Core',
    summary: 'Join two branches back together.',
    howItWorks:
      'Append mode joins input1 items then input2 items. Combine by position mode pairs items by index and merges their fields, with input2 winning on key clashes, until the longer input runs out. Combine by matching field mode reads a key from each item, for example an ID or email, and joins only items with the same key; unmatched items from Input 1 stay as they are and unmatched items from Input 2 are added at the end.',
    code:
      'shared/catalog.ts defines inputs input1 and input2 plus mode, key1, and key2. server/engine.ts case "core.merge" reads inputByHandle and returns appended, index-combined, or key-matched items.',
    outputs: 'main: merged items.',
    tips: ['Use Append after two parallel branches.', 'Combine by position needs both branches to produce items in the same order.', 'Use Combine by matching field to join contacts or orders on an email or ID.'],
    keywords: ['merge', 'join', 'combine', 'append', 'union', 'match', 'key'],
  },
  'core.wait': {
    group: 'Core',
    summary: 'Pause the workflow for a short time.',
    howItWorks:
      'Sleeps between 0 and 60 seconds, then passes the input items through unchanged. Tests replace the sleep with a fake timer so they stay fast.',
    code:
      'server/engine.ts case "core.wait" clamps the seconds value, uses state.options.sleep when provided, otherwise sleepReal(), then returns inputItems.',
    outputs: 'main: the original input items.',
    tips: ['Short waits help with rate limits between API calls.', 'For long waits, use a schedule trigger instead.'],
    keywords: ['wait', 'delay', 'sleep', 'pause'],
  },
  'core.splitOut': {
    group: 'Data',
    summary: 'Turn a list inside one item into separate items.',
    howItWorks:
      'Resolves the array field and creates one output item per entry. Objects keep their fields; simple values become { value }. If the field is not an array, the node stops with a clear error.',
    code:
      'server/engine.ts case "core.splitOut" resolves the field expression with resolveValue() and loops entries into items.',
    outputs: 'main: one item per array entry.',
    tips: ['Use it after an API list or an Aggregate collect step.', 'The field must be an array, not a JSON string; parse JSON first if needed.'],
    keywords: ['split', 'array', 'list', 'explode', 'items'],
  },
  'core.aggregate': {
    group: 'Data',
    summary: 'Collect many items into one result.',
    howItWorks:
      'Collect puts every item JSON into one array field. Count returns the number of items. Sum adds a numeric expression. Join builds text from an expression with a separator. First returns the first item. The output field name sets where the result is saved.',
    code:
      'server/engine.ts case "core.aggregate" handles modes collect, count, sum, join, and first; sum uses toFiniteNumber() and rounds to 10 decimals; join uses stringifyValue().',
    outputs: 'main: one item with the result in outputField.',
    tips: ['Great before sending a digest email or a chat summary.', 'Use Join with {{ $json.title }} to build a bullet list.'],
    keywords: ['aggregate', 'collect', 'sum', 'count', 'join', 'combine'],
  },

  'core.limit': {
    group: 'Data',
    summary: 'Keep only the first or last items.',
    howItWorks:
      'Takes at most Max items from the start or the end of the list. A Max of zero or less returns an empty list.',
    code:
      'server/engine.ts case "core.limit" slices inputItems with Array.slice() after clamping max and checking the from setting.',
    outputs: 'main: up to Max items.',
    tips: ['Use it to cap API results or top-N lists.', 'Choose Last items to grab the newest entries.'],
    keywords: ['limit', 'first', 'last', 'top', 'slice', 'take'],
  },
  'core.sort': {
    group: 'Data',
    summary: 'Order items by any value.',
    howItWorks:
      'Resolves the sort expression on each item. Numbers sort numerically and text sorts naturally, ignoring case. Equal values keep their original order. Order controls ascending or descending.',
    code:
      'server/engine.ts case "core.sort" maps items to { item, index, key } using resolveValue(), compares with toFiniteNumber() or localeCompare(), and returns items in sorted order.',
    outputs: 'main: sorted items.',
    tips: ['Sort by score with descending order for leaderboards.', 'Sort before Limit to get the top items.'],
    keywords: ['sort', 'order', 'ascending', 'descending', 'rank'],
  },
  'core.dedupe': {
    group: 'Data',
    summary: 'Drop repeated items based on a value.',
    howItWorks:
      'Resolves the compare expression for each item and keeps the first item for each unique value. Objects and arrays are compared by their JSON text; text, numbers, and booleans are compared by type and value.',
    code:
      'server/engine.ts case "core.dedupe" builds a Set of keys from resolveValue() results with safeJson() for objects and returns the first item for each key.',
    outputs: 'main: unique items in their original order.',
    tips: ['Compare by email or id to remove duplicate leads.', 'Try {{ $json.email }} or {{ $json.id }}.'],
    keywords: ['dedupe', 'unique', 'duplicates', 'distinct'],
  },
  'core.json': {
    group: 'Data',
    summary: 'Parse a JSON string or turn a value into JSON text.',
    howItWorks:
      'Parse reads a JSON string into a value and saves it in the output field; a non-string value passes through. Stringify converts any value into compact JSON text. The other item fields stay.',
    code:
      'server/engine.ts case "core.json" resolves the value with resolveValue(), calls JSON.parse() or JSON.stringify(), and saves the result under outField().',
    outputs: 'main: each item plus the result in outputField (default "data").',
    tips: ['Use Parse after a Code or HTTP step that returns a JSON string.', 'Use Stringify before sending an object in a text field.'],
    keywords: ['json', 'parse', 'stringify', 'encode', 'decode'],
  },
  'core.dateTime': {
    group: 'Core',
    summary: 'Format, shift, or read the current date and time.',
    howItWorks:
      'Format turns a date into text with tokens YYYY, MM, MMMM, MMM, DD, dddd, ddd, HH, mm, and ss. It uses the workflow timezone when set (UTC otherwise); month and weekday names use the workflow locale when set. Add shifts a date by minutes, hours, days, or weeks and returns an ISO time. Now returns the run start time as ISO. A missing or invalid date stops the node.',
    code:
      'server/engine.ts case "core.dateTime" parses the value with new Date(), uses state.runDate for now, formats with token replacement in UTC, and adds unitMs offsets.',
    outputs: 'main: each item plus the result in outputField (default "date").',
    tips: ['Set a workflow timezone and locale to localize month and weekday names.', 'Add days then Format to build due dates.'],
    keywords: ['date', 'time', 'format', 'now', 'add', 'timestamp'],
  },
  'core.units': {
    group: 'Core',
    summary: 'Convert common units for cooking, travel, and home.',
    howItWorks:
      'Reads the value as a number (currency symbols and commas are fine), converts it with the chosen preset, and rounds to the Decimal places setting (0 to 6, default 2). The converted number goes into outputField, and the target unit name is saved in unit. Presets cover temperature, length, weight, volume, and cooking measures such as cups, tablespoons, and teaspoons. Unknown presets or non-numeric values stop the step with a clear error.',
    code:
      'shared/everyday-units.ts convertUnit() holds the 20 fixed conversion rates and rounding. server/engine.ts case "core.units" resolves value per item, calls convertUnit(), and writes result and unit. No network calls are made; both editions share the engine.',
    outputs: 'main: each item plus the converted number in outputField (default "result") and the target unit in unit.',
    tips: [
      'Use it to turn oven temperatures between °F and °C or change a recipe from cups to milliliters.',
      'Set Decimal places to 0 for whole numbers or 3 for more precision.',
      'Use Recipe Scaler when you need to change serving sizes and keep readable fractions.',
    ],
    keywords: ['convert', 'units', 'temperature', 'fahrenheit', 'celsius', 'cups', 'ml', 'km', 'miles', 'pounds', 'kg', 'ounces', 'grams', 'liters', 'gallons', 'measurement'],
  },
  'core.dateDiff': {
    group: 'Core',
    summary: 'Count days and weekdays between two dates.',
    howItWorks:
      'Reads the Start date and End date as dates or date-time values and compares their calendar dates in the chosen timezone (the node timezone, then the workflow timezone, then UTC), so daylight saving changes do not add or remove days. The result object has days (signed), businessDays (Monday to Friday only, with the same sign), and a friendly label such as "in 18 days", "today", or "3 days ago". Invalid dates, invalid timezones, and spans over 1,000 years stop the step.',
    code:
      'shared/everyday-dates.ts dateDifference() converts both instants to calendar day numbers with Intl.DateTimeFormat parts and counts weekdays from day numbers. server/engine.ts case "core.dateDiff" resolves from and to per item and saves the result in outputField. It runs offline in both editions.',
    outputs: 'main: each item plus { days, businessDays, label } in outputField (default "difference").',
    tips: [
      'Use it for due dates, return windows, birthdays, or how many days since an invoice arrived.',
      'Set the Start date to {{ $now }} and the End date to a deadline field for a countdown.',
      'Use businessDays to skip weekends; public holidays are not included.',
    ],
    keywords: ['days', 'countdown', 'date difference', 'days until', 'age', 'deadline', 'business days', 'weekdays', 'due date'],
  },
  'core.timeZone': {
    group: 'Core',
    summary: 'Show a date and time in another time zone.',
    howItWorks:
      'Reads the date and time and shows the same moment in the To time zone. Text without an offset, like 2027-03-10 15:00, is read as wall-clock time in the From time zone; text with Z or an offset, Date objects, and timestamps are used as exact moments. Daylight saving changes are handled with Intl time zone data. The Format setting supports YYYY, MM, DD, HH, mm, and ss tokens. Blank or invalid time zone names stop the step.',
    code:
      'shared/everyday-dates.ts convertTimeZone() resolves wall-clock times in the source zone with two Intl.DateTimeFormat offset passes, then formats the target zone parts. server/engine.ts case "core.timeZone" resolves value, zones, and format per item and saves the text in outputField. It runs offline in both editions.',
    outputs: 'main: each item plus the converted date and time text in outputField (default "localTime").',
    tips: [
      'Use it to plan a family call or meeting across countries.',
      'Type the time exactly as the other person would, and set From time zone to their zone.',
      'Use UTC as the source zone when the input ends in Z.',
    ],
    keywords: ['timezone', 'time zone', 'convert time', 'utc', 'gmt', 'local time', 'meeting', 'travel', 'clock'],
  },
  'core.extractInfo': {
    group: 'Core',
    summary: 'Pull emails, phone numbers, links, amounts, or dates from text.',
    howItWorks:
      'Searches the text with fixed, safe patterns for the chosen kind of detail. Emails, phone numbers, web links, money amounts, and common date formats such as 2027-01-31 or 3/14/2027 are supported. Matches keep their order, duplicates are removed, and each result is trimmed and capped. The node returns at most 50 matches in outputField, or an empty list when nothing matches. Text over 1 MB or an unknown kind stops the step with a clear error.',
    code:
      'shared/everyday-text.ts extractDetails() runs bounded regular expressions for each kind and dedupes matches. server/engine.ts case "core.extractInfo" resolves text with resolveValue() per item, calls extractDetails(), and writes the list to outputField. It runs offline in both editions.',
    outputs: 'main: each item plus a list of unique matches (up to 50) in outputField (default "found"), or an empty list when nothing matches.',
    tips: [
      'Use it on a pasted message or web page text to get just the email addresses or links.',
      'Chain Find Details with Send Email or HTTP Request to use the first match.',
      'Check phone and date matches before using them in important steps; formats vary by country.',
    ],
    keywords: ['extract', 'find', 'email', 'phone', 'link', 'url', 'amount', 'price', 'date', 'details', 'parse text', 'regex'],
  },
  'core.priceCalc': {
    group: 'Core',
    summary: 'Apply discount, tax, and tip, then split a bill.',
    howItWorks:
      'Reads the Amount (numbers with currency symbols or commas are fine), applies the Discount % first, then calculates Tax % and Tip % on the discounted amount. Every money value is rounded to cents at each step. Total is the discounted amount plus tax and tip, and perPerson divides Total by Split between, rounded to cents. Percentages must be 0 to 100 and people must be a whole number from 1 to 10,000; other values stop the step.',
    code:
      'shared/everyday-money.ts computePrice() parses amounts and percentages, rounds to cents with a round2() helper, and returns the breakdown. server/engine.ts case "core.priceCalc" resolves amount per item, reads the percent and people fields, and stores the result in outputField. It runs offline in both editions.',
    outputs: 'main: each item plus { amount, discount, tax, tip, total, perPerson, people } in outputField (default "price").',
    tips: [
      'Use it for restaurant bills, shared rent, or sale prices with tax.',
      'Set Split between to the number of people sharing the bill.',
      'Set Discount %, Tax %, or Tip % to 0 to skip that part.',
    ],
    keywords: ['tip', 'bill', 'split', 'discount', 'tax', 'total', 'price', 'receipt', 'restaurant', 'cost', 'money', 'budget'],
  },
  'core.recipeScale': {
    group: 'Core',
    summary: 'Scale ingredient amounts to a new serving count.',
    howItWorks:
      'Multiplies the number at the start of each ingredient line by New servings divided by Current servings. Whole numbers, decimals, simple fractions, mixed numbers like 1 1/2, and unicode fractions like ½ are understood. The rest of each line stays the same, so units and notes are kept. Results are formatted as readable fractions when close to a common fraction and as decimals otherwise. Lines without a leading number stay unchanged. Lists over 500 lines or servings that are not positive stop the step.',
    code:
      'shared/everyday-units.ts scaleRecipe() parses leading quantities, applies the serving ratio, and formats fractions with a gcd() helper. server/engine.ts case "core.recipeScale" resolves ingredients per item and saves the scaled text in outputField. It runs offline in both editions.',
    outputs: 'main: each item plus the scaled ingredient text in outputField (default "ingredients").',
    tips: [
      'Paste one ingredient per line from a recipe, then set Current and New servings.',
      'Use 1 1/2 or 1-1/2 for mixed numbers and ½ for unicode fractions.',
      'Check the result before cooking; unusual quantities fall back to two decimal places.',
    ],
    keywords: ['recipe', 'servings', 'cooking', 'baking', 'scale', 'fractions', 'ingredients', 'dinner', 'meal'],
  },
  'core.cleanText': {
    group: 'Core',
    summary: 'Fix spacing, quotes, and case in copied text.',
    howItWorks:
      'Tidy normalizes line endings, turns non-breaking spaces into spaces, straightens smart quotes, replaces ellipses with three dots, removes extra spaces, trims lines, and limits blank lines. Title Case capitalizes the main words in each line and keeps small words lowercase unless they start or end the line. Sentence case lowercases text and capitalizes each sentence. URL slug removes accents, lowercases text, and joins words with dashes. Text over 1 MB or an unknown operation stops the step.',
    code:
      'shared/everyday-text.ts cleanText() handles tidy, titleCase, sentenceCase, and slug with bounded string operations. server/engine.ts case "core.cleanText" resolves text per item and writes the cleaned result to outputField. It runs offline in both editions.',
    outputs: 'main: each item plus the cleaned text in outputField (default "cleaned").',
    tips: [
      'Use Tidy on text copied from PDFs, emails, or web pages before you save or send it.',
      'Use Title Case for headings and names, or URL slug for page links.',
      'Acronyms like PDF and USA stay uppercase.',
    ],
    keywords: ['clean', 'tidy', 'title case', 'sentence case', 'slug', 'spacing', 'quotes', 'copy paste', 'format text'],
  },
  'core.textStats': {
    group: 'Core',
    summary: 'Count words, characters, and reading time.',
    howItWorks:
      'Counts characters, characters without spaces, words separated by spaces, sentences split on periods, question marks, and exclamation marks, and paragraphs separated by blank lines. Reading time assumes 200 words per minute and rounds up to whole minutes, with 0 for empty text. The counts are saved as an object in outputField. Text over 1 MB stops the step.',
    code:
      'shared/everyday-text.ts textStats() counts with simple string splits and a 1 MB cap. server/engine.ts case "core.textStats" resolves text per item and saves the object in outputField. It runs offline in both editions.',
    outputs: 'main: each item plus { characters, charactersNoSpaces, words, sentences, paragraphs, readingMinutes } in outputField (default "stats").',
    tips: [
      'Use it to check a social post, essay, or newsletter against a length goal.',
      'Send the readingMinutes value in a message so readers know how long it takes.',
      'Words are counted by spaces, so very long unbroken text counts as one word.',
    ],
    keywords: ['word count', 'words', 'characters', 'reading time', 'length', 'count words', 'essay', 'post', 'stats', 'text'],
  },
  'core.tally': {
    group: 'Core',
    summary: 'Count how often each value appears in a list.',
    howItWorks:
      'Resolves Value to count for every input item. A field that holds a list counts each entry separately. Empty values are skipped, and capital letters are ignored by default, so Milk and milk count together. The node returns one item per distinct value with value, count, and percent of the total, sorted by count from highest to lowest; ties keep first-seen order. Most values to keep limits the output, and 0 keeps everything.',
    code:
      'shared/everyday-money.ts tallyValues() groups values in a Map, sorts by count, and calculates percent shares. server/engine.ts case "core.tally" resolves the field per item, flattens list values, and emits one item per group in main. It runs offline in both editions.',
    outputs: 'main: one item per distinct value with value, count, and percent, sorted by count.',
    tips: [
      'Use it on a list of votes, shopping items, tags, or survey answers.',
      'Point Value to count at {{ $json.items }} when one field holds a list.',
      'Set Most values to keep to 0 when you need every value.',
    ],
    keywords: ['count', 'tally', 'frequency', 'how many', 'votes', 'poll', 'repeats', 'duplicates', 'shopping list', 'inventory'],
  },
  'core.crypto': {
    group: 'Core',
    summary: 'Hash text, sign with HMAC, or create a UUID.',
    howItWorks:
      'Hash creates a digest of the value with sha256, sha512, sha1, or md5 in hex or base64. HMAC uses a secret and the same algorithms. UUID creates a random identifier per item. The result is saved in the output field.',
    code:
      'server/engine.ts case "core.crypto" calls createHash(), createHmac(), or randomUUID() from node:crypto; the browser build aliases node:crypto to src/lib/browser/crypto.ts.',
    outputs: 'main: each item plus hash, signature, or UUID in outputField.',
    tips: ['Never store passwords with plain MD5 or SHA; use a real password hash.', 'HMAC helps verify webhook signatures.'],
    keywords: ['crypto', 'hash', 'hmac', 'sha256', 'md5', 'uuid', 'sign'],
  },
  'core.csv': {
    group: 'Data',
    summary: 'Parse CSV text into items or turn items into CSV.',
    howItWorks:
      'Parse reads CSV text, uses the first row as column names when enabled, handles quotes and commas inside quotes, and emits one item per data row. Stringify collects every key across items as headers, escapes cells, and returns one csv text field.',
    code:
      'server/engine.ts case "core.csv" uses parseCsvRows() for parsing and an escapeCell() helper for stringify; values resolve with resolveText().',
    outputs: 'Parse: one item per row. Stringify: one item with csv text in outputField.',
    tips: ['CSV parse is handy for form exports and reports.', 'Change the delimiter for semicolon or tab files.'],
    keywords: ['csv', 'table', 'rows', 'spreadsheet', 'parse', 'export'],
  },
  'core.subworkflow': {
    group: 'Core',
    summary: 'Run another workflow and use its result.',
    howItWorks:
      'Finds another workflow by exact name or ID and runs it for each input item, passing the item as trigger data. Wait for the result controls whether the child output or the original item leaves the node. Nesting is limited to 4 levels and a workflow cannot call itself.',
    code:
      'server/engine.ts case "core.subworkflow" resolves the key with resolveText(), calls state.options.resolveWorkflow(), then runWorkflow() with mode "test", depth + 1, and skipErrorWorkflow. A failed child stops the parent with its error.',
    outputs: 'main: child workflow output items, or the input items when waitForResult is off.',
    tips: ['Keep shared logic in one workflow and reuse it.', 'Set waitForResult off for fire-and-forget sub-workflows.'],
    keywords: ['subworkflow', 'sub-workflow', 'child', 'reuse', 'call'],
  },
  'core.respond': {
    group: 'Core',
    summary: 'Send your own status, headers, and body back to the caller.',
    howItWorks:
      'Works with Webhook and Form triggers. Resolves the status code (200 to 599), headers, and body; a JSON body is parsed when valid. The execution stores this response and the trigger route returns it to the caller. Items pass through unchanged.',
    code:
      'shared/catalog.ts defines statusCode, body, headers. server/engine.ts case "core.respond" resolves fields, parses JSON bodies, and sets state.executionMeta.response. server/app.ts and src/lib/browser/backend.ts return that response from webhook and form routes.',
    outputs: 'main: the original input items.',
    tips: ['Use it on webhook workflows that expect JSON in reply.', 'Status 204 works for empty acknowledgements.'],
    keywords: ['respond', 'response', 'webhook', 'reply', 'http', 'status'],
  },
  'core.stopError': {
    group: 'Core',
    summary: 'Stop the workflow and report an error.',
    howItWorks:
      'Resolves the error message with expressions and stops the run by throwing an error, so steps after it do not run. Node error settings still apply: retries can be configured, Continue with an error field passes the input items on with an error field, and Send to error output routes them to the step Error port with an error field.',
    code:
      'shared/catalog.ts defines message and one normal output handle. server/engine.ts case "core.stopError" resolves the message with resolveText() and throws an Error; the workflow runner catches it, records the step error, and then follows the step If this step fails setting. With Send to error output, failed items go to the dynamic Error port.',
    outputs: 'No items normally: the run stops with the rendered error message. With Continue error handling, input items pass on with an error field. With Send to error output, they go to the Error port instead.',
    tips: ['Use it inside an IF branch to reject bad input with a clear message.', 'Add expressions such as {{ $json.orderId }} so the error says which item failed.'],
    keywords: ['stop', 'error', 'fail', 'abort', 'throw', 'halt'],
  },
  'core.note': {
    group: 'Core',
    summary: 'Leave a free-floating note on the canvas for your team.',
    howItWorks:
      'A sticky note is a canvas annotation, not a workflow step. Set its text and color in the Inspector. It has no handles on the canvas, never runs, does not appear in execution steps, and the Checks panel ignores it. Notes stay in the workflow JSON, version history, and exports; n8n export uses a n8n sticky note.',
    code:
      'shared/catalog.ts defines core.note with text and color fields, zero visible handles in src/builder/FlowNode.tsx, and a pastel card style in src/builder/builder.css. server/engine.ts filters core.note out before choosing a trigger or running steps. shared/lint.ts excludes notes from runnable checks. src/lib/n8n.ts maps core.note to n8n-nodes-base.stickyNote.',
    outputs: 'None. Sticky notes stay on the canvas and do not run or output items.',
    tips: ['Use notes to label a branch or remind the next editor why a step exists.', 'Per-node notes in the Inspector still work for notes attached to a single step.', 'Delete a sticky note like any other node: select it and press Delete.'],
    keywords: ['note', 'sticky', 'comment', 'annotation', 'memo', 'canvas'],
  },

  /* -------------------------------- Actions ------------------------------- */
  'action.slack': {
    group: 'Actions',
    summary: 'Post a message with a Slack incoming webhook.',
    howItWorks:
      'For each item it resolves the webhook URL and message text, then POSTs { text } as JSON. Slack formatting such as *bold* and links works in the message. Each output item gains sent: true and channel: slack.',
    code:
      'shared/catalog.ts defines webhookUrl and message. server/engine.ts case "action.slack" resolves expressions with resolveText() and calls postJson() with a 30 second timeout; errors include the HTTP status and a short response body.',
    outputs: 'main: each item plus sent: true and channel: "slack".',
    tips: ['Create an incoming webhook in your Slack app settings.', 'The webhook URL is a secret; exports strip it when it is in a secret field.'],
    keywords: ['slack', 'message', 'webhook', 'notify', 'channel', 'chat'],
  },
  'action.discord': {
    group: 'Actions',
    summary: 'Send a message to a Discord channel webhook.',
    howItWorks:
      'Resolves the webhook URL, content, and optional bot name, then POSTs JSON to Discord. Each output item gains sent: true and channel: discord.',
    code:
      'server/engine.ts case "action.discord" resolves fields with resolveText() and calls postJson() with { content, username? } and a 30 second timeout.',
    outputs: 'main: each item plus sent: true and channel: "discord".',
    tips: ['Server Settings then Integrations then Webhooks creates the URL.', 'Mentions and markdown follow Discord message syntax.'],
    keywords: ['discord', 'message', 'webhook', 'notify', 'channel', 'chat'],
  },

  /* ---------------------- Integrations: Google & Apple -------------------- */
  'app.google-calendar': {
    group: 'Google',
    summary: 'List calendars, find events, and create, update, or delete events in Google Calendar.',
    howItWorks:
      'Pick an operation, then fill fields such as calendarId, time range, or event details. Bearer token auth uses the OAuth access token from your Google Cloud project; a saved HTTP connection can supply the Authorization header instead. Event list results come back as one item per event with _http.statusCode.',
    code: integrationCode('google.ts', 'The executor resolves path or query values, sends JSON bodies for create/update, and returns event lists from resultKey "items".'),
    outputs: 'main: one item per event or calendar, or the API response object with _http.statusCode.',
    tips: ['OAuth tokens expire in about an hour; paste a fresh one when you get a 401.', 'Enable the Google Calendar API in your Google Cloud project first.'],
    keywords: ['google', 'calendar', 'events', 'schedule', 'meeting'],
  },
  'app.icloud-calendar': {
    group: 'Apple',
    summary: 'Read, create, update, and delete events in iCloud Calendar over CalDAV with an Apple ID app-specific password.',
    howItWorks:
      'Apple does not use an API key here: sign in with your Apple ID as username and an app-specific password from appleid.apple.com. The node discovers your calendars at caldav.icloud.com, then lists events with a CalDAV REPORT or sends PUT and DELETE requests with iCalendar data. Calendar names match the chosen calendarName.',
    code: integrationCode('google.ts', 'executeIntegration() hands this service to executeIcloudCalendar() in server/icloud-calendar.ts, which uses davRequest(), discoverCalendars(), ICS helpers (buildEventIcs, parseEventBlock), and basic auth. Because iCloud does not allow browser cross-origin CalDAV requests, use the server edition.'),
    outputs: 'main: one item per event or the created/updated event with _http.statusCode.',
    tips: ['Turn on two-factor auth for the Apple ID, then generate an app-specific password.', 'The normal Apple ID password will not work.', 'Use the server edition for iCloud Calendar; browsers block direct CalDAV calls.'],
    keywords: ['icloud', 'apple', 'calendar', 'caldav', 'app-specific password', 'events'],
  },
  'app.gmail': {
    group: 'Google',
    summary: 'Send email and read messages through the Gmail API.',
    howItWorks:
      'Send builds a MIME message and posts it to Gmail. To, Cc, and From reject line breaks and the subject is flattened to one line to block header injection. List messages returns message summaries and Get message reads one message; results use the Gmail API fields.',
    code: integrationCode('google.ts', 'Send uses executeGmailSend() in server/integrations.ts, which builds base64url MIME content and calls integrationRequest() to the send endpoint. List and get use the standard executor with resultKey shaping.'),
    outputs: 'main: sent message details, one item per message, or the message object with _http.statusCode.',
    tips: ['Use the gmail.send scope for sending and gmail.readonly for reading.', 'Tokens from the OAuth Playground last about an hour.'],
    keywords: ['gmail', 'email', 'send', 'google', 'mail', 'inbox'],
  },
  'app.google-sheets': {
    group: 'Google',
    summary: 'Read, append, update, and clear rows in Google Sheets.',
    howItWorks:
      'Give the spreadsheetId and A1 range. Read range returns rows; Append row adds values; Update range overwrites cells; Clear range removes values. Values are edited as JSON arrays in the node settings.',
    code: integrationCode('google.ts', 'Operations call the Sheets v4 endpoints under spreadsheets; request bodies send the values field and responses are shaped by the executor.'),
    outputs: 'main: spreadsheet response fields such as values or updatedCells, with _http.statusCode.',
    tips: ['Enable the Google Sheets API and use the spreadsheets scope.', 'Share the sheet with the Google account that created the token.'],
    keywords: ['google', 'sheets', 'spreadsheet', 'rows', 'table', 'append'],
  },
  'app.google-drive': {
    group: 'Google',
    summary: 'Find files, read file details, create folders, and delete files in Google Drive.',
    howItWorks:
      'List files searches Drive with an optional query, page size, and order; Get file reads metadata; Create folder makes a new directory; Delete file sends a file to trash. File lists come back as one item per file.',
    code: integrationCode('google.ts', 'List uses resultKey "files" with emitArray; create and delete target the Drive v3 files endpoints. File ids resolve through path placeholders.'),
    outputs: 'main: one item per file or the file/folder object with _http.statusCode.',
    tips: ['Enable the Google Drive API.', 'Use drive.file scope for files the app creates or opens.'],
    keywords: ['google', 'drive', 'files', 'folder', 'storage', 'upload'],
  },
  'app.google-tasks': {
    group: 'Google',
    summary: 'List, create, and complete tasks in Google Tasks.',
    howItWorks:
      'List tasks reads items from a task list; Create task adds a task with title, notes, and due date; Complete task marks a task done. Task lists default to the primary list when taskListId is empty.',
    code: integrationCode('google.ts', 'Operations call the Tasks v1 API; list uses resultKey "items", create posts a JSON task, and complete patches the task status.'),
    outputs: 'main: one item per task or the task object with _http.statusCode.',
    tips: ['Enable the Google Tasks API.', 'Use RFC 3339 due dates such as 2026-12-31T00:00:00Z.'],
    keywords: ['google', 'tasks', 'todo', 'to-do', 'checklist'],
  },
  'app.google-contacts': {
    group: 'Google',
    summary: 'List and create people in Google Contacts.',
    howItWorks:
      'List contacts reads connections from the People API; Create contact adds a person from first name, last name, email, and phone. List results come back as one item per contact.',
    code: integrationCode('google.ts', 'Operations call the People API people/me/connections and people endpoints; request bodies map the fields into names, emailAddresses, and phoneNumbers arrays.'),
    outputs: 'main: one item per contact or the created person with _http.statusCode.',
    tips: ['Enable the People API.', 'Use the contacts.readonly scope for listing or contacts scope for creating.'],
    keywords: ['google', 'contacts', 'people', 'address book', 'person'],
  },

  /* ---------------------- Integrations: Microsoft & work ---------------- */
  'app.outlook': {
    group: 'Microsoft',
    summary: 'Read mail, send email, and manage calendar events with Microsoft Outlook.',
    howItWorks:
      'Uses Microsoft Graph with a bearer access token from your Entra app registration. List messages reads the mailbox, Send mail posts a message, and the calendar operations read or create events. Message and event lists become one item per record.',
    code: integrationCode('microsoft.ts', 'Operations call Graph v1.0 endpoints under /me; list operations use resultKey "value" with emitArray and send requests post JSON bodies.'),
    outputs: 'main: one item per message or event, or the Graph response object with _http.statusCode.',
    tips: ['Grant delegated permissions such as Mail.ReadWrite, Mail.Send, and Calendars.ReadWrite.', 'Graph tokens expire in about an hour.'],
    keywords: ['outlook', 'microsoft', 'email', 'mail', 'calendar', 'graph'],
  },
  'app.microsoft-teams': {
    group: 'Microsoft',
    summary: 'List teams and send a message to a Microsoft Teams channel.',
    howItWorks:
      'List teams reads the teams you belong to. Send channel message posts a message to the given teamId and channelId using Microsoft Graph with your bearer token.',
    code: integrationCode('microsoft.ts', 'List uses resultKey "value" against /me/joinedTeams; send posts to /teams/{teamId}/channels/{channelId}/messages with a JSON body.'),
    outputs: 'main: one item per team or the sent message object with _http.statusCode.',
    tips: ['You need the team and channel IDs; use List teams first.', 'Channel messages need the ChannelMessage.Send permission and access to the team.'],
    keywords: ['microsoft', 'teams', 'channel', 'message', 'chat', 'graph'],
  },
  'app.notion': {
    group: 'Business',
    summary: 'Search pages, query databases, create pages, read pages, and append text blocks in Notion.',
    howItWorks:
      'Uses an internal integration secret with the Notion-Version header that the node adds. Share each target page or database with the integration in Notion, or the API returns not found. Query database filters become one item per page; search returns matching pages and databases.',
    code: integrationCode('microsoft.ts', 'Operations call Notion API v1 endpoints (search, databases/{id}/query, pages, blocks/{id}/children). The definition sets the Notion-Version header and JSON body templates; resultKey shapes page lists.'),
    outputs: 'main: one item per page, or the page or block object with _http.statusCode.',
    tips: ['Create the integration at notion.so/my-integrations and copy the secret.', 'In Notion open the page or database menu, choose Connections, and add your integration.'],
    keywords: ['notion', 'database', 'page', 'wiki', 'notes', 'blocks'],
  },
  'app.airtable': {
    group: 'Business',
    summary: 'List, create, update, and delete records in an Airtable base table.',
    howItWorks:
      'Give baseId and tableId (or table name). List records supports filter formulas, view, and max records; create and update take JSON fields; delete removes a record. List results become one item per record with its fields.',
    code: integrationCode('microsoft.ts', 'Operations call https://api.airtable.com/v0/{baseId}/{tableId}; list uses resultKey "records", create/update send a fields object, and delete targets a record id.'),
    outputs: 'main: one item per record or the record object with _http.statusCode.',
    tips: ['Create a personal access token with data.records:read and data.records:write scopes.', 'Find record ids by listing records first.'],
    keywords: ['airtable', 'database', 'records', 'table', 'rows', 'crm'],
  },
  'app.trello': {
    group: 'Business',
    summary: 'List boards and cards, create cards, move cards, and comment on cards in Trello.',
    howItWorks:
      'Trello uses no Authorization header: the API key and token are passed as query parameters. List boards finds your boards, list cards reads a list, create adds a card, move changes idList, and comment posts a reply.',
    code: integrationCode('microsoft.ts', 'The definition auth is none and shared apiKey and token fields are sent as query parameters by the executor (query mapping in shared/integrations/microsoft.ts). List cards uses resultKey shaping.'),
    outputs: 'main: one item per board or card, or the created/updated card object with _http.statusCode.',
    tips: ['Get your API key and token from trello.com/app-key and the authorize link.', 'Copy the listId from the board URL or a list request.'],
    keywords: ['trello', 'board', 'cards', 'kanban', 'project', 'tasks'],
  },
  'app.asana': {
    group: 'Business',
    summary: 'List workspaces, projects, and tasks, and create or complete tasks in Asana.',
    howItWorks:
      'Uses a personal access token as a bearer token. List workspaces and projects find IDs; list tasks reads tasks in a project; create task adds a task with name, notes, and due date; complete task marks it done.',
    code: integrationCode('microsoft.ts', 'Operations call Asana API 1.0 endpoints under workspaces, projects, and tasks; list operations read the data array through resultKey and create/update send JSON data objects.'),
    outputs: 'main: one item per workspace, project, or task, or the saved task with _http.statusCode.',
    tips: ['Create a personal access token in the Asana developer console.', 'List workspaces first to get the workspaceId and projectId.'],
    keywords: ['asana', 'tasks', 'project', 'workspace', 'todo'],
  },
  'app.clickup': {
    group: 'Business',
    summary: 'List, create, and update tasks and add comments in ClickUp.',
    howItWorks:
      'Uses a personal API token as a bearer token. List tasks reads a list; create task adds a task to listId; update task changes name, description, assignees, or status; add comment posts a comment on a task.',
    code: integrationCode('microsoft.ts', 'Operations call ClickUp API v2 endpoints under list and task; create and update send JSON bodies and comments post to the task comment endpoint.'),
    outputs: 'main: one item per task, or the created/updated task or comment with _http.statusCode.',
    tips: ['Find your token in ClickUp Settings then Apps.', 'Get listId from the list URL or a list request.'],
    keywords: ['clickup', 'tasks', 'list', 'project', 'comments'],
  },

  /* ------------------------ Integrations: dev & commerce ---------------- */
  'app.github': {
    group: 'Developer tools',
    summary: 'Read a repository, list issues and pull requests, create issues, and comment on issues on GitHub.',
    howItWorks:
      'Uses a personal access token as a bearer token against api.github.com. Give owner and repo names. List operations accept state, labels, and perPage; create issue and comment post JSON. Issue and pull request lists become one item per record.',
    code: integrationCode('dev.ts', 'Operations call GitHub REST endpoints under /repos/{owner}/{repo}; list issues and pull requests use resultKey shaping, and writes send JSON bodies.'),
    outputs: 'main: one item per issue or pull request, or the repository, issue, or comment object with _http.statusCode.',
    tips: ['Use a fine-grained token limited to the repos you need.', 'For private repos grant contents or issues read and write access.'],
    keywords: ['github', 'repo', 'issues', 'pull requests', 'git', 'code'],
  },
  'app.gitlab': {
    group: 'Developer tools',
    summary: 'List projects and issues, create issues, and list merge requests on GitLab.',
    howItWorks:
      'GitLab uses a header token instead of a bearer header. Search lists projects you are a member of, project issues and merge requests read a project, and create issue posts a title and description.',
    code: integrationCode('dev.ts', 'The definition auth kind is header, so the executor adds your token in GitLab\'s PRIVATE-TOKEN header. Operations call https://gitlab.com/api/v4 endpoints and list results shape one item per record.'),
    outputs: 'main: one item per project, issue, or merge request, or the created issue with _http.statusCode.',
    tips: ['Create a personal access token with the api or read_api scope.', 'Use the numeric project id from the project page.'],
    keywords: ['gitlab', 'repo', 'issues', 'merge requests', 'git', 'devops'],
  },
  'app.linear': {
    group: 'Developer tools',
    summary: 'List recent issues and create issues in Linear.',
    howItWorks:
      'Uses a Linear API key as a bearer token against the GraphQL endpoint at api.linear.app/graphql. The node builds GraphQL queries and mutations, passes first, teamId, title, and description, and returns issue nodes as items.',
    code: integrationCode('dev.ts', 'Operations send GraphQL request bodies to /graphql; response resultKey extracts the issue list or created issue from the data object.'),
    outputs: 'main: one item per issue, or the created issue object with _http.statusCode.',
    tips: ['Create a personal API key under Settings, Security and Access.', 'Get teamId from a team URL or the team settings.'],
    keywords: ['linear', 'issues', 'graphql', 'project', 'tracker'],
  },
  'app.jira': {
    group: 'Developer tools',
    summary: 'Search issues with JQL, create issues, and add comments in Jira.',
    howItWorks:
      'Uses basic auth with your Atlassian account email as username and an API token as password, plus a siteUrl such as https://your-domain.atlassian.net. Search issues runs JQL, create issue needs projectKey and issueType, and add comment posts a comment on issueKey.',
    code: integrationCode('dev.ts', 'The definition auth kind is basic and baseUrlField siteUrl sets the tenant host. Operations call Jira REST API endpoints under /rest/api; search shapes the issues array into items.'),
    outputs: 'main: one item per issue, or the created issue or comment with _http.statusCode.',
    tips: ['Create an API token at id.atlassian.com under Security, API tokens.', 'Check the project key and issue type names in your Jira site.'],
    keywords: ['jira', 'atlassian', 'issues', 'jql', 'tickets', 'project'],
  },
  'app.stripe': {
    group: 'Business',
    summary: 'List customers, charges, and invoices, and create customers or payment intents in Stripe.',
    howItWorks:
      'Uses your Stripe secret or restricted key as a bearer token against api.stripe.com/v1. Amounts are in the smallest currency unit, for example cents for USD. Create operations send form-encoded bodies when the operation defines contentType form; lists become one item per record.',
    code: integrationCode('dev.ts', 'Operations call Stripe v1 endpoints such as /customers, /charges, /payment_intents, and /invoices; the executor encodes form bodies when operation.contentType is form and uses resultKey shaping for list responses.'),
    outputs: 'main: one item per customer, charge, or invoice, or the created object with _http.statusCode.',
    tips: ['Start with test-mode keys (sk_test_ or rk_test_).', 'Use a restricted key with only the permissions the workflow needs.'],
    keywords: ['stripe', 'payments', 'customers', 'invoices', 'billing', 'charges'],
  },
  'app.shopify': {
    group: 'Business',
    summary: 'Read orders, list products, and create products in a Shopify store through the Admin API.',
    howItWorks:
      'Uses header auth with a custom app Admin API access token. Set baseUrl to your store Admin API URL (the default shows the api version) and pass optional status, limit, orderId, or product fields. Product lists become one item per product.',
    code: integrationCode('dev.ts', 'The definition auth kind is header and baseUrlField baseUrl sets your store host. Operations call Admin API endpoints under orders.json and products.json; JSON bodies create products and resultKey shapes product lists.'),
    outputs: 'main: one item per order or product, or the created product with _http.statusCode.',
    tips: ['Create a custom app in Shopify Admin and copy the Admin API access token.', 'Update the API version in baseUrl when Shopify retires an old version.'],
    keywords: ['shopify', 'store', 'orders', 'products', 'commerce', 'ecommerce'],
  },
  'app.hubspot': {
    group: 'Business',
    summary: 'List, create, and update contacts and create deals in HubSpot CRM.',
    howItWorks:
      'Uses a private app access token as a bearer token against api.hubapi.com. List contacts reads records; create contact adds email, names, and phone; update contact changes fields by contactId; create deal adds a deal with name, amount, stage, and close date.',
    code: integrationCode('dev.ts', 'Operations call HubSpot CRM v3 objects endpoints under /crm/v3/objects/contacts and /deals; list results come from resultKey shaping and write operations send a properties JSON object.'),
    outputs: 'main: one item per contact, or the created or updated contact or deal with _http.statusCode.',
    tips: ['Create a private app in HubSpot with crm.objects.contacts and crm.objects.deals scopes.', 'Get contactId from a list request.'],
    keywords: ['hubspot', 'crm', 'contacts', 'deals', 'sales', 'marketing'],
  },

  /* ----------------- Integrations: CRM, support, messaging --------------- */
  'app.salesforce': {
    group: 'Business',
    summary: 'Run SOQL queries and read, create, or update records in Salesforce.',
    howItWorks:
      'Set instanceUrl to your Salesforce site URL and paste an OAuth access token. Query runs SOQL and returns records as items; get record reads one record; create and update accept a sobject name, recordId, and a JSON fields object. Tokens expire, so refresh the token when calls return 401.',
    code: integrationCode('other.ts', 'The executor resolves instanceUrl through baseUrlField and calls REST endpoints under /services/data; query shapes the records array and create/update send JSON fields.'),
    outputs: 'main: one item per record, or the record object with _http.statusCode.',
    tips: ['Use a connected app or an OAuth flow to get the access token and instance URL.', 'Grant only the scopes and object permissions the workflow needs.'],
    keywords: ['salesforce', 'crm', 'soql', 'records', 'leads', 'accounts'],
  },
  'app.zendesk': {
    group: 'Business',
    summary: 'List, create, and update support tickets in Zendesk.',
    howItWorks:
      'Uses basic auth with your agent email as username, an API token as password, and the subdomain for your Zendesk host. List tickets supports status filters; create and update tickets take subject, comment, and priority, with ticketId for updates.',
    code: integrationCode('other.ts', 'The definition auth kind is basic and baseUrlFields maps subdomain into the host. Operations call Support API v2 endpoints under /api/v2/tickets; list results shape the tickets array.'),
    outputs: 'main: one item per ticket, or the created or updated ticket with _http.statusCode.',
    tips: ['Create an API token in the Zendesk Admin Center and keep token access enabled.', 'Use the subdomain only, for example acme for acme.zendesk.com.'],
    keywords: ['zendesk', 'support', 'tickets', 'helpdesk', 'customers'],
  },

  /* --------------------- Integrations: communication --------------------- */
  'app.telegram': {
    group: 'Communication',
    summary: 'Send messages and photos, and read updates, through a Telegram bot.',
    howItWorks:
      'Uses a bot token from BotFather in the API URL and no auth header. Send message posts text to a chatId with optional parse mode; send photo posts a photo URL and caption; get updates reads recent updates so you can find a chat id.',
    code: integrationCode('other.ts', 'The definition keeps auth none and its baseUrl is https://api.telegram.org/bot{token}, so baseUrlFields fills the bot token into the URL. Operations call the Bot API methods sendMessage, sendPhoto, and getUpdates.'),
    outputs: 'main: one item per update or the sent message result with _http.statusCode.',
    tips: ['Create a bot with BotFather and copy the token it gives you.', 'Send your bot a message, then run Get recent updates to find chatId.'],
    keywords: ['telegram', 'bot', 'message', 'chat', 'photo', 'notification'],
  },
  'app.twilio': {
    group: 'Communication',
    summary: 'Send SMS messages and list recent messages with Twilio.',
    howItWorks:
      'Uses basic auth with your Account SID as username and Auth Token as password. Send SMS takes a from number and to number plus message text; list messages returns recent messages, one item per message.',
    code: integrationCode('other.ts', 'The definition auth kind is basic. Operations call the Twilio API 2010-04-01 endpoints under Accounts; send uses a form body and list results shape the messages array.'),
    outputs: 'main: one item per message, or the sent message object with _http.statusCode.',
    tips: ['Verify the from number or sender in the Twilio console first.', 'Trial accounts can only text verified numbers.'],
    keywords: ['twilio', 'sms', 'text', 'phone', 'message'],
  },
  'app.whatsapp': {
    group: 'Communication',
    summary: 'Send WhatsApp messages through the Meta WhatsApp Cloud API.',
    howItWorks:
      'Uses a Meta access token as a bearer token plus your phoneNumberId. Send message posts text to the recipient to number. Business rules apply: replies within the 24-hour customer service window work with free-form text; outside it you need an approved template.',
    code: integrationCode('other.ts', 'Operations call https://graph.facebook.com/v21.0/{phoneNumberId}/messages with a JSON body that contains messaging_product, to, type, and text.'),
    outputs: 'main: the message API response with _http.statusCode, including the message id.',
    tips: ['Create a Meta app, add the WhatsApp product, and copy the phone number ID and token.', 'Start with Meta test numbers before connecting a real business number.'],
    keywords: ['whatsapp', 'meta', 'message', 'chat', 'phone', 'cloud api'],
  },
  'app.dropbox': {
    group: 'Business',
    summary: 'List folders, create folders, and read file metadata in Dropbox.',
    howItWorks:
      'Uses a Dropbox access token as a bearer token. List folder reads entries in a folder path, create folder adds a new folder, and get metadata reads info about a file or folder. Folder paths use Dropbox path format such as /Work. Folder lists become one item per entry.',
    code: integrationCode('other.ts', 'Operations call Dropbox API v2 endpoints such as files/list_folder, files/create_folder_v2, and files/get_metadata with JSON request bodies; results are shaped by resultKey.'),
    outputs: 'main: one item per folder entry, or the folder or metadata object with _http.statusCode.',
    tips: ['Generate an access token in the Dropbox App Console with files.metadata.read and files.content.write scopes.', 'Short-lived tokens expire; generate a new one when calls fail with 401.'],
    keywords: ['dropbox', 'files', 'folder', 'storage', 'upload', 'cloud'],
  },
  'app.zoom': {
    group: 'Business',
    summary: 'List, create, read, and delete Zoom meetings.',
    howItWorks:
      'Uses a Zoom access token as a bearer token against api.zoom.us/v2. List meetings reads meetings for the user; create meeting takes topic, start time, duration, timezone, and agenda; get and delete use meetingId.',
    code: integrationCode('other.ts', 'Operations call Zoom API v2 endpoints under /users/me/meetings and /meetings/{meetingId}; lists shape the meetings array and create sends a JSON body.'),
    outputs: 'main: one item per meeting, or the meeting object with _http.statusCode.',
    tips: ['Create a Server-to-Server OAuth or general app in the Zoom App Marketplace to get tokens.', 'Access tokens expire quickly; paste a fresh token for each run.'],
    keywords: ['zoom', 'meetings', 'video', 'calendar', 'schedule'],
  },
  'app.calendly': {
    group: 'Business',
    summary: 'Read your Calendly profile, scheduled events, and event invitees.',
    howItWorks:
      'Uses a Calendly personal access token as a bearer token. Get current user returns your user and organization URIs; list events filters by user, status, and time range; list invitees reads the people on one event using eventUuid.',
    code: integrationCode('other.ts', 'Operations call Calendly API v2 endpoints under /users/me, /scheduled_events, and /scheduled_events/{uuid}/invitees; list results shape the collection array.'),
    outputs: 'main: your user object or one item per scheduled event or invitee with _http.statusCode.',
    tips: ['Create a personal access token under Integrations, API and webhooks.', 'Copy the event UUID from a scheduled events list request.'],
    keywords: ['calendly', 'calendar', 'booking', 'events', 'invitees', 'scheduling'],
  },

  /* -------------------- Integrations: no key needed ---------------------- */
  'app.open-meteo': {
    group: 'No key needed',
    summary: 'Get current weather and hourly forecasts from Open-Meteo. No API key needed.',
    howItWorks:
      'Pass latitude and longitude plus a forecast day count. Current weather returns temperature, wind, and conditions; hourly forecast returns hourly values. No auth or saved connection is required.',
    code: integrationCode('other.ts', 'The definition auth kind is none and operations call https://api.open-meteo.com/v1/forecast with query parameters built from the latitude, longitude, and forecastDays fields.'),
    outputs: 'main: the weather response object with _http.statusCode.',
    tips: ['Find coordinates from any map service or city page.', 'Open-Meteo allows public non-commercial use; check its terms for heavy use.'],
    keywords: ['weather', 'forecast', 'open-meteo', 'temperature', 'rain', 'no key'],
  },
  'app.hackernews': {
    group: 'No key needed',
    summary: 'Read Hacker News top stories and item details from the free Firebase API. No API key needed.',
    howItWorks:
      'Top story IDs returns a list of numeric IDs, cut to your limit. Get story or comment reads one item by itemId and returns its title, score, URL, and other fields. No auth is required.',
    code: integrationCode('other.ts', 'The definition auth kind is none. Operations call https://hacker-news.firebaseio.com/v0/topstories.json and /item/{itemId}.json; top stories can emit one item per ID.'),
    outputs: 'main: one item per story ID, or the story or comment object with _http.statusCode.',
    tips: ['Use Top story IDs with limit 3, then Get story or comment with {{ $json.value }} in a Code note or HTTP step.', 'The API is public and free.'],
    keywords: ['hacker news', 'news', 'stories', 'tech', 'firebase', 'no key'],
  },
  'app.tavily': {
    group: 'Search',
    summary: 'Search the web and get short results that AI steps can read.',
    howItWorks:
      'Sends a POST to api.tavily.com/search with your API key as a bearer token. Search query, max results, search depth, and include answer become the JSON body. Each result in the results array becomes one item with title, url, content, and score, so you can pass it to AI Summarizer or AI Agent.',
    code: integrationCode('other.ts', 'The definition uses bearer auth and one operation, Search the web, with a JSON body template from leaf() fields and resultKey results. Each result in the results array becomes one item.'),
    outputs: 'main: one item per search result with _http.statusCode.',
    tips: ['Create a free API key at tavily.com; the free plan includes 1,000 searches a month.', 'Use a query like "{{ $json.topic }} news" to feed fresh facts to an AI step.', 'Some plans allow include answer; turn it off if the API returns a plan error.'],
    keywords: ['tavily', 'search', 'web search', 'research', 'ai search', 'google', 'lookup'],
  },
};

/** Build field docs from the catalog definition so labels never drift from the editor. */
function fieldsFromCatalog(def: NodeTypeDef): NodeDocField[] {
  const seen = new Set<string>();
  const fields: NodeDocField[] = [];
  for (const field of def.fields ?? []) {
    if (seen.has(field.key)) continue;
    seen.add(field.key);
    fields.push({
      key: field.key,
      label: field.label,
      ...(field.help ? { description: field.help } : {}),
      ...(field.required ? { required: true } : {}),
    });
  }
  return fields;
}

const CUSTOM_DOC: NodeDocEntry = {
  type: 'custom',
  name: 'Custom API node',
  category: 'custom',
  categoryLabel: CATEGORY_LABEL.custom,
  group: 'Custom API',
  summary: 'Turn any HTTP API into a reusable node with your own fields, auth, and result shaping.',
  howItWorks:
    'Build a definition on the Custom API page: method, URL, optional JSON headers, query, and body templates, auth, result key, and custom fields. Values in node settings fill {fieldKey} placeholders: URL values are URL-encoded, exact JSON string placeholders keep their type, and embedded placeholders become text. Expressions like {{ $json.name }} also work and resolve first. Auth options add token, username, or password fields to the node settings; those secrets are stripped from exports, along with look-alike secret names and recognizable secrets in customDef templates. The Builder warns before download when free text still looks like a secret. A copy of the definition is embedded in each workflow node as customDef, so downloads, versions, and imports keep working even if the saved definition is renamed or deleted.',
  code:
    'shared/custom-nodes.ts validates definitions (normalizeCustomNodeInput) and builds the catalog node (customNodeTypeDef) with type custom.<id>. server/engine.ts default branch routes custom.* nodes to executeCustomNode() in server/custom-nodes.ts, which resolves fieldValues(), applies auth in applyAuth(), replaces {placeholders} with replaceUrlPlaceholders() and replaceTreePlaceholders(), sends requests via customRequest() with a 30 second timeout, and shapes outputs with getDotted(resultKey). src/pages/CustomApi.tsx edits definitions and src/lib/browser/backend.ts stores them locally in the browser edition.',
  fields: [
    { key: 'name', label: 'Name', required: true },
    { key: 'id', label: 'Node ID', description: 'Slug used in the node type custom.<id>.', required: true },
    { key: 'description', label: 'Description' },
    { key: 'method', label: 'Method', description: 'GET, POST, PUT, PATCH, or DELETE.' },
    { key: 'url', label: 'API URL', description: 'Supports {fieldKey} placeholders and {{ expressions }}.', required: true },
    { key: 'auth', label: 'Auth type', description: 'none, bearer token, API key header, or basic auth.' },
    { key: 'authHeader', label: 'Auth header name', description: 'Used when auth is header; defaults to X-API-Key.' },
    { key: 'token', label: 'API token', description: 'Added to node settings for bearer or header auth; stripped from exports.' },
    { key: 'username', label: 'Username', description: 'Added to node settings for basic auth.' },
    { key: 'password', label: 'Password', description: 'Added to node settings for basic auth; stripped from exports.' },
    { key: 'headers', label: 'Headers JSON' },
    { key: 'query', label: 'Query JSON' },
    { key: 'body', label: 'Body' },
    { key: 'contentType', label: 'Body type', description: 'json, form, or none.' },
    { key: 'resultKey', label: 'Result key', description: 'Dotted path in the JSON response; arrays become one item per entry.' },
    { key: 'fields', label: 'Fields', description: 'Custom settings fields shown in the inspector.' },
  ],
  outputs: 'main: one item per record for array results, or the response object with _http.statusCode.',
  tips: [
    'Keep API keys and passwords in node settings, not in the URL or body template. Exports scrub common secret names, webhook URLs, and literal key=value values, but free-text templates are exported as written and can trigger an export warning.',
    'Use {itemId} in the URL for values from node settings and {{ $json.id }} for values from earlier steps.',
    'Test a new node in a small workflow before adding it to a large one.',
  ],
  keywords: ['custom', 'api', 'http', 'node', 'builder', 'own node', 'webhook', 'rest'],
};

/** One entry for every catalog node (built-ins then integrations), plus the custom API entry. */
export const NODE_DOCS: NodeDocEntry[] = [
  ...NODE_TYPES.map((def): NodeDocEntry => {
    const text = DOC_TEXT[def.type] ?? fallbackIntegrationText(def);
    if (!text) {
      throw new Error(`Missing node documentation for ${def.type}. Add it to DOC_TEXT in shared/node-docs.ts.`);
    }
    const isIntegration = def.type.startsWith('app.');
    const category: NodeDocCategory = isIntegration ? 'integration' : (def.category as NodeDocCategory);
    const fields = fieldsFromCatalog(def);
    const extraFields = text.extraFields ?? [];
    const seen = new Set(fields.map((field) => field.key));
    for (const field of extraFields) {
      if (!seen.has(field.key)) {
        fields.push(field);
        seen.add(field.key);
      }
    }
    return {
      type: def.type,
      name: def.label,
      category,
      categoryLabel: CATEGORY_LABEL[category],
      group: text.group,
      summary: text.summary,
      howItWorks: text.howItWorks,
      code: text.code,
      fields,
      outputs: text.outputs,
      tips: text.tips,
      keywords: [...new Set([...text.keywords, def.type, def.label.toLowerCase()])],
    };
  }),
  CUSTOM_DOC,
];

export function getNodeDoc(type: string): NodeDocEntry | undefined {
  return NODE_DOCS.find((entry) => entry.type === type);
}
