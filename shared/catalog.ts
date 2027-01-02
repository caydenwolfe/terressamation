import type {
  Accent,
  AIProvider,
  Condition,
  FieldDef,
  NodeCategory,
  NodeTypeDef,
  PortDef,
  WorkflowNode,
} from './types';
import { describeSchedule, type ScheduleConfig } from './schedule';
import { buildIntegrationNodeDefs, getIntegrationDef } from './integrations/index';
import { customNodeTypeDef } from './custom-nodes';

export const CATEGORY_META: Record<
  NodeCategory,
  { label: string; description: string; accent: Accent }
> = {
  trigger: { label: 'Triggers', description: 'Start the workflow', accent: 'coral' },
  ai: { label: 'AI', description: 'Write, read, and understand text', accent: 'iris' },
  core: { label: 'Core', description: 'Connect apps and tools', accent: 'teal' },
  logic: { label: 'Logic', description: 'Make choices and control the flow', accent: 'amber' },
  data: { label: 'Data', description: 'Change and shape records', accent: 'cyan' },
  action: { label: 'Actions', description: 'Send messages somewhere', accent: 'rose' },
};

export const CATEGORY_ORDER: NodeCategory[] = ['trigger', 'ai', 'logic', 'data', 'core', 'action'];

export const AI_PROVIDER_OPTIONS = [
  { label: 'Demo AI · built in', value: 'demo' },
  { label: 'Ollama · free & local', value: 'ollama' },
  { label: 'OpenAI-compatible API', value: 'openai' },
  { label: 'AI Horde · free community', value: 'horde' },
];

export const CONDITION_OPERATORS = [
  { label: 'equals', value: 'equals' },
  { label: 'does not equal', value: 'notEquals' },
  { label: 'contains', value: 'contains' },
  { label: 'does not contain', value: 'notContains' },
  { label: 'is greater than', value: 'gt' },
  { label: 'is at least', value: 'gte' },
  { label: 'is less than', value: 'lt' },
  { label: 'is at most', value: 'lte' },
  { label: 'exists', value: 'exists' },
  { label: 'does not exist', value: 'notExists' },
  { label: 'matches regex', value: 'regex' },
  { label: 'is empty', value: 'isEmpty' },
  { label: 'is not empty', value: 'isNotEmpty' },
];

const DEMO_AI: Record<string, unknown> = {
  provider: 'demo',
  credentialId: '',
  model: '',
  temperature: 0.4,
};

function aiModelFields(): FieldDef[] {
  return [
    {
      key: 'provider',
      label: 'AI provider',
      type: 'select',
      options: AI_PROVIDER_OPTIONS,
      defaultValue: 'demo',
      help: 'Demo AI works offline for instant tests. Ollama is free on your machine. OpenAI-compatible and AI Horde need a model name.',
      advanced: true,
    },
    {
      key: 'credentialId',
      label: 'Connection',
      type: 'credential',
      credentialKind: 'ai',
      showIf: { key: 'provider', equals: ['ollama', 'openai'] },
      help: 'Optional. Add a connection under Connections. Ollama defaults to http://127.0.0.1:11434.',
      advanced: true,
    },
    {
      key: 'model',
      label: 'Model',
      type: 'text',
      placeholder: 'gemma4:e2b · gpt-4o-mini · auto',
      help: 'Leave empty to use the provider default.',
      advanced: true,
    },
    {
      key: 'temperature',
      label: 'Temperature',
      type: 'number',
      placeholder: '0.4',
      help: 'Lower is more focused. Higher is more creative.',
      advanced: true,
    },
  ];
}

const DEFAULT_FORM_FIELDS = JSON.stringify(
  [
    { name: 'name', label: 'Name', type: 'text', required: true },
    { name: 'email', label: 'Email', type: 'email', required: true },
    { name: 'message', label: 'How can we help?', type: 'textarea', required: true },
  ],
  null,
  2,
);

const defaultCondition: Condition[] = [
  { left: '{{ $json.status }}', operator: 'equals', right: 'active' },
];

const DEFAULT_JSON_SCHEMA = JSON.stringify(
  {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string', minLength: 1 },
      age: { type: 'integer', minimum: 0 },
    },
  },
  null,
  2,
);

const DEFAULT_YAML_SAMPLE = 'name: Ada\nrole: Engineer\ntags:\n  - automation\n  - local\n';

const DEFAULT_JSONL_SAMPLE = '{"name":"Ada","role":"Engineer"}\n{"name":"Grace","role":"Admiral"}';

const logicConditionFields: FieldDef[] = [
  {
    key: 'combinator',
    label: 'Run this path when',
    type: 'select',
    options: [
      { label: 'Every condition is true', value: 'AND' },
      { label: 'At least one condition is true', value: 'OR' },
    ],
    defaultValue: 'AND',
    help: 'Choose how the conditions below work together.',
  },
  {
    key: 'conditions',
    label: 'Conditions',
    type: 'conditions',
    defaultValue: defaultCondition,
    help: 'Example: check {{ $json.email }} contains @gmail.com. Values can be plain text, numbers, or {{ $json.field }}.',
  },
];

export const NODE_TYPES: NodeTypeDef[] = [
  /* ------------------------------ Triggers ------------------------------ */
  {
    type: 'trigger.manual',
    label: 'Manual Trigger',
    category: 'trigger',
    description: 'Start the workflow by hand from the editor.',
    icon: 'MousePointerClick',
    accent: 'coral',
    trigger: true,
    inputs: [],
    outputs: [{ id: 'main', label: 'Start' }],
    fields: [
      {
        key: 'samplePayload',
        label: 'Sample payload',
        type: 'json',
        rows: 8,
        defaultValue: '{\n  "message": "Hello Terressamation"\n}',
        help: 'This JSON is sent to the first step when you press Run.',
      },
    ],
    defaults: {
      samplePayload: '{\n  "message": "Hello Terressamation"\n}',
    },
    aliases: ['start', 'button', 'run', 'test'],
  },
  {
    type: 'trigger.webhook',
    label: 'Webhook Trigger',
    category: 'trigger',
    description: 'Run when an HTTP request hits your URL.',
    icon: 'Webhook',
    accent: 'coral',
    trigger: true,
    inputs: [],
    outputs: [{ id: 'main', label: 'Request' }],
    fields: [
      {
        key: 'path',
        label: 'Webhook path',
        type: 'text',
        required: true,
        placeholder: 'incoming-lead',
        help: 'Your endpoint becomes /api/webhooks/<path>. Only published workflows accept requests.',
      },
      {
        key: 'method',
        label: 'Method',
        type: 'select',
        options: [
          { label: 'Any method', value: 'ANY' },
          { label: 'POST', value: 'POST' },
          { label: 'GET', value: 'GET' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
        defaultValue: 'POST',
      },
      {
        key: 'sampleBody',
        label: 'Sample body',
        type: 'json',
        rows: 6,
        defaultValue: '{\n  "message": "Hello from a webhook"\n}',
        help: 'Used for manual test runs. Incoming requests arrive as { body, query, headers, method }.',
      },
      {
        key: 'auth',
        label: 'Request auth',
        type: 'select',
        options: [
          { label: 'None — open endpoint', value: 'none' },
          { label: 'Shared secret header', value: 'header' },
          { label: 'Basic auth', value: 'basic' },
          { label: 'HMAC signature', value: 'hmac' },
        ],
        defaultValue: 'none',
        help: 'Require callers to prove the request is allowed. Use a shared header token, a Basic username and password, or an HMAC-SHA256 signature of the raw body.',
      },
      {
        key: 'authHeader',
        label: 'Header name',
        type: 'text',
        defaultValue: 'X-Webhook-Token',
        placeholder: 'X-Webhook-Token',
        showIf: { key: 'auth', equals: ['header'] },
      },
      {
        key: 'authToken',
        label: 'Secret token',
        type: 'text',
        secret: true,
        defaultValue: '',
        placeholder: 'A long random value',
        showIf: { key: 'auth', equals: ['header'] },
        help: 'Stored in this workflow config. Exports remove it, and it is never shown to callers.',
      },
      {
        key: 'basicUsername',
        label: 'Username',
        type: 'text',
        defaultValue: '',
        placeholder: 'webhook-user',
        required: true,
        showIf: { key: 'auth', equals: ['basic'] },
        help: 'Callers send this username and password in an Authorization: Basic header.',
      },
      {
        key: 'basicPassword',
        label: 'Password',
        type: 'text',
        secret: true,
        defaultValue: '',
        placeholder: 'A long random password',
        required: true,
        showIf: { key: 'auth', equals: ['basic'] },
        help: 'Stored in this workflow config. Exports remove it, and it is never shown to callers.',
      },
      {
        key: 'hmacSecret',
        label: 'HMAC secret',
        type: 'text',
        secret: true,
        defaultValue: '',
        placeholder: 'A long random secret',
        required: true,
        showIf: { key: 'auth', equals: ['hmac'] },
        help: 'Signs the raw request body with HMAC-SHA256. Stored in this workflow config; exports remove it.',
      },
      {
        key: 'hmacHeader',
        label: 'Signature header',
        type: 'text',
        defaultValue: 'X-Terressamation-Signature',
        placeholder: 'X-Terressamation-Signature',
        showIf: { key: 'auth', equals: ['hmac'] },
        help: 'Header name that carries the signature. Send sha256=<hex> or the plain hex digest of the raw body.',
      },
      {
        key: 'expiresAt',
        label: 'Link expiry',
        type: 'text',
        defaultValue: '',
        placeholder: '2027-12-31T23:59',
        help: 'Stop accepting requests after this date and time. Leave blank for no expiry. Use YYYY-MM-DDTHH:MM (local time) or an ISO date with a timezone.',
      },
      {
        key: 'maxSubmissions',
        label: 'Submission limit',
        type: 'number',
        defaultValue: '',
        placeholder: 'No limit',
        help: 'Stop accepting requests after this many accepted submissions. Leave blank or 0 for no limit.',
      },
    ],
    defaults: {
      path: '',
      method: 'POST',
      sampleBody: '{\n  "message": "Hello from a webhook"\n}',
      auth: 'none',
      authHeader: 'X-Webhook-Token',
      authToken: '',
      basicUsername: '',
      basicPassword: '',
      hmacSecret: '',
      hmacHeader: 'X-Terressamation-Signature',
    },
    aliases: ['http', 'endpoint', 'api', 'post', 'listen'],
  },
  {
    type: 'trigger.schedule',
    label: 'Schedule Trigger',
    category: 'trigger',
    description: 'Run on a repeating schedule while Terressamation is running.',
    icon: 'CalendarClock',
    accent: 'coral',
    trigger: true,
    inputs: [],
    outputs: [{ id: 'main', label: 'Tick' }],
    fields: [
      {
        key: 'frequency',
        label: 'Repeat every',
        type: 'select',
        options: [
          { label: 'Minutes', value: 'minutes' },
          { label: 'Hours', value: 'hours' },
          { label: 'Day at a time', value: 'daily' },
          { label: 'Custom (cron)', value: 'cron' },
        ],
        defaultValue: 'minutes',
      },
      {
        key: 'interval',
        label: 'Interval',
        type: 'number',
        defaultValue: 15,
        placeholder: '15',
        showIf: { key: 'frequency', equals: ['minutes', 'hours'] },
        help: 'For minutes, use 1 or more. Schedules run while Terressamation is running.',
      },
      {
        key: 'atTime',
        label: 'Time (24h)',
        type: 'text',
        defaultValue: '09:00',
        placeholder: '09:00',
        showIf: { key: 'frequency', equals: ['daily'] },
        help: 'Uses the workflow timezone, or server/browser local time when no timezone is set.',
      },
      {
        key: 'cronExpression',
        label: 'Cron expression',
        type: 'text',
        defaultValue: '0 9 * * 1-5',
        placeholder: '0 9 * * 1-5',
        showIf: { key: 'frequency', equals: ['cron'] },
        help: '5 fields: minute hour day month weekday. Add a 6th field at the front for seconds. Use *, lists (1,15), ranges (1-5), steps (*/15), and names (JAN-DEC, SUN-SAT). Uses the workflow timezone.',
      },
    ],
    defaults: { frequency: 'minutes', interval: 15, atTime: '09:00', cronExpression: '0 9 * * 1-5' },
    aliases: ['cron', 'timer', 'daily', 'interval', 'every'],
  },
  {
    type: 'trigger.form',
    label: 'Form Trigger',
    category: 'trigger',
    description: 'Show a hosted form and run when someone submits it.',
    icon: 'ClipboardList',
    accent: 'coral',
    trigger: true,
    inputs: [],
    outputs: [{ id: 'main', label: 'Submission' }],
    fields: [
      {
        key: 'path',
        label: 'Form link',
        type: 'text',
        required: true,
        placeholder: 'feedback',
        help: 'Your public form lives at /forms/<path>. Publish the workflow to accept replies.',
      },
      {
        key: 'title',
        label: 'Form title',
        type: 'text',
        defaultValue: 'Share your feedback',
        placeholder: 'Share your feedback',
      },
      {
        key: 'description',
        label: 'Intro text',
        type: 'textarea',
        rows: 2,
        defaultValue: 'Tell us what is working and what we can make better.',
      },
      {
        key: 'fields',
        label: 'Form fields (JSON)',
        type: 'json',
        rows: 10,
        defaultValue: DEFAULT_FORM_FIELDS,
        help: 'A list of fields: name, label, type (text, email, textarea, number, select, checkbox), required, and options for selects.',
      },
      {
        key: 'submitLabel',
        label: 'Button text',
        type: 'text',
        defaultValue: 'Send',
      },
      {
        key: 'successMessage',
        label: 'Message after submit',
        type: 'text',
        defaultValue: 'Thanks — your reply is in.',
      },
      {
        key: 'sampleBody',
        label: 'Sample submission (JSON)',
        type: 'json',
        rows: 5,
        advanced: true,
        defaultValue: '{\n  "name": "Maya Chen",\n  "email": "maya@northwind.co",\n  "message": "The new dashboard is fast and clear."\n}',
        help: 'Used when you test the workflow in the builder. Real submissions arrive as { body, query, headers, method }.',
      },
      {
        key: 'expiresAt',
        label: 'Link expiry',
        type: 'text',
        defaultValue: '',
        placeholder: '2027-12-31T23:59',
        help: 'Stop accepting replies after this date and time. Leave blank for no expiry. Use YYYY-MM-DDTHH:MM (local time) or an ISO date with a timezone.',
      },
      {
        key: 'maxSubmissions',
        label: 'Submission limit',
        type: 'number',
        defaultValue: '',
        placeholder: 'No limit',
        help: 'Stop accepting replies after this many accepted submissions. Leave blank or 0 for no limit.',
      },
    ],
    defaults: {
      path: '',
      title: 'Share your feedback',
      description: 'Tell us what is working and what we can make better.',
      fields: DEFAULT_FORM_FIELDS,
      submitLabel: 'Send',
      successMessage: 'Thanks — your reply is in.',
      sampleBody: '{\n  "name": "Maya Chen",\n  "email": "maya@northwind.co",\n  "message": "The new dashboard is fast and clear."\n}',
    },
    aliases: ['form', 'survey', 'intake', 'public', 'page', 'submit'],
  },
  {
    type: 'trigger.chat',
    label: 'Chat Trigger',
    category: 'trigger',
    description: 'Give your workflow its own public chat page.',
    icon: 'MessagesSquare',
    accent: 'coral',
    trigger: true,
    inputs: [],
    outputs: [{ id: 'main', label: 'Message' }],
    fields: [
      {
        key: 'path',
        label: 'Chat link',
        type: 'text',
        required: true,
        placeholder: 'ask-terressamation',
        help: 'Your chat page lives at /chat/<path>. Publish the workflow to accept messages.',
      },
      {
        key: 'title',
        label: 'Chat title',
        type: 'text',
        defaultValue: 'Ask Terressamation',
      },
      {
        key: 'greeting',
        label: 'Welcome message',
        type: 'textarea',
        rows: 2,
        defaultValue: 'Hi! Send a message and I will run the workflow for you.',
      },
      {
        key: 'placeholder',
        label: 'Input placeholder',
        type: 'text',
        defaultValue: 'Type your message…',
      },
      {
        key: 'sampleMessage',
        label: 'Sample message',
        type: 'text',
        advanced: true,
        defaultValue: 'Hello!',
        help: 'Used when you test the workflow in the builder. Real messages arrive as { message, sessionId, history }.',
      },
      {
        key: 'expiresAt',
        label: 'Link expiry',
        type: 'text',
        defaultValue: '',
        placeholder: '2027-12-31T23:59',
        help: 'Stop accepting messages after this date and time. Leave blank for no expiry. Use YYYY-MM-DDTHH:MM (local time) or an ISO date with a timezone.',
      },
      {
        key: 'maxSubmissions',
        label: 'Submission limit',
        type: 'number',
        defaultValue: '',
        placeholder: 'No limit',
        help: 'Stop accepting messages after this many accepted messages. Leave blank or 0 for no limit.',
      },
    ],
    defaults: {
      path: '',
      title: 'Ask Terressamation',
      greeting: 'Hi! Send a message and I will run the workflow for you.',
      placeholder: 'Type your message…',
      sampleMessage: 'Hello!',
    },
    aliases: ['chat', 'assistant', 'bot', 'widget', 'public'],
  },

  /* --------------------------------- AI --------------------------------- */
  {
    type: 'ai.agent',
    label: 'AI Agent',
    category: 'ai',
    description: 'Write, draft, or reason with a prompt and your data.',
    icon: 'Sparkles',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'systemPrompt',
        label: 'Role and instructions',
        type: 'textarea',
        rows: 4,
        placeholder: 'You are a warm, concise assistant…',
        help: 'Sets the voice, rules, and output format.',
      },
      {
        key: 'prompt',
        label: 'Prompt',
        type: 'textarea',
        rows: 6,
        placeholder: 'Write a reply to {{ $json.name }} about {{ $json.topic }}',
        help: 'Use {{ $json.field }} to pull data from the current item. Leave empty to send the item as JSON.',
      },
      {
        key: 'outputField',
        label: 'Save answer in field',
        type: 'text',
        defaultValue: 'text',
        help: 'The input item is kept and the answer is added under this key.',
      },
      ...aiModelFields(),
    ],
    defaults: {
      systemPrompt: 'You are a clear, useful assistant. Keep answers short and concrete.',
      prompt: '{{ $json.message }}',
      outputField: 'text',
      ...DEMO_AI,
    },
    aliases: ['llm', 'chatgpt', 'ollama', 'openai', 'gpt', 'generate', 'prompt', 'writer'],
    outputHint: 'Each item gets the answer in config.outputField (default: text).',
  },
  {
    type: 'ai.summarize',
    label: 'AI Summarizer',
    category: 'ai',
    description: 'Turn long text into a short, clear summary.',
    icon: 'ScrollText',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Summary' }],
    fields: [
      {
        key: 'text',
        label: 'Text to summarize',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.text }}',
        placeholder: '{{ $json.article }}',
      },
      { key: 'maxWords', label: 'Max words', type: 'number', defaultValue: 80 },
      { key: 'outputField', label: 'Save summary in field', type: 'text', defaultValue: 'summary' },
      ...aiModelFields(),
    ],
    defaults: { text: '{{ $json.text }}', maxWords: 80, outputField: 'summary', ...DEMO_AI },
    aliases: ['summary', 'tldr', 'condense', 'digest'],
    outputHint: 'Input item plus config.outputField (default: summary).',
  },
  {
    type: 'ai.classify',
    label: 'AI Classifier',
    category: 'ai',
    description: 'Sort text into one of your categories.',
    icon: 'Tags',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Classified' }],
    fields: [
      {
        key: 'text',
        label: 'Text to classify',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.message }}',
      },
      {
        key: 'categories',
        label: 'Categories',
        type: 'text',
        defaultValue: 'urgent, billing, general',
        placeholder: 'urgent, billing, general',
        help: 'Comma-separated labels. The best match is returned.',
      },
      { key: 'outputField', label: 'Save label in field', type: 'text', defaultValue: 'category' },
      ...aiModelFields(),
    ],
    defaults: {
      text: '{{ $json.message }}',
      categories: 'urgent, billing, general',
      outputField: 'category',
      ...DEMO_AI,
    },
    aliases: ['intent', 'route', 'label', 'triage', 'sentiment', 'tag'],
    outputHint: 'Input item plus category, confidence, and reason.',
  },
  {
    type: 'ai.extract',
    label: 'AI Extract',
    category: 'ai',
    description: 'Pull structured fields out of messy text.',
    icon: 'ScanText',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Structured' }],
    fields: [
      {
        key: 'text',
        label: 'Source text',
        type: 'textarea',
        rows: 5,
        defaultValue: '{{ $json.message }}',
        help: 'Key: value lines work even in Demo AI mode.',
      },
      {
        key: 'schema',
        label: 'Fields to extract',
        type: 'textarea',
        rows: 3,
        defaultValue: 'name, email, company, priority',
        placeholder: 'name, email, company, amount',
        help: 'A comma-separated list of field names. Numbers, emails, and booleans are detected automatically.',
      },
      { key: 'outputField', label: 'Save object in field', type: 'text', defaultValue: 'data' },
      ...aiModelFields(),
    ],
    defaults: {
      text: '{{ $json.message }}',
      schema: 'name, email, company, priority',
      outputField: 'data',
      ...DEMO_AI,
    },
    aliases: ['parse', 'structured', 'json', 'entities', 'fields'],
    outputHint: 'Input item plus config.outputField (default: data) containing the object.',
  },
  {
    type: 'ai.sentiment',
    label: 'AI Sentiment',
    category: 'ai',
    description: 'Read the mood of a message: positive, neutral, or negative.',
    icon: 'SmilePlus',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Scored' }],
    fields: [
      {
        key: 'text',
        label: 'Text to read',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.message }}',
      },
      { key: 'outputField', label: 'Save mood in field', type: 'text', defaultValue: 'sentiment' },
      ...aiModelFields(),
    ],
    defaults: { text: '{{ $json.message }}', outputField: 'sentiment', ...DEMO_AI },
    aliases: ['mood', 'tone', 'positive', 'negative', 'feeling'],
    outputHint: 'Input item plus sentiment, score (-1 to 1), and reason.',
  },
  {
    type: 'ai.translate',
    label: 'AI Translate',
    category: 'ai',
    description: 'Translate text into another language.',
    icon: 'Languages',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Translated' }],
    fields: [
      {
        key: 'text',
        label: 'Text to translate',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.message }}',
      },
      {
        key: 'targetLanguage',
        label: 'Translate to',
        type: 'text',
        defaultValue: 'Spanish',
        placeholder: 'Spanish, French, Japanese…',
      },
      {
        key: 'outputField',
        label: 'Save translation in field',
        type: 'text',
        defaultValue: 'translation',
      },
      ...aiModelFields(),
    ],
    defaults: {
      text: '{{ $json.message }}',
      targetLanguage: 'Spanish',
      outputField: 'translation',
      ...DEMO_AI,
    },
    aliases: ['language', 'spanish', 'french', 'localize'],
    outputHint: 'Input item plus config.outputField (default: translation). Demo AI needs a real provider for translation.',
  },
  {
    type: 'ai.route',
    label: 'AI Router',
    category: 'ai',
    description: 'Send each item to a path chosen by AI.',
    icon: 'GitFork',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'category1', label: 'Category 1' },
      { id: 'category2', label: 'Category 2' },
      { id: 'category3', label: 'Category 3' },
      { id: 'fallback', label: 'No match' },
    ],
    fields: [
      {
        key: 'text',
        label: 'Text to route',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.message }}',
        help: 'The text the AI reads to pick a path.',
      },
      {
        key: 'categories',
        label: 'Categories (up to 3)',
        type: 'text',
        defaultValue: 'urgent, billing, general',
        placeholder: 'urgent, billing, general',
        help: 'Comma-separated labels. The first label uses Category 1, the second Category 2, and so on.',
      },
      ...aiModelFields(),
    ],
    defaults: {
      text: '{{ $json.message }}',
      categories: 'urgent, billing, general',
      ...DEMO_AI,
    },
    aliases: ['router', 'route', 'triage', 'branch', 'intent', 'assign'],
    outputHint: 'One output for each category label, in order, plus No match for the rest.',
  },
  {
    type: 'ai.knowledge',
    label: 'Knowledge Base Answer',
    category: 'ai',
    description: 'Find the best answer in your notes and reply with it.',
    icon: 'NotebookPen',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Answer' }],
    fields: [
      {
        key: 'question',
        label: 'Question',
        type: 'textarea',
        rows: 3,
        defaultValue: '{{ $json.message }}',
        placeholder: 'How long does shipping take?',
        required: true,
        help: 'The question to answer, usually a field from the message or form.',
      },
      {
        key: 'notes',
        label: 'Your notes',
        type: 'textarea',
        rows: 8,
        defaultValue:
          'Shipping takes 3 to 5 business days.\nReturns are free within 30 days.\nWe are open Monday to Friday, 9am to 5pm.',
        help: 'One fact or answer per line. Paste notes, FAQ answers, or a policy. Demo AI matches words offline.',
      },
      {
        key: 'topMatches',
        label: 'Matches to keep',
        type: 'number',
        defaultValue: 3,
        placeholder: '3',
        help: 'How many notes to list in matches and send to a real AI model. Use 1 to 5.',
      },
      {
        key: 'outputField',
        label: 'Save answer in field',
        type: 'text',
        defaultValue: 'answer',
        help: 'The answer is stored under this key. The input fields stay.',
      },
      ...aiModelFields(),
    ],
    defaults: {
      question: '{{ $json.message }}',
      notes:
        'Shipping takes 3 to 5 business days.\nReturns are free within 30 days.\nWe are open Monday to Friday, 9am to 5pm.',
      topMatches: 3,
      outputField: 'answer',
      ...DEMO_AI,
    },
    aliases: ['rag', 'knowledge', 'faq', 'docs', 'support', 'answer', 'notes', 'search'],
    outputHint: 'Input item plus answer, matches, and score. Demo AI matches words offline.',
  },
  {
    type: 'ai.safety',
    label: 'Check Content',
    category: 'ai',
    description: 'Find private data or banned words in text.',
    icon: 'Fingerprint',
    accent: 'iris',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Checked' }],
    fields: [
      {
        key: 'text',
        label: 'Text to check',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.message }}',
        help: 'The text to scan for emails, phone numbers, card numbers, and your banned words. Works offline with no API key.',
      },
      {
        key: 'bannedWords',
        label: 'Banned words',
        type: 'textarea',
        rows: 2,
        defaultValue: '',
        placeholder: 'spam, scam, badword',
        help: 'Optional. Words or phrases separated by commas. Matching ignores capital letters.',
      },
    ],
    defaults: { text: '{{ $json.message }}', bannedWords: '' },
    aliases: ['moderate', 'moderation', 'pii', 'redact', 'sensitive', 'profanity', 'spam'],
    outputHint: 'Input item plus safe (true or false), flags (list), and redacted text.',
  },

  /* -------------------------------- Logic ------------------------------- */
  {
    type: 'logic.if',
    label: 'IF',
    category: 'logic',
    description: 'Send each item down a true or false path.',
    icon: 'GitFork',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'true', label: 'True' },
      { id: 'false', label: 'False' },
    ],
    fields: logicConditionFields,
    defaults: { combinator: 'AND', conditions: defaultCondition },
    aliases: ['condition', 'branch', 'decision', 'check'],
    outputHint: 'True and False outputs, each with matching items.',
  },
  {
    type: 'logic.filter',
    label: 'Filter',
    category: 'logic',
    description: 'Keep only the items that match a condition.',
    icon: 'Filter',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'kept', label: 'Kept' },
      { id: 'discarded', label: 'Discarded' },
    ],
    fields: logicConditionFields,
    defaults: {
      combinator: 'AND',
      conditions: [{ left: '{{ $json.score }}', operator: 'gte', right: '50' }],
    },
    aliases: ['where', 'only', 'keep', 'remove'],
    outputHint: 'Kept and Discarded outputs.',
  },
  {
    type: 'logic.switch',
    label: 'Switch',
    category: 'logic',
    description: 'Route items to one of several cases.',
    icon: 'Split',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'case1', label: 'Case 1' },
      { id: 'case2', label: 'Case 2' },
      { id: 'case3', label: 'Case 3' },
      { id: 'fallback', label: 'No match' },
    ],
    fields: [
      {
        key: 'value',
        label: 'Value to compare',
        type: 'text',
        defaultValue: '{{ $json.category }}',
        placeholder: '{{ $json.category }}',
        help: 'Usually a field from the previous step, like {{ $json.category }}.',
      },
      {
        key: 'case1',
        label: 'Case 1 — send here if value equals',
        type: 'text',
        defaultValue: 'urgent',
        placeholder: 'urgent',
        help: 'Text, a number, or {{ $json.field }}. Leave blank to skip this case.',
      },
      {
        key: 'case2',
        label: 'Case 2 — send here if value equals',
        type: 'text',
        defaultValue: 'billing',
        placeholder: 'billing',
        help: 'Text, a number, or {{ $json.field }}. Leave blank to skip this case.',
      },
      {
        key: 'case3',
        label: 'Case 3 — send here if value equals',
        type: 'text',
        defaultValue: 'general',
        placeholder: 'general',
        help: 'Text, a number, or {{ $json.field }}. Leave blank to skip this case.',
      },
    ],
    defaults: { value: '{{ $json.category }}', case1: 'urgent', case2: 'billing', case3: 'general' },
    aliases: ['route', 'cases', 'branch', 'paths'],
    outputHint: 'One output for each matching case, plus No match for the rest.',
  },
  {
    type: 'logic.noop',
    label: 'Do Nothing',
    category: 'logic',
    description: 'Let items pass through unchanged.',
    icon: 'CircleDot',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Continue' }],
    fields: [],
    defaults: {},
    aliases: ['noop', 'pass', 'continue', 'nothing', 'placeholder', 'end'],
    outputHint: 'The same items, unchanged.',
  },
  {
    type: 'logic.chance',
    label: 'Random Chance',
    category: 'logic',
    description: 'Send each item to one path by chance.',
    icon: 'GitFork',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'true', label: 'True' },
      { id: 'false', label: 'False' },
    ],
    fields: [
      {
        key: 'percent',
        label: 'Chance of True (%)',
        type: 'number',
        defaultValue: 50,
        placeholder: '50',
        help: 'Use 0 to 100. Each item rolls a random number and goes to True when it is below this value.',
      },
    ],
    defaults: { percent: 50 },
    aliases: ['random', 'chance', 'ab', 'split', 'percent', '50/50', 'test'],
    outputHint: 'True and False outputs, split by chance.',
  },
  {
    type: 'logic.errorCheck',
    label: 'Check for Errors',
    category: 'logic',
    description: 'Send failed items to one path and clean items to another.',
    icon: 'ListChecks',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'error', label: 'Has error' },
      { id: 'ok', label: 'No error' },
    ],
    fields: [
      {
        key: 'field',
        label: 'Error field',
        type: 'text',
        defaultValue: 'error',
        placeholder: 'error',
        help: 'Items with a value in this field go to Has error. Steps set this field when they continue after a failure.',
      },
    ],
    defaults: { field: 'error' },
    aliases: ['error', 'catch', 'failed', 'try', 'ok', 'success'],
    outputHint: 'Has error and No error lists.',
  },
  {
    type: 'logic.compare',
    label: 'Compare Lists',
    category: 'logic',
    description: 'Find what is the same or different between two lists.',
    icon: 'CopyCheck',
    accent: 'amber',
    inputs: [
      { id: 'input1', label: 'Input 1' },
      { id: 'input2', label: 'Input 2' },
    ],
    outputs: [
      { id: 'onlyInFirst', label: 'Only in Input 1' },
      { id: 'onlyInSecond', label: 'Only in Input 2' },
      { id: 'same', label: 'In both' },
    ],
    fields: [
      {
        key: 'key1',
        label: 'Match Input 1 by',
        type: 'text',
        defaultValue: '{{ $json.id }}',
        placeholder: '{{ $json.id }}',
        help: 'A value that identifies each record, like an email or ID. Leave both match fields empty to compare whole items.',
      },
      {
        key: 'key2',
        label: 'Match Input 2 by',
        type: 'text',
        defaultValue: '{{ $json.id }}',
        placeholder: '{{ $json.id }}',
        help: 'Use the same kind of value as Input 1 so records can pair up.',
      },
    ],
    defaults: { key1: '{{ $json.id }}', key2: '{{ $json.id }}' },
    aliases: ['compare', 'diff', 'difference', 'match', 'missing', 'duplicate'],
    outputHint: 'Three lists: items only in Input 1, only in Input 2, and items found in both.',
  },
  {
    type: 'logic.waitUntil',
    label: 'Wait Until Time',
    category: 'logic',
    description: 'Pause until a date and time, then continue.',
    icon: 'Timer',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Continue' }],
    fields: [
      {
        key: 'until',
        label: 'Wait until',
        type: 'text',
        defaultValue: '{{ $json.sendAt }}',
        placeholder: '{{ $json.sendAt }}',
        required: true,
        help: 'A date and time like 2027-01-01T09:00:00Z, or a field that holds one.',
      },
      {
        key: 'maxSeconds',
        label: 'Longest wait (seconds)',
        type: 'number',
        defaultValue: 60,
        placeholder: '60',
        help: 'Use 0 to 300. The step stops with an error if the target time is later than this.',
      },
    ],
    defaults: { until: '{{ $json.sendAt }}', maxSeconds: 60 },
    aliases: ['wait', 'until', 'delay', 'schedule', 'time', 'later', 'sleep'],
    outputHint: 'The same items, after the wait.',
  },
  {
    type: 'logic.lookup',
    label: 'Lookup Table',
    category: 'logic',
    description: 'Map a value to another value with a lookup table.',
    icon: 'Table2',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'matched', label: 'Matched' },
      { id: 'missing', label: 'No match' },
    ],
    fields: [
      {
        key: 'value',
        label: 'Value to look up',
        type: 'text',
        defaultValue: '{{ $json.status }}',
        placeholder: '{{ $json.status }}',
        help: 'A field or value, like {{ $json.status }} or {{ $json.country }}.',
      },
      {
        key: 'table',
        label: 'Lookup table (JSON)',
        type: 'json',
        rows: 6,
        defaultValue: '{\n  "active": "Customer",\n  "paused": "Paused",\n  "closed": "Lost"\n}',
        help: 'A JSON object that maps each input value to an output value, like {"US": "United States"}.',
      },
      {
        key: 'ignoreCase',
        label: 'Ignore capital letters',
        type: 'boolean',
        defaultValue: true,
        help: 'When on, Active and active match the same key.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'label',
        placeholder: 'label',
        help: 'Matched items keep their fields and get the result in this field.',
      },
    ],
    defaults: {
      value: '{{ $json.status }}',
      table: '{\n  "active": "Customer",\n  "paused": "Paused",\n  "closed": "Lost"\n}',
      ignoreCase: true,
      outputField: 'label',
    },
    aliases: ['lookup', 'map', 'mapping', 'dictionary', 'translate', 'replace', 'rename', 'convert'],
    outputHint: 'Matched items with the mapped value in outputField; unmatched items unchanged on No match.',
  },
  {
    type: 'logic.timeWindow',
    label: 'Time Window',
    category: 'logic',
    description: 'Route items by the time of day and weekday.',
    icon: 'Clock3',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [
      { id: 'inside', label: 'Inside window' },
      { id: 'outside', label: 'Outside window' },
    ],
    fields: [
      {
        key: 'time',
        label: 'Time to check',
        type: 'text',
        defaultValue: '{{ $now }}',
        placeholder: '{{ $now }}',
        help: 'Usually the current time, or a date field like {{ $json.createdAt }}.',
      },
      {
        key: 'start',
        label: 'Start time',
        type: 'text',
        defaultValue: '09:00',
        placeholder: '09:00',
        help: '24-hour time from 00:00 to 24:00. The window includes the start time. Leave blank for 00:00.',
      },
      {
        key: 'end',
        label: 'End time',
        type: 'text',
        defaultValue: '17:00',
        placeholder: '17:00',
        help: '24-hour time from 00:00 to 24:00. The window excludes the end time. If start and end are the same, the window is open all day.',
      },
      {
        key: 'weekdays',
        label: 'Days',
        type: 'text',
        defaultValue: 'Mon,Tue,Wed,Thu,Fri',
        placeholder: 'Mon,Tue,Wed,Thu,Fri',
        help: 'Comma-separated days like Mon,Tue,Wed or numbers 0-6 (0 is Sunday). Use weekdays or weekends. Leave blank for every day.',
      },
      {
        key: 'timezone',
        label: 'Timezone',
        type: 'text',
        defaultValue: '',
        placeholder: 'America/New_York',
        help: 'An IANA timezone name. Leave blank to use the workflow timezone, then this device timezone.',
        advanced: true,
      },
    ],
    defaults: {
      time: '{{ $now }}',
      start: '09:00',
      end: '17:00',
      weekdays: 'Mon,Tue,Wed,Thu,Fri',
      timezone: '',
    },
    aliases: ['time window', 'business hours', 'office hours', 'working hours', 'weekday', 'hours', 'time', 'schedule', 'shift'],
    outputHint: 'Inside window and Outside window lists, split by local time and weekday.',
  },
  {
    type: 'logic.topPerGroup',
    label: 'Top per Group',
    category: 'logic',
    description: 'Keep the top or bottom items in each group.',
    icon: 'ArrowUpDown',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Kept' }],
    fields: [
      {
        key: 'groupBy',
        label: 'Group by',
        type: 'text',
        defaultValue: '{{ $json.customer }}',
        placeholder: '{{ $json.customer }}',
        help: 'A value that groups items together. Leave blank to treat all items as one group.',
      },
      {
        key: 'sortBy',
        label: 'Rank by',
        type: 'text',
        defaultValue: '{{ $json.total }}',
        placeholder: '{{ $json.total }}',
        help: 'Numbers compare as numbers; other values compare as text.',
      },
      {
        key: 'order',
        label: 'Order',
        type: 'select',
        options: [
          { label: 'Highest first', value: 'desc' },
          { label: 'Lowest first', value: 'asc' },
        ],
        defaultValue: 'desc',
      },
      {
        key: 'max',
        label: 'Keep per group',
        type: 'number',
        defaultValue: 1,
        placeholder: '1',
        help: 'How many of the best-ranked items each group keeps.',
      },
    ],
    defaults: { groupBy: '{{ $json.customer }}', sortBy: '{{ $json.total }}', order: 'desc', max: 1 },
    aliases: ['top', 'best', 'rank', 'per group', 'group', 'limit', 'first', 'largest', 'highest', 'bottom'],
    outputHint: 'At most config.max items per group, in their original input order.',
  },
  {
    type: 'logic.firstValue',
    label: 'First Value',
    category: 'logic',
    description: 'Use the first value that is not empty.',
    icon: 'CircleDot',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'first',
        label: 'First value',
        type: 'text',
        defaultValue: '{{ $json.email }}',
        placeholder: '{{ $json.email }}',
        help: 'Used when it has a value. Type text or an expression.',
      },
      {
        key: 'second',
        label: 'Second value',
        type: 'text',
        defaultValue: '{{ $json.backupEmail }}',
        placeholder: '{{ $json.backupEmail }}',
        help: 'Used when the first value is empty. Leave blank to skip.',
      },
      {
        key: 'third',
        label: 'Third value',
        type: 'text',
        defaultValue: '',
        placeholder: '{{ $json.contactEmail }}',
        help: 'Optional fallback when the first two values are empty.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'value',
        placeholder: 'value',
        help: 'Each item keeps its fields and gets the result in this field.',
      },
    ],
    defaults: {
      first: '{{ $json.email }}',
      second: '{{ $json.backupEmail }}',
      third: '',
      outputField: 'value',
    },
    aliases: ['first value', 'coalesce', 'fallback', 'default', 'first', 'or', 'empty', 'missing', 'pick'],
    outputHint: 'Each item with the first non-empty value in outputField, or null when all are empty.',
  },
  {
    type: 'logic.pick',
    label: 'Random Picker',
    category: 'logic',
    description: 'Pick random items from the incoming list.',
    icon: 'ListChecks',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Candidates' }],
    outputs: [{ id: 'main', label: 'Picked' }],
    fields: [
      {
        key: 'count',
        label: 'How many to pick',
        type: 'number',
        defaultValue: 1,
        help: 'A whole number from 1 to 50. Each input item is one choice, so use Split Out first to turn a list into items. When No repeats is on and you ask for more items than the list has, you get the whole list in random order.',
      },
      {
        key: 'unique',
        label: 'No repeats',
        type: 'boolean',
        defaultValue: true,
        help: 'When on, each picked item appears at most once. Turn it off to allow the same item more than once.',
      },
      {
        key: 'seed',
        label: 'Repeatable key (optional)',
        type: 'text',
        defaultValue: '',
        placeholder: 'friday-dinner',
        help: 'Add text to get the same picks every time for the same list. Leave blank for true random picks.',
      },
    ],
    defaults: { count: 1, unique: true, seed: '' },
    aliases: ['random', 'pick', 'choose', 'shuffle', 'draw', 'raffle', 'winner', 'lottery', 'dinner', 'chore'],
    outputHint: 'Randomly chosen items from the input list, unchanged.',
  },

  /* -------------------------------- Core -------------------------------- */
  {
    type: 'core.http',
    label: 'HTTP Request',
    category: 'core',
    description: 'Call any REST API, with no code.',
    icon: 'Globe',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Response' }],
    fields: [
      {
        key: 'method',
        label: 'Method',
        type: 'select',
        options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ label: m, value: m })),
        defaultValue: 'GET',
      },
      {
        key: 'url',
        label: 'URL',
        type: 'text',
        required: true,
        placeholder: 'https://api.example.com/items/{{ $json.id }}',
        help: 'Expressions are allowed in the URL, headers, query, and body.',
      },
      {
        key: 'headers',
        label: 'Headers',
        type: 'keyvalue',
        defaultValue: [],
        placeholder: 'Name → value',
      },
      {
        key: 'query',
        label: 'Query parameters',
        type: 'keyvalue',
        defaultValue: [],
        placeholder: 'Name → value',
      },
      {
        key: 'bodyType',
        label: 'Body type',
        type: 'select',
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'Form encoded', value: 'form' },
          { label: 'Plain text', value: 'text' },
        ],
        defaultValue: 'json',
        showIf: { key: 'method', equals: ['POST', 'PUT', 'PATCH', 'DELETE'] },
      },
      {
        key: 'body',
        label: 'Body',
        type: 'textarea',
        rows: 5,
        defaultValue: '{\n  "message": "{{ $json.message }}"\n}',
        showIf: { key: 'method', equals: ['POST', 'PUT', 'PATCH', 'DELETE'] },
      },
      {
        key: 'credentialId',
        label: 'Header auth (optional)',
        type: 'credential',
        credentialKind: 'http',
        help: 'Adds encrypted headers from a connection.',
      },
      {
        key: 'timeout',
        label: 'Timeout (seconds)',
        type: 'number',
        defaultValue: 20,
        advanced: true,
      },
    ],
    defaults: {
      method: 'GET',
      url: 'https://api.example.com',
      headers: [],
      query: [],
      bodyType: 'json',
      body: '{\n  "message": "{{ $json.message }}"\n}',
      credentialId: '',
      timeout: 20,
    },
    aliases: ['api', 'fetch', 'rest', 'request', 'curl', 'webhook'],
    outputHint: 'JSON responses are merged into the item with _http.statusCode. Other responses arrive as { data, _http }.',
  },
  {
    type: 'core.webReader',
    label: 'Read Web Page',
    category: 'core',
    description: 'Open a web page and get its title, text, and links.',
    icon: 'Globe',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Page' }],
    fields: [
      {
        key: 'url',
        label: 'Page URL',
        type: 'text',
        defaultValue: 'https://example.com',
        placeholder: 'https://example.com',
        required: true,
        help: 'The address to open. Use {{ $json.url }} to read a link from an earlier step.',
      },
      {
        key: 'maxChars',
        label: 'Longest text',
        type: 'number',
        defaultValue: 20000,
        placeholder: '20000',
        help: 'Keep only the first part of the page text. Use 1000 to 100000.',
      },
    ],
    defaults: { url: 'https://example.com', maxChars: 20000 },
    aliases: ['web', 'webpage', 'scrape', 'reader', 'article', 'extract page'],
    outputHint: 'Input item plus url, title, text, links, and statusCode.',
  },
  {
    type: 'core.template',
    label: 'Fill Template',
    category: 'core',
    description: 'Fill a text template with values from each item.',
    icon: 'Type',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Filled' }],
    fields: [
      {
        key: 'template',
        label: 'Template',
        type: 'textarea',
        rows: 5,
        defaultValue: 'Hi {{ $json.name }}, your order is ready.',
        placeholder: 'Hi {{ $json.name }}, your order {{ $json.orderId }} is ready.',
        required: true,
        help: 'Plain text with values in double braces, like {{ $json.name }}. Values are filled for each item.',
      },
      {
        key: 'outputField',
        label: 'Save text in field',
        type: 'text',
        defaultValue: 'text',
        help: 'The filled text is stored under this key. The other item fields stay.',
      },
    ],
    defaults: {
      template: 'Hi {{ $json.name }}, your order is ready.',
      outputField: 'text',
    },
    aliases: ['prompt', 'compose', 'message', 'text', 'format', 'merge text'],
    outputHint: 'Input item plus the filled text in outputField (default: text).',
  },
  {
    type: 'core.graphql',
    label: 'GraphQL Request',
    category: 'core',
    description: 'Run a GraphQL query or mutation and keep the data.',
    icon: 'Globe',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Response' }],
    fields: [
      {
        key: 'url',
        label: 'GraphQL endpoint',
        type: 'text',
        required: true,
        placeholder: 'https://api.example.com/graphql',
        help: 'Expressions are allowed in the endpoint, query, variables, and headers.',
      },
      {
        key: 'query',
        label: 'Query',
        type: 'textarea',
        rows: 7,
        required: true,
        defaultValue: 'query {\n  viewer {\n    id\n    name\n  }\n}',
        placeholder: 'query { viewer { id name } }',
        help: 'A GraphQL query or mutation. Expressions like {{ $json.id }} are resolved first.',
      },
      {
        key: 'variables',
        label: 'Variables (JSON)',
        type: 'textarea',
        rows: 4,
        defaultValue: '{}',
        placeholder: '{\n  "id": "{{ $json.id }}"\n}',
        help: 'Optional JSON object of GraphQL variables. Expressions are resolved before parsing.',
      },
      {
        key: 'headers',
        label: 'Headers',
        type: 'keyvalue',
        defaultValue: [],
        placeholder: 'Name → value',
      },
      {
        key: 'credentialId',
        label: 'Header auth (optional)',
        type: 'credential',
        credentialKind: 'http',
        help: 'Adds saved headers from an HTTP headers connection. Node headers take priority.',
      },
      {
        key: 'timeout',
        label: 'Timeout (seconds)',
        type: 'number',
        defaultValue: 20,
        advanced: true,
      },
    ],
    defaults: {
      url: 'https://api.example.com/graphql',
      query: 'query {\n  viewer {\n    id\n    name\n  }\n}',
      variables: '{}',
      headers: [],
      credentialId: '',
      timeout: 20,
    },
    aliases: ['graphql', 'gql', 'api', 'query', 'mutation'],
    outputHint: 'Each item becomes { data, errors, _http }. GraphQL errors stay in errors with a step log note; HTTP failures stop the node.',
  },
  {
    type: 'core.set',
    label: 'Edit Fields',
    category: 'core',
    description: 'Add or overwrite values on each item.',
    icon: 'SlidersHorizontal',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'fields',
        label: 'Fields to set',
        type: 'keyvalue',
        defaultValue: [{ name: 'greeting', value: 'Hello {{ $json.name }}' }],
        placeholder: 'Value',
        help: 'A value that is one full {{ expression }} keeps its type. Mixed text becomes a string.',
      },
      {
        key: 'includeOtherFields',
        label: 'Keep incoming fields',
        type: 'boolean',
        defaultValue: true,
        help: 'Leave on to add to each item. Turn off to output only the fields above.',
      },
    ],
    defaults: {
      fields: [{ name: 'greeting', value: 'Hello {{ $json.name }}' }],
      includeOtherFields: true,
    },
    aliases: ['set', 'edit', 'map', 'assign', 'variable', 'transform'],
    outputHint: 'Items with the new fields applied.',
  },
  {
    type: 'core.code',
    label: 'Code',
    category: 'core',
    description: 'Shape data with JavaScript for full control.',
    icon: 'Code2',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        options: [
          { label: 'Run once for all items', value: 'all' },
          { label: 'Run once for each item', value: 'each' },
        ],
        defaultValue: 'all',
      },
      {
        key: 'code',
        label: 'JavaScript',
        type: 'code',
        rows: 12,
        defaultValue:
          "// Return items, an array, or one value.\nreturn $input.all().map((item) => ({\n  ...item.json,\n  upper: String(item.json.message ?? '').toUpperCase(),\n}));",
        help: 'Available: $input.all(), $input.first(), $json, $itemIndex, $now, console.log(). Top-level await works. Code runs on your own server; only run workflows you trust.',
      },
    ],
    defaults: {
      mode: 'all',
      code: "// Return items, an array, or one value.\nreturn $input.all().map((item) => ({\n  ...item.json,\n  upper: String(item.json.message ?? '').toUpperCase(),\n}));",
    },
    aliases: ['javascript', 'function', 'script', 'custom', 'transform'],
    outputHint: 'Whatever your code returns, wrapped as items.',
  },
  {
    type: 'core.markdown',
    label: 'Markdown',
    category: 'core',
    description: 'Convert Markdown to safe HTML or HTML back to Markdown.',
    icon: 'ScrollText',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        options: [
          { label: 'Markdown to HTML', value: 'markdownToHtml' },
          { label: 'HTML to Markdown', value: 'htmlToMarkdown' },
        ],
        defaultValue: 'markdownToHtml',
      },
      {
        key: 'text',
        label: 'Text',
        type: 'textarea',
        rows: 7,
        required: true,
        defaultValue: '# {{ $json.title }}\n\nHello **{{ $json.name }}**.',
        placeholder: '# Heading\n\nSome **bold** text',
        help: 'Expressions are allowed. Markdown output escapes raw HTML; links allow only http, https, mailto, and relative targets.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'output',
        help: 'The converted text is stored here. The format field records html or markdown.',
      },
    ],
    defaults: {
      mode: 'markdownToHtml',
      text: '# {{ $json.title }}\n\nHello **{{ $json.name }}**.',
      outputField: 'output',
    },
    aliases: ['markdown', 'md', 'html', 'convert', 'format'],
    outputHint: 'Each item keeps its fields plus output and format (html or markdown).',
  },
  {
    type: 'core.xml',
    label: 'XML',
    category: 'core',
    description: 'Parse XML text into JSON or build XML from JSON.',
    icon: 'Code2',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Parse XML to JSON', value: 'parse' },
          { label: 'Build XML from JSON', value: 'build' },
        ],
        defaultValue: 'parse',
        help: 'Parse turns XML text into JSON. Build turns JSON into XML text.',
      },
      {
        key: 'value',
        label: 'XML or JSON',
        type: 'textarea',
        rows: 6,
        required: true,
        defaultValue: '<order id="42">\n  <item>Widget</item>\n  <item>Gadget</item>\n</order>',
        placeholder: '<order id="42"><item>Widget</item></order>',
        help: 'Expressions are allowed. Parse expects XML text. Build expects a JSON value (a JSON string also works). DOCTYPE and ENTITY declarations are rejected.',
      },
      {
        key: 'rootName',
        label: 'Root element',
        type: 'text',
        defaultValue: 'root',
        showIf: { key: 'operation', equals: ['build'] },
        placeholder: 'root',
        help: 'Name of the root element for Build XML. Must be a valid XML name.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'data',
        help: 'Parsed JSON or built XML is stored in this field. The other item fields stay.',
      },
    ],
    defaults: {
      operation: 'parse',
      value: '<order id="42">\n  <item>Widget</item>\n  <item>Gadget</item>\n</order>',
      rootName: 'root',
      outputField: 'data',
    },
    aliases: ['xml', 'soap', 'sitemap', 'rss', 'feed', 'markup'],
    outputHint: 'Parse: each item adds outputField with JSON. Build: each item adds outputField with XML text. Limits: 1 MB, 64 levels, 50,000 elements.',
  },
  {
    type: 'core.html',
    label: 'HTML',
    category: 'core',
    description: 'Read text, title, or links from HTML.',
    icon: 'Newspaper',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Extract text', value: 'text' },
          { label: 'Extract title', value: 'title' },
          { label: 'Extract links', value: 'links' },
        ],
        defaultValue: 'text',
        help: 'Text removes head, scripts, styles, comments, and tags, then decodes common entities. Links returns { text, href } pairs and skips javascript, vbscript, and data targets.',
      },
      {
        key: 'value',
        label: 'HTML',
        type: 'textarea',
        rows: 6,
        required: true,
        defaultValue: '<html><head><title>Weekly update</title></head><body><h1>Hello</h1><p>Read <a href="https://example.com/docs">the docs</a>.</p><script>alert(1)</script></body></html>',
        placeholder: '<html><body><p>Hello</p></body></html>',
        help: 'HTML text or an expression that returns HTML. Scripts are never run and nothing is fetched.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'data',
        help: 'Extracted text, title, or links array is stored in this field. The other item fields stay.',
      },
    ],
    defaults: {
      operation: 'text',
      value: '<html><head><title>Weekly update</title></head><body><h1>Hello</h1><p>Read <a href="https://example.com/docs">the docs</a>.</p><script>alert(1)</script></body></html>',
      outputField: 'data',
    },
    aliases: ['html', 'scrape', 'links', 'title', 'text', 'markup'],
    outputHint: 'text: a plain text string. title: the page title string. links: an array of { text, href }. Limits: 1 MB input, 500 links.',
  },
  {
    type: 'core.merge',
    label: 'Merge',
    category: 'core',
    description: 'Join two branches back together.',
    icon: 'Merge',
    accent: 'teal',
    inputs: [
      { id: 'input1', label: 'Input 1' },
      { id: 'input2', label: 'Input 2' },
    ],
    outputs: [{ id: 'main', label: 'Merged' }],
    fields: [
      {
        key: 'mode',
        label: 'How to join',
        type: 'select',
        options: [
          { label: 'Append — all items, one after another', value: 'append' },
          { label: 'Combine by position — pair items up', value: 'combineByPosition' },
          { label: 'Combine by matching field — join on an ID or email', value: 'combineByKey' },
        ],
        defaultValue: 'append',
        help: 'Pick how items from the two inputs should meet.',
      },
      {
        key: 'key1',
        label: 'Match Input 1 by',
        type: 'text',
        defaultValue: '{{ $json.id }}',
        placeholder: '{{ $json.id }}',
        showIf: { key: 'mode', equals: ['combineByKey'] },
        help: 'A field that identifies each record, like an email or ID.',
      },
      {
        key: 'key2',
        label: 'Match Input 2 by',
        type: 'text',
        defaultValue: '{{ $json.id }}',
        placeholder: '{{ $json.id }}',
        showIf: { key: 'mode', equals: ['combineByKey'] },
        help: 'Use the same kind of value as Input 1 so records can pair up.',
      },
    ],
    defaults: { mode: 'append', key1: '{{ $json.id }}', key2: '{{ $json.id }}' },
    aliases: ['join', 'combine', 'append', 'union', 'match'],
    outputHint: 'One combined list of items.',
  },
  {
    type: 'core.wait',
    label: 'Wait',
    category: 'core',
    description: 'Pause the workflow for a short time.',
    icon: 'Timer',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Continue' }],
    fields: [
      {
        key: 'seconds',
        label: 'Seconds',
        type: 'number',
        defaultValue: 1,
        help: 'Use 0–60 seconds. Items pass through unchanged.',
      },
    ],
    defaults: { seconds: 1 },
    aliases: ['delay', 'sleep', 'pause', 'timer'],
    outputHint: 'The same items after the pause.',
  },

  /* -------------------------------- Data -------------------------------- */
  {
    type: 'core.splitOut',
    label: 'Split Out',
    category: 'data',
    description: 'Turn a list inside one item into separate items.',
    icon: 'ListTree',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Items' }],
    fields: [
      {
        key: 'field',
        label: 'Array field',
        type: 'text',
        defaultValue: '{{ $json.items }}',
        placeholder: '{{ $json.items }}',
        help: 'An expression that returns an array. Objects are kept; plain values become { value }.',
      },
    ],
    defaults: { field: '{{ $json.items }}' },
    aliases: ['split', 'unpack', 'each', 'explode', 'list'],
    outputHint: 'One item per element of the array.',
  },
  {
    type: 'core.aggregate',
    label: 'Aggregate',
    category: 'data',
    description: 'Collect many items into one result.',
    icon: 'PackageOpen',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'mode',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Collect — array of all items', value: 'collect' },
          { label: 'Count items', value: 'count' },
          { label: 'Sum a value', value: 'sum' },
          { label: 'Join values into text', value: 'join' },
          { label: 'First item', value: 'first' },
        ],
        defaultValue: 'collect',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'items',
      },
      {
        key: 'valueExpression',
        label: 'Value expression',
        type: 'text',
        defaultValue: '{{ $json.value }}',
        placeholder: '{{ $json.amount }}',
        showIf: { key: 'mode', equals: ['sum', 'join'] },
      },
      {
        key: 'separator',
        label: 'Separator',
        type: 'text',
        defaultValue: ', ',
        showIf: { key: 'mode', equals: ['join'] },
      },
    ],
    defaults: { mode: 'collect', outputField: 'items', valueExpression: '{{ $json.value }}', separator: ', ' },
    aliases: ['collect', 'sum', 'count', 'join', 'group', 'reduce'],
    outputHint: 'A single item with the result in config.outputField.',
  },
  {
    type: 'core.limit',
    label: 'Limit',
    category: 'data',
    description: 'Keep only the first or last items.',
    icon: 'Slice',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Limited' }],
    fields: [
      { key: 'max', label: 'Max items', type: 'number', defaultValue: 5 },
      {
        key: 'from',
        label: 'Keep',
        type: 'select',
        options: [
          { label: 'First items', value: 'first' },
          { label: 'Last items', value: 'last' },
        ],
        defaultValue: 'first',
      },
    ],
    defaults: { max: 5, from: 'first' },
    aliases: ['take', 'top', 'head', 'slice'],
    outputHint: 'At most config.max items.',
  },
  {
    type: 'core.sort',
    label: 'Sort',
    category: 'data',
    description: 'Order items by any value.',
    icon: 'ArrowUpDown',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Sorted' }],
    fields: [
      {
        key: 'field',
        label: 'Sort by',
        type: 'text',
        defaultValue: '{{ $json.score }}',
        placeholder: '{{ $json.score }}',
        help: 'Numbers sort as numbers; other values sort as text.',
      },
      {
        key: 'order',
        label: 'Order',
        type: 'select',
        options: [
          { label: 'Descending (high to low)', value: 'desc' },
          { label: 'Ascending (low to high)', value: 'asc' },
        ],
        defaultValue: 'desc',
      },
    ],
    defaults: { field: '{{ $json.score }}', order: 'desc' },
    aliases: ['order', 'rank', 'ascending', 'descending'],
    outputHint: 'The same items in sorted order.',
  },
  {
    type: 'core.dedupe',
    label: 'Remove Duplicates',
    category: 'data',
    description: 'Drop repeated items based on a value.',
    icon: 'CopyCheck',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Unique' }],
    fields: [
      {
        key: 'field',
        label: 'Compare by',
        type: 'text',
        defaultValue: '{{ $json.email }}',
        placeholder: '{{ $json.email }}',
      },
    ],
    defaults: { field: '{{ $json.email }}' },
    aliases: ['unique', 'distinct', 'duplicate', 'deduplicate'],
    outputHint: 'First occurrence of each value.',
  },
  {
    type: 'core.json',
    label: 'JSON',
    category: 'data',
    description: 'Parse a JSON string or turn a value into JSON text.',
    icon: 'FileJson',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'mode',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Parse JSON string', value: 'parse' },
          { label: 'Stringify value', value: 'stringify' },
        ],
        defaultValue: 'parse',
      },
      {
        key: 'value',
        label: 'Value',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.payload }}',
        help: 'A JSON string to parse, or a value to stringify. Expressions welcome.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'data',
      },
    ],
    defaults: { mode: 'parse', value: '{{ $json.payload }}', outputField: 'data' },
    aliases: ['parse', 'stringify', 'object', 'convert'],
    outputHint: 'Input item plus config.outputField (default: data).',
  },

  {
    type: 'core.dateTime',
    label: 'Date & Time',
    category: 'core',
    description: 'Format, shift, or read the current date and time.',
    icon: 'Clock3',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Format a date', value: 'format' },
          { label: 'Add or subtract time', value: 'add' },
          { label: 'Current timestamp', value: 'now' },
        ],
        defaultValue: 'format',
      },
      {
        key: 'value',
        label: 'Date value',
        type: 'text',
        defaultValue: '{{ $now }}',
        placeholder: '{{ $now }} · {{ $json.createdAt }}',
        showIf: { key: 'operation', equals: ['format', 'add'] },
        help: 'An ISO date, a readable date, or an expression that returns one.',
      },
      {
        key: 'format',
        label: 'Format',
        type: 'text',
        defaultValue: 'YYYY-MM-DD HH:mm',
        placeholder: 'YYYY-MM-DD HH:mm',
        showIf: { key: 'operation', equals: ['format'] },
        help: 'Tokens: YYYY, MM, MMMM, MMM, DD, dddd, ddd, HH, mm, ss. Month and weekday names use the workflow locale; time uses the workflow timezone (UTC if unset). Leave empty for an ISO timestamp.'
      },
      {
        key: 'amount',
        label: 'Amount',
        type: 'number',
        defaultValue: 1,
        showIf: { key: 'operation', equals: ['add'] },
      },
      {
        key: 'unit',
        label: 'Unit',
        type: 'select',
        options: [
          { label: 'Minutes', value: 'minutes' },
          { label: 'Hours', value: 'hours' },
          { label: 'Days', value: 'days' },
          { label: 'Weeks', value: 'weeks' },
        ],
        defaultValue: 'days',
        showIf: { key: 'operation', equals: ['add'] },
        help: 'Use a negative amount to subtract time.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'date',
      },
    ],
    defaults: { operation: 'format', value: '{{ $now }}', format: 'YYYY-MM-DD HH:mm', amount: 1, unit: 'days', outputField: 'date' },
    aliases: ['date', 'time', 'now', 'today', 'schedule', 'format'],
    outputHint: 'Input item plus config.outputField (default: date).',
  },
  {
    type: 'core.units',
    label: 'Unit Converter',
    category: 'core',
    description: 'Convert common units for cooking, travel, and home.',
    icon: 'Calculator',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Converted' }],
    fields: [
      {
        key: 'value',
        label: 'Value to convert',
        type: 'text',
        defaultValue: '{{ $json.value }}',
        placeholder: '{{ $json.value }}',
        help: 'A number or an expression that returns one, like 350 or {{ $json.amount }}.',
      },
      {
        key: 'preset',
        label: 'Conversion',
        type: 'select',
        options: [
          { label: '°F to °C', value: 'f-to-c' },
          { label: '°C to °F', value: 'c-to-f' },
          { label: 'Kilometers to miles', value: 'km-to-mi' },
          { label: 'Miles to kilometers', value: 'mi-to-km' },
          { label: 'Meters to feet', value: 'm-to-ft' },
          { label: 'Feet to meters', value: 'ft-to-m' },
          { label: 'Centimeters to inches', value: 'cm-to-in' },
          { label: 'Inches to centimeters', value: 'in-to-cm' },
          { label: 'Kilograms to pounds', value: 'kg-to-lb' },
          { label: 'Pounds to kilograms', value: 'lb-to-kg' },
          { label: 'Ounces to grams', value: 'oz-to-g' },
          { label: 'Grams to ounces', value: 'g-to-oz' },
          { label: 'Liters to US gallons', value: 'l-to-gal' },
          { label: 'US gallons to liters', value: 'gal-to-l' },
          { label: 'US cups to milliliters', value: 'cups-to-ml' },
          { label: 'Milliliters to US cups', value: 'ml-to-cups' },
          { label: 'Tablespoons to milliliters', value: 'tbsp-to-ml' },
          { label: 'Teaspoons to milliliters', value: 'tsp-to-ml' },
          { label: 'Milliliters to tablespoons', value: 'ml-to-tbsp' },
          { label: 'Milliliters to teaspoons', value: 'ml-to-tsp' },
        ],
        defaultValue: 'cups-to-ml',
      },
      {
        key: 'decimals',
        label: 'Decimal places',
        type: 'number',
        defaultValue: 2,
        help: 'Round the result to 0 to 6 decimal places.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'result',
        help: 'Each item keeps its fields and gets the converted number in this field. The target unit is stored in unit.',
      },
    ],
    defaults: { value: '{{ $json.value }}', preset: 'cups-to-ml', decimals: 2, outputField: 'result' },
    aliases: ['convert', 'conversion', 'cups', 'ml', 'temperature', 'fahrenheit', 'celsius', 'km', 'miles', 'kg', 'pounds', 'inches', 'cm', 'liters', 'gallons', 'ounces', 'grams', 'recipe', 'measurement'],
    outputHint: 'Each item with the converted number in outputField and the target unit in unit.',
  },
  {
    type: 'core.dateDiff',
    label: 'Date Difference',
    category: 'core',
    description: 'Count days and weekdays between two dates.',
    icon: 'CalendarRange',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'from',
        label: 'Start date',
        type: 'text',
        defaultValue: '{{ $now }}',
        placeholder: '{{ $now }}',
        help: 'A date or date and time, or a field like {{ $json.startDate }}.',
      },
      {
        key: 'to',
        label: 'End date',
        type: 'text',
        defaultValue: '{{ $json.dueDate }}',
        placeholder: '{{ $json.dueDate }}',
        help: 'The date to count to. Use a later date for a countdown or an earlier date for days since.',
      },
      {
        key: 'timezone',
        label: 'Timezone',
        type: 'text',
        defaultValue: '',
        placeholder: 'America/New_York',
        advanced: true,
        help: 'An IANA timezone name for calendar days. Leave blank to use the workflow timezone, then UTC.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'difference',
        help: 'Each item keeps its fields and gets the result object in this field.',
      },
    ],
    defaults: { from: '{{ $now }}', to: '{{ $json.dueDate }}', timezone: '', outputField: 'difference' },
    aliases: ['days between', 'date difference', 'countdown', 'days until', 'age', 'deadline', 'due date', 'business days', 'weekdays', 'how long'],
    outputHint: 'Each item with { days, businessDays, label } in outputField.',
  },
  {
    type: 'core.timeZone',
    label: 'Time Zone Convert',
    category: 'core',
    description: 'Show a date and time in another time zone.',
    icon: 'Globe',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Converted' }],
    fields: [
      {
        key: 'value',
        label: 'Date and time',
        type: 'text',
        defaultValue: '{{ $now }}',
        placeholder: '2027-03-10 15:00',
        help: 'A date and time, or a field. Text without an offset is read in the From time zone.',
      },
      {
        key: 'fromZone',
        label: 'From time zone',
        type: 'text',
        defaultValue: 'America/New_York',
        placeholder: 'America/New_York',
        help: 'An IANA time zone name, like America/New_York, Europe/Paris, or UTC.',
      },
      {
        key: 'toZone',
        label: 'To time zone',
        type: 'text',
        defaultValue: 'Europe/Paris',
        placeholder: 'Europe/Paris',
        help: 'An IANA time zone name to show the time in.',
      },
      {
        key: 'format',
        label: 'Format',
        type: 'text',
        defaultValue: 'YYYY-MM-DD HH:mm',
        help: 'Tokens: YYYY, MM, DD, HH, mm, ss.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'localTime',
        help: 'Each item keeps its fields and gets the converted time in this field.',
      },
    ],
    defaults: { value: '{{ $now }}', fromZone: 'America/New_York', toZone: 'Europe/Paris', format: 'YYYY-MM-DD HH:mm', outputField: 'localTime' },
    aliases: ['timezone', 'time zone', 'convert time', 'utc', 'gmt', 'meeting', 'travel', 'local time', 'clock'],
    outputHint: 'Each item with the converted date and time in outputField.',
  },
  {
    type: 'core.extractInfo',
    label: 'Find Details',
    category: 'core',
    description: 'Pull emails, phone numbers, links, amounts, or dates from text.',
    icon: 'ScanText',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'text',
        label: 'Text to search',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.text }}',
        placeholder: '{{ $json.text }}',
        help: 'Paste text or use a field. Works for messages, invoices, and web pages.',
      },
      {
        key: 'find',
        label: 'What to find',
        type: 'select',
        options: [
          { label: 'Email addresses', value: 'emails' },
          { label: 'Phone numbers', value: 'phones' },
          { label: 'Web links', value: 'links' },
          { label: 'Money amounts', value: 'amounts' },
          { label: 'Dates', value: 'dates' },
        ],
        defaultValue: 'emails',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'found',
        help: 'Each item keeps its fields and gets the list of matches in this field.',
      },
    ],
    defaults: { text: '{{ $json.text }}', find: 'emails', outputField: 'found' },
    aliases: ['extract', 'find', 'email', 'phone', 'link', 'url', 'amount', 'price', 'date', 'details', 'parse text', 'copy details', 'regex'],
    outputHint: 'Each item with a list of unique matches (up to 50) in outputField, or an empty list when nothing matches.',
  },
  {
    type: 'core.priceCalc',
    label: 'Price & Split',
    category: 'core',
    description: 'Apply discount, tax, and tip, then split a bill.',
    icon: 'CreditCard',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Calculated' }],
    fields: [
      {
        key: 'amount',
        label: 'Amount',
        type: 'text',
        defaultValue: '{{ $json.amount }}',
        placeholder: '80',
        help: 'The starting price or bill amount, like 80 or $1,234.50.',
      },
      {
        key: 'discountPercent',
        label: 'Discount %',
        type: 'number',
        defaultValue: 0,
        help: '0 to 100. Leave 0 for no discount.',
      },
      {
        key: 'taxPercent',
        label: 'Tax %',
        type: 'number',
        defaultValue: 0,
        help: '0 to 100. Tax applies after the discount.',
      },
      {
        key: 'tipPercent',
        label: 'Tip %',
        type: 'number',
        defaultValue: 0,
        help: '0 to 100. Tip is calculated on the discounted amount, not on tax.',
      },
      {
        key: 'people',
        label: 'Split between',
        type: 'number',
        defaultValue: 1,
        help: 'A whole number from 1 to 10,000.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'price',
        help: 'Each item keeps its fields and gets the result object in this field.',
      },
    ],
    defaults: { amount: '{{ $json.amount }}', discountPercent: 0, taxPercent: 0, tipPercent: 0, people: 1, outputField: 'price' },
    aliases: ['tip', 'bill', 'split', 'discount', 'tax', 'total', 'price', 'receipt', 'restaurant', 'cost', 'money', 'budget'],
    outputHint: 'Each item with { amount, discount, tax, tip, total, perPerson, people } in outputField.',
  },
  {
    type: 'core.recipeScale',
    label: 'Recipe Scaler',
    category: 'core',
    description: 'Scale ingredient amounts to a new serving count.',
    icon: 'NotebookPen',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Scaled' }],
    fields: [
      {
        key: 'ingredients',
        label: 'Ingredients',
        type: 'textarea',
        rows: 5,
        defaultValue: '1 1/2 cups flour\n2 eggs\n1/2 tsp salt\n1 cup milk',
        help: 'One ingredient per line. Numbers, fractions, mixed numbers like 1 1/2, and symbols like ½ at the start of a line are scaled.',
      },
      {
        key: 'fromServings',
        label: 'Current servings',
        type: 'number',
        defaultValue: 4,
        help: 'The serving count the recipe is written for.',
      },
      {
        key: 'toServings',
        label: 'New servings',
        type: 'number',
        defaultValue: 6,
        help: 'The serving count you want.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'ingredients',
        help: 'Each item keeps its fields and gets the scaled ingredient text in this field.',
      },
    ],
    defaults: { ingredients: '1 1/2 cups flour\n2 eggs\n1/2 tsp salt\n1 cup milk', fromServings: 4, toServings: 6, outputField: 'ingredients' },
    aliases: ['recipe', 'servings', 'cooking', 'baking', 'scale', 'fractions', 'ingredients', 'dinner', 'meal'],
    outputHint: 'Each item with the scaled ingredient list in outputField.',
  },
  {
    type: 'core.cleanText',
    label: 'Tidy Text',
    category: 'core',
    description: 'Fix spacing, quotes, and case in copied text.',
    icon: 'Type',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Cleaned' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Tidy spaces, quotes, and line breaks', value: 'tidy' },
          { label: 'Title Case (capitalize main words)', value: 'titleCase' },
          { label: 'Sentence case', value: 'sentenceCase' },
          { label: 'URL slug', value: 'slug' },
        ],
        defaultValue: 'tidy',
      },
      {
        key: 'text',
        label: 'Text',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.text }}',
        placeholder: '{{ $json.text }}',
        help: 'Paste text or use a field like {{ $json.message }}.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'cleaned',
        help: 'Each item keeps its fields and gets the cleaned text in this field.',
      },
    ],
    defaults: { operation: 'tidy', text: '{{ $json.text }}', outputField: 'cleaned' },
    aliases: ['clean', 'tidy', 'title case', 'sentence case', 'slug', 'spacing', 'quotes', 'copy paste', 'format text'],
    outputHint: 'Each item with the cleaned text in outputField.',
  },
  {
    type: 'core.textStats',
    label: 'Text Stats',
    category: 'core',
    description: 'Count words, characters, and reading time.',
    icon: 'FileText',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Stats' }],
    fields: [
      {
        key: 'text',
        label: 'Text',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.text }}',
        placeholder: '{{ $json.text }}',
        help: 'Paste text or use a field like {{ $json.message }}.',
      },
      {
        key: 'outputField',
        label: 'Output field',
        type: 'text',
        defaultValue: 'stats',
        help: 'Each item keeps its fields and gets the counts in this field.',
      },
    ],
    defaults: { text: '{{ $json.text }}', outputField: 'stats' },
    aliases: ['word count', 'words', 'characters', 'reading time', 'length', 'count words', 'essay', 'post', 'stats', 'text'],
    outputHint: 'Each item with { characters, charactersNoSpaces, words, sentences, paragraphs, readingMinutes } in outputField.',
  },
  {
    type: 'core.tally',
    label: 'Count Repeats',
    category: 'core',
    description: 'Count how often each value appears in a list.',
    icon: 'List',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Counts' }],
    fields: [
      {
        key: 'field',
        label: 'Value to count',
        type: 'text',
        defaultValue: '{{ $json.value }}',
        placeholder: '{{ $json.value }}',
        help: 'A field or value from each item, like {{ $json.item }}. A list value counts each entry.',
      },
      {
        key: 'ignoreCase',
        label: 'Ignore capital letters',
        type: 'boolean',
        defaultValue: true,
        help: 'When on, Milk and milk count as the same value.',
      },
      {
        key: 'max',
        label: 'Most values to keep',
        type: 'number',
        defaultValue: 10,
        help: 'Use 0 to keep every value. Higher counts come first.',
      },
    ],
    defaults: { field: '{{ $json.value }}', ignoreCase: true, max: 10 },
    aliases: ['count', 'tally', 'frequency', 'how many', 'votes', 'poll', 'repeats', 'duplicates', 'shopping list', 'inventory'],
    outputHint: 'One item per distinct value with value, count, and percent, sorted by count.',
  },
  {
    type: 'core.crypto',
    label: 'Crypto',
    category: 'core',
    description: 'Hash text, sign with HMAC, or create a UUID.',
    icon: 'Fingerprint',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Hash text', value: 'hash' },
          { label: 'HMAC signature', value: 'hmac' },
          { label: 'Random UUID', value: 'uuid' },
        ],
        defaultValue: 'hash',
      },
      {
        key: 'algorithm',
        label: 'Algorithm',
        type: 'select',
        options: ['sha256', 'sha512', 'sha1', 'md5'].map((value) => ({ label: value.toUpperCase(), value })),
        defaultValue: 'sha256',
        showIf: { key: 'operation', equals: ['hash', 'hmac'] },
      },
      {
        key: 'value',
        label: 'Text to process',
        type: 'textarea',
        rows: 3,
        defaultValue: '{{ $json.message }}',
        showIf: { key: 'operation', equals: ['hash', 'hmac'] },
      },
      {
        key: 'secret',
        label: 'HMAC secret',
        type: 'text',
        defaultValue: '',
        showIf: { key: 'operation', equals: ['hmac'] },
        help: 'Kept in workflow config and stripped from exports when stored as a secret field.',
      },
      {
        key: 'encoding',
        label: 'Output encoding',
        type: 'select',
        options: [
          { label: 'Hex', value: 'hex' },
          { label: 'Base64', value: 'base64' },
        ],
        defaultValue: 'hex',
        showIf: { key: 'operation', equals: ['hash', 'hmac'] },
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'hash',
      },
    ],
    defaults: { operation: 'hash', algorithm: 'sha256', value: '{{ $json.message }}', secret: '', encoding: 'hex', outputField: 'hash' },
    aliases: ['hash', 'sha', 'hmac', 'sign', 'uuid', 'encrypt', 'checksum'],
    outputHint: 'Input item plus config.outputField (default: hash).',
  },
  {
    type: 'core.csv',
    label: 'CSV',
    category: 'data',
    description: 'Parse CSV text into items or turn items into CSV.',
    icon: 'Table2',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Parse CSV text into items', value: 'parse' },
          { label: 'Turn items into CSV text', value: 'stringify' },
        ],
        defaultValue: 'parse',
      },
      {
        key: 'value',
        label: 'CSV text',
        type: 'textarea',
        rows: 5,
        defaultValue: '{{ $json.csv }}',
        showIf: { key: 'operation', equals: ['parse'] },
        help: 'Handles quoted fields, commas, and line breaks inside quotes.',
      },
      {
        key: 'delimiter',
        label: 'Delimiter',
        type: 'text',
        defaultValue: ',',
        help: 'Usually a comma. Use a tab or semicolon if your file needs it.',
      },
      {
        key: 'hasHeader',
        label: 'First row has column names',
        type: 'boolean',
        defaultValue: true,
        help: 'On: each row becomes fields named by the first row. Off: columns are named column_1, column_2, and so on.',
      },
      {
        key: 'outputField',
        label: 'Save CSV text in field',
        type: 'text',
        defaultValue: 'csv',
        showIf: { key: 'operation', equals: ['stringify'] },
      },
    ],
    defaults: { operation: 'parse', value: '{{ $json.csv }}', delimiter: ',', hasHeader: true, outputField: 'csv' },
    aliases: ['csv', 'spreadsheet', 'table', 'export', 'import', 'parse'],
    outputHint: 'Parse returns one item per CSV row. Stringify returns one item with the CSV text.',
  },
  {
    type: 'core.subworkflow',
    label: 'Sub-workflow',
    category: 'core',
    description: 'Run another workflow and use its result.',
    icon: 'Workflow',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Result' }],
    fields: [
      {
        key: 'workflow',
        label: 'Workflow',
        type: 'text',
        required: true,
        placeholder: 'Workflow name or ID',
        help: 'Enter the exact name or ID of another workflow. Its first trigger receives each item as JSON. Up to 4 levels deep.',
      },
      {
        key: 'waitForResult',
        label: 'Wait for the result',
        type: 'boolean',
        defaultValue: true,
        help: 'On: this node outputs what the child workflow returned. Off: items pass through after the child finishes.',
      },
    ],
    defaults: { workflow: '', waitForResult: true },
    aliases: ['sub', 'child', 'workflow', 'nested', 'reuse', 'call'],
    outputHint: 'Child workflow final output, or the input items when Wait is off.',
  },
  {
    type: 'core.respond',
    label: 'Respond to Webhook',
    category: 'core',
    description: 'Send your own status, headers, and body back to the caller.',
    icon: 'Reply',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Continue' }],
    fields: [
      {
        key: 'statusCode',
        label: 'Status code',
        type: 'number',
        defaultValue: 200,
      },
      {
        key: 'body',
        label: 'Response body',
        type: 'textarea',
        rows: 5,
        defaultValue: '{\n  "ok": true,\n  "message": "Received {{ $json.name }}"\n}',
        help: 'JSON with expressions. Leave empty to return the items unchanged.',
      },
      {
        key: 'headers',
        label: 'Response headers',
        type: 'keyvalue',
        defaultValue: [],
      },
    ],
    defaults: {
      statusCode: 200,
      body: '{\n  "ok": true,\n  "message": "Received {{ $json.name }}"\n}',
      headers: [],
    },
    aliases: ['respond', 'response', 'webhook', 'return', 'reply', 'http'],
    outputHint: 'Items continue unchanged. For webhook, form, and chat triggers the caller gets this response.',
  },
  {
    type: 'core.stopError',
    label: 'Stop and Error',
    category: 'core',
    description: 'Stop the workflow and report an error.',
    icon: 'Bug',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Error (continue mode)' }],
    fields: [
      {
        key: 'message',
        label: 'Error message',
        type: 'textarea',
        rows: 3,
        required: true,
        defaultValue: 'Workflow stopped by Stop and Error node.',
        placeholder: 'Order {{ $json.id }} has no matching customer.',
        help: 'Expressions are allowed. The run stops as an error with this message.',
      },
    ],
    defaults: { message: 'Workflow stopped by Stop and Error node.' },
    aliases: ['stop', 'error', 'fail', 'abort', 'throw', 'halt'],
    outputHint: 'Stops the run with the error message. With Continue error handling, input items pass on with an error field.',
  },
  {
    type: 'core.base64',
    label: 'Base64',
    category: 'core',
    description: 'Encode or decode text or JSON as Base64.',
    icon: 'Binary',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Encode', value: 'encode' }, { label: 'Decode', value: 'decode' },
      ], defaultValue: 'encode' },
      { key: 'format', label: 'Format', type: 'select', options: [
        { label: 'Text', value: 'text' }, { label: 'JSON', value: 'json' },
      ], defaultValue: 'text' },
      { key: 'urlSafe', label: 'URL-safe Base64', type: 'boolean', defaultValue: false },
      { key: 'value', label: 'Value', type: 'textarea', rows: 4, required: true, defaultValue: '{{ $json.input }}', placeholder: 'Hello world', help: 'Expressions are allowed. JSON encode reads a JSON value. Decode returns text or parsed JSON.' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data', help: 'The encoded or decoded value is stored here.' },
    ],
    defaults: { operation: 'encode', format: 'text', urlSafe: false, value: '{{ $json.input }}', outputField: 'data' },
    aliases: ['base64', 'encode', 'decode', 'btoa', 'atob'],
    outputHint: 'Each item keeps its fields plus the output field. Decode with Format JSON parses the result.',
  },
  {
    type: 'core.jwt',
    label: 'JWT',
    category: 'core',
    description: 'Sign or verify an HS256 JSON Web Token.',
    icon: 'KeyRound',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Sign', value: 'sign' }, { label: 'Verify', value: 'verify' },
      ], defaultValue: 'sign' },
      { key: 'payload', label: 'Payload JSON', type: 'textarea', rows: 4, defaultValue: '{"sub":"{{ $json.id }}"}', placeholder: '{"sub":"user-1"}', help: 'Sign: JSON payload. Verify: not used; the token payload is returned.' },
      { key: 'secret', label: 'Secret', type: 'text', required: true, secret: true, defaultValue: '', help: 'Shared secret for HS256. Masked in the Inspector. Stored in the workflow; exports strip secret fields.' },
      { key: 'token', label: 'Token', type: 'textarea', rows: 2, showIf: { key: 'operation', equals: ['verify'] }, defaultValue: '{{ $json.token }}', help: 'Verify: the JWT string to check.' },
      { key: 'expiresInSeconds', label: 'Expires in (seconds)', type: 'number', showIf: { key: 'operation', equals: ['sign'] }, defaultValue: 3600, help: 'Adds exp to the payload when it has no exp. 0 means no exp.' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data', help: 'Sign: token text. Verify: { valid, reason, header, payload, expired }.' },
    ],
    defaults: { operation: 'sign', payload: '{"sub":"{{ $json.id }}"}', secret: '', token: '{{ $json.token }}', expiresInSeconds: 3600, outputField: 'data' },
    aliases: ['jwt', 'token', 'hs256', 'json web token'],
    outputHint: 'Sign returns a token in the output field. Verify returns valid plus reason and decoded parts.',
  },
  {
    type: 'core.url',
    label: 'URL',
    category: 'core',
    description: 'Parse a URL or build a URL with query parameters.',
    icon: 'Link2',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Parse URL', value: 'parse' }, { label: 'Build URL', value: 'build' },
      ], defaultValue: 'parse' },
      { key: 'value', label: 'URL', type: 'text', required: true, defaultValue: '{{ $json.url }}', placeholder: 'https://example.com/path?x=1' },
      { key: 'query', label: 'Query parameters (JSON)', type: 'textarea', rows: 3, showIf: { key: 'operation', equals: ['build'] }, defaultValue: '{"q":"{{ $json.q }}"}', placeholder: '{"page":2}', help: 'An object or a name/value list. Empty values are skipped.' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data', help: 'Parse: an object of URL parts. Build: the full URL text.' },
    ],
    defaults: { operation: 'parse', value: '{{ $json.url }}', query: '{"q":"{{ $json.q }}"}', outputField: 'data' },
    aliases: ['url', 'uri', 'query', 'link'],
    outputHint: 'Parse stores protocol, host, pathname, query object, and more. Build stores the URL string.',
  },
  {
    type: 'core.text',
    label: 'Text',
    category: 'core',
    description: 'Change case, trim, replace, split, join, and search text.',
    icon: 'Type',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Uppercase', value: 'upper' }, { label: 'Lowercase', value: 'lower' }, { label: 'Trim', value: 'trim' },
        { label: 'Replace', value: 'replace' }, { label: 'Split to lines', value: 'split' }, { label: 'Join lines', value: 'join' },
        { label: 'Find position', value: 'find' }, { label: 'Count', value: 'count' }, { label: 'Length', value: 'length' }, { label: 'Add prefix/suffix', value: 'wrap' },
      ], defaultValue: 'upper' },
      { key: 'value', label: 'Text', type: 'textarea', rows: 4, required: true, defaultValue: '{{ $json.text }}', help: 'Expressions are allowed.' },
      { key: 'find', label: 'Find', type: 'text', showIf: { key: 'operation', equals: ['replace', 'find', 'count'] }, defaultValue: '' },
      { key: 'replace', label: 'Replace with', type: 'text', showIf: { key: 'operation', equals: ['replace'] }, defaultValue: '' },
      { key: 'separator', label: 'Separator', type: 'text', showIf: { key: 'operation', equals: ['split', 'join'] }, defaultValue: '\n' },
      { key: 'caseSensitive', label: 'Case sensitive', type: 'boolean', showIf: { key: 'operation', equals: ['replace', 'find', 'count'] }, defaultValue: true },
      { key: 'prefix', label: 'Prefix', type: 'text', showIf: { key: 'operation', equals: ['wrap'] }, defaultValue: '' },
      { key: 'suffix', label: 'Suffix', type: 'text', showIf: { key: 'operation', equals: ['wrap'] }, defaultValue: '' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data' },
    ],
    defaults: { operation: 'upper', value: '{{ $json.text }}', find: '', replace: '', separator: '\n', caseSensitive: true, prefix: '', suffix: '', outputField: 'data' },
    aliases: ['text', 'string', 'replace', 'split', 'join', 'trim', 'case'],
    outputHint: 'Each item keeps its fields plus the output field.',
  },
  {
    type: 'core.regex',
    label: 'Regex',
    category: 'core',
    description: 'Test, match, extract, or replace text with a regular expression.',
    icon: 'Regex',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Test (true/false)', value: 'test' }, { label: 'First match', value: 'match' }, { label: 'Extract all', value: 'extract' }, { label: 'Replace', value: 'replace' }, { label: 'Extract groups', value: 'groups' },
      ], defaultValue: 'test' },
      { key: 'value', label: 'Text', type: 'textarea', rows: 4, required: true, defaultValue: '{{ $json.text }}' },
      { key: 'pattern', label: 'Pattern', type: 'text', required: true, defaultValue: '\\d+', help: 'Regular expression without slashes. Limit 500 characters.' },
      { key: 'flags', label: 'Flags', type: 'text', defaultValue: 'g', placeholder: 'g, i, m, s, u, y' },
      { key: 'group', label: 'Group number', type: 'number', defaultValue: 0, help: '0 is the whole match; 1 is the first group in brackets.' },
      { key: 'replace', label: 'Replace with', type: 'text', showIf: { key: 'operation', equals: ['replace'] }, defaultValue: '' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data' },
    ],
    defaults: { operation: 'test', value: '{{ $json.text }}', pattern: '\\d+', flags: 'g', group: 0, replace: '', outputField: 'data' },
    aliases: ['regex', 'regexp', 'match', 'pattern'],
    outputHint: 'Test: boolean. Match: first match text. Extract: list of matches. Groups: list of group lists. Replace: text.',
  },
  {
    type: 'core.number',
    label: 'Number',
    category: 'core',
    description: 'Sum, average, min, max, round, or format numbers.',
    icon: 'Calculator',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Sum', value: 'sum' }, { label: 'Average', value: 'avg' }, { label: 'Min', value: 'min' }, { label: 'Max', value: 'max' },
        { label: 'Count', value: 'count' }, { label: 'Round', value: 'round' }, { label: 'Format', value: 'format' },
        { label: 'Absolute value', value: 'abs' }, { label: 'Ceiling', value: 'ceil' }, { label: 'Floor', value: 'floor' },
      ], defaultValue: 'sum' },
      { key: 'value', label: 'Value', type: 'textarea', rows: 3, required: true, defaultValue: '{{ $json.values }}', help: 'One number, a JSON list, or numbers on separate lines. Expressions are allowed.' },
      { key: 'decimals', label: 'Decimals', type: 'number', defaultValue: 0, showIf: { key: 'operation', equals: ['round', 'format'] } },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data' },
    ],
    defaults: { operation: 'sum', value: '{{ $json.values }}', decimals: 0, outputField: 'data' },
    aliases: ['number', 'math', 'sum', 'average', 'round', 'format'],
    outputHint: 'Each item keeps its fields plus the output field.',
  },
  {
    type: 'core.list',
    label: 'List',
    category: 'core',
    description: 'Pick, slice, chunk, reverse, flatten, dedupe, sort, or join a list.',
    icon: 'List',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'First item', value: 'first' }, { label: 'Last item', value: 'last' }, { label: 'Pick at index', value: 'pick' },
        { label: 'Slice', value: 'slice' }, { label: 'Chunk', value: 'chunk' }, { label: 'Reverse', value: 'reverse' },
        { label: 'Flatten', value: 'flatten' }, { label: 'Unique', value: 'unique' }, { label: 'Sort', value: 'sort' },
        { label: 'Join', value: 'join' }, { label: 'Length', value: 'length' },
      ], defaultValue: 'first' },
      { key: 'value', label: 'List', type: 'textarea', rows: 3, required: true, defaultValue: '{{ $json.items }}', help: 'A JSON list or one item per line. Expressions are allowed.' },
      { key: 'start', label: 'Start / index', type: 'number', defaultValue: 0, showIf: { key: 'operation', equals: ['pick', 'slice'] } },
      { key: 'end', label: 'End (optional)', type: 'number', defaultValue: 0, showIf: { key: 'operation', equals: ['slice'] } },
      { key: 'size', label: 'Chunk size', type: 'number', defaultValue: 2, showIf: { key: 'operation', equals: ['chunk'] } },
      { key: 'separator', label: 'Separator', type: 'text', showIf: { key: 'operation', equals: ['join'] }, defaultValue: ', ' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data' },
    ],
    defaults: { operation: 'first', value: '{{ $json.items }}', start: 0, end: 0, size: 2, separator: ', ', outputField: 'data' },
    aliases: ['list', 'array', 'chunk', 'flatten', 'unique', 'sort'],
    outputHint: 'Each item keeps its fields plus the output field.',
  },
  {
    type: 'core.htmlTable',
    label: 'HTML Table',
    category: 'core',
    description: 'Extract rows from an HTML table into items.',
    icon: 'Table2',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Rows' }],
    fields: [
      { key: 'value', label: 'HTML', type: 'textarea', rows: 5, required: true, defaultValue: '<table><tr><th>Name</th><th>Email</th></tr><tr><td>Ada</td><td>ada@example.com</td></tr></table>' },
      { key: 'tableIndex', label: 'Table number', type: 'number', defaultValue: 0, help: '0 is the first table on the page.' },
    ],
    defaults: { value: '<table><tr><th>Name</th><th>Email</th></tr><tr><td>Ada</td><td>ada@example.com</td></tr></table>', tableIndex: 0 },
    aliases: ['html', 'table', 'scrape', 'rows'],
    outputHint: 'Outputs one item per row. Column names come from the first header row, or Column 1, Column 2, and so on.',
  },
  {
    type: 'core.textTable',
    label: 'Delimited Text',
    category: 'core',
    description: 'Convert CSV-like text to items or items to delimited text.',
    icon: 'Table',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Text to items', value: 'parse' }, { label: 'Items to text', value: 'stringify' },
      ], defaultValue: 'parse' },
      { key: 'value', label: 'Text', type: 'textarea', rows: 5, showIf: { key: 'operation', equals: ['parse'] }, defaultValue: 'name,email\nAda,ada@example.com' },
      { key: 'delimiter', label: 'Delimiter', type: 'text', defaultValue: ',' },
      { key: 'hasHeader', label: 'First row has headers', type: 'boolean', defaultValue: true },
      { key: 'columns', label: 'Columns', type: 'text', defaultValue: '', help: 'Optional comma-separated names. Used when there is no header row, or to set the output order for Items to text.' },
      { key: 'outputField', label: 'Save text in field', type: 'text', defaultValue: 'data', help: 'Used by Items to text.' },
    ],
    defaults: { operation: 'parse', value: 'name,email\nAda,ada@example.com', delimiter: ',', hasHeader: true, columns: '', outputField: 'data' },
    aliases: ['csv', 'tsv', 'delimited', 'table', 'parse'],
    outputHint: 'Text to items outputs one item per row. Items to text stores one text value in the output field of the first item.',
  },
  {
    type: 'core.file',
    label: 'File',
    category: 'core',
    description: 'Read, write, or list files inside the server data folder.',
    icon: 'FileText',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Read file', value: 'read' }, { label: 'Write file', value: 'write' }, { label: 'List files', value: 'list' },
      ], defaultValue: 'read' },
      { key: 'path', label: 'Path', type: 'text', defaultValue: '', placeholder: 'reports/daily.txt', help: 'Relative path from the files folder in the server data folder. Leading slashes, drive letters, and ".." segments are rejected. Server edition only; browser edition returns a clear error.' },
      { key: 'content', label: 'Content', type: 'textarea', rows: 5, showIf: { key: 'operation', equals: ['write'] }, defaultValue: '{{ $json.text }}' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data' },
    ],
    defaults: { operation: 'read', path: 'reports/daily.txt', content: '{{ $json.text }}', outputField: 'data' },
    aliases: ['file', 'fs', 'read', 'write', 'folder'],
    outputHint: 'Read stores text in the output field. Write stores { path, bytes }. List stores an array of { path, size }. Server edition only.',
  },
  {
    type: 'core.gzip',
    label: 'Compression',
    category: 'core',
    description: 'Compress text to gzip Base64 or decompress gzip Base64 to text.',
    icon: 'Minimize2',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      { key: 'operation', label: 'Operation', type: 'select', options: [
        { label: 'Compress (gzip)', value: 'gzip' }, { label: 'Decompress (gunzip)', value: 'gunzip' },
      ], defaultValue: 'gzip' },
      { key: 'value', label: 'Value', type: 'textarea', rows: 4, required: true, defaultValue: '{{ $json.text }}', help: 'Compress reads text. Decompress reads Base64 gzip data. Limit 1 MB.' },
      { key: 'outputField', label: 'Save result in field', type: 'text', defaultValue: 'data' },
    ],
    defaults: { operation: 'gzip', value: '{{ $json.text }}', outputField: 'data' },
    aliases: ['gzip', 'zip', 'compress', 'decompress'],
    outputHint: 'Compress stores a Base64 string. Decompress stores the original text. Needs Compression Streams in the runtime.',
  },
  {
    type: 'core.rss',
    label: 'RSS Feed',
    category: 'core',
    description: 'Parse RSS 2.0 or Atom feed text into items.',
    icon: 'Rss',
    accent: 'teal',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Items' }],
    fields: [
      { key: 'value', label: 'Feed XML', type: 'textarea', rows: 5, required: true, defaultValue: '{{ $json.body }}', help: 'Feed text from an HTTP Request step or a file. Expressions are allowed.' },
      { key: 'maxItems', label: 'Max items', type: 'number', defaultValue: 50, help: 'Maximum feed entries to output (1 to 200).' },
    ],
    defaults: { value: '{{ $json.body }}', maxItems: 50 },
    aliases: ['rss', 'atom', 'feed', 'news'],
    outputHint: 'Outputs one item per feed entry: title, link, summary, published, updated, author, id, categories. Feed title and link are added to each item.',
  },
  {
    type: 'core.mask',
    label: 'Mask Data',
    category: 'data',
    description: 'Hide emails, phone numbers, card numbers, or field values.',
    icon: 'EyeOff',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'Mask patterns in text', value: 'maskText' },
          { label: 'Mask item fields', value: 'maskFields' },
        ],
        defaultValue: 'maskText',
      },
      {
        key: 'text',
        label: 'Text',
        type: 'textarea',
        rows: 4,
        showIf: { key: 'operation', equals: ['maskText'] },
        defaultValue: '{{ $json.text }}',
        help: 'Expressions are allowed. Matching emails, phone numbers, or card numbers become [email], [phone], or [card]. The original text stays in its own field.',
      },
      {
        key: 'patterns',
        label: 'What to mask',
        type: 'select',
        options: [
          { label: 'Emails, phone numbers, and card numbers', value: 'all' },
          { label: 'Emails only', value: 'emails' },
          { label: 'Phone numbers only', value: 'phones' },
          { label: 'Card numbers only', value: 'cards' },
        ],
        showIf: { key: 'operation', equals: ['maskText'] },
        defaultValue: 'all',
      },
      {
        key: 'fields',
        label: 'Fields to mask',
        type: 'text',
        showIf: { key: 'operation', equals: ['maskFields'] },
        defaultValue: 'email, phone',
        placeholder: 'email, phone',
        help: 'Comma- or newline-separated field names. Dot paths such as customer.email work. Missing fields, objects, and lists are left alone.',
      },
      {
        key: 'keepLast',
        label: 'Keep last characters',
        type: 'number',
        showIf: { key: 'operation', equals: ['maskFields'] },
        defaultValue: 4,
        help: 'A whole number from 0 to 64. Earlier characters become *. Values no longer than this are unchanged.',
      },
      {
        key: 'outputField',
        label: 'Save masked text in field',
        type: 'text',
        showIf: { key: 'operation', equals: ['maskText'] },
        defaultValue: 'masked',
        help: 'Mask patterns in text stores the result here. Mask item fields updates the chosen fields on each item instead.',
      },
    ],
    defaults: {
      operation: 'maskText',
      text: '{{ $json.text }}',
      patterns: 'all',
      fields: 'email, phone',
      keepLast: 4,
      outputField: 'masked',
    },
    aliases: ['mask', 'redact', 'hide', 'privacy', 'pii', 'anonymize'],
    outputHint: 'Mask patterns in text: item plus outputField. Mask item fields: item with the chosen fields masked in place.',
  },
  {
    type: 'core.jsonSchema',
    label: 'JSON Schema Check',
    category: 'data',
    description: 'Validate a value against a JSON Schema before the next step.',
    icon: 'FileCheck2',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'value',
        label: 'Value to check',
        type: 'textarea',
        rows: 3,
        defaultValue: '{{ $json }}',
        help: 'Expressions are allowed. JSON text that starts with { or [ is parsed before checking. The default checks each whole item.',
      },
      {
        key: 'schema',
        label: 'JSON Schema',
        type: 'json',
        rows: 9,
        required: true,
        defaultValue: DEFAULT_JSON_SCHEMA,
        help: 'Supported: type, enum, const, properties, required, additionalProperties, items, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength, maxLength, pattern, minItems, maxItems, uniqueItems, allOf, anyOf, oneOf. Other keywords such as $ref, format, and patternProperties are ignored.',
      },
      {
        key: 'failOnInvalid',
        label: 'Stop on invalid value',
        type: 'boolean',
        defaultValue: false,
        help: 'Off: each item gets valid and errors so an If step can branch. On: the run stops with the first errors.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'validation',
        help: 'Stores { valid, errors }. Each error has path (JSON Pointer; empty for the whole value) and message.',
      },
    ],
    defaults: {
      value: '{{ $json }}',
      schema: DEFAULT_JSON_SCHEMA,
      failOnInvalid: false,
      outputField: 'validation',
    },
    aliases: ['schema', 'validate', 'json schema', 'check', 'contract'],
    outputHint: 'Each item keeps its fields plus outputField: { valid, errors: [{ path, message }] }. Up to 100 errors are listed.',
  },
  {
    type: 'core.diff',
    label: 'Text Diff',
    category: 'data',
    description: 'Compare two texts line by line and show what changed.',
    icon: 'FileDiff',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'left',
        label: 'Left (old)',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.before }}',
        help: 'Old text or value. Expressions are allowed. Objects and lists are pretty-printed as JSON.',
      },
      {
        key: 'right',
        label: 'Right (new)',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.after }}',
        help: 'New text or value. Expressions are allowed. Objects and lists are pretty-printed as JSON.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'diff',
        help: 'Stores { changed, added, removed, summary, diff } on each item.',
      },
    ],
    defaults: { left: '{{ $json.before }}', right: '{{ $json.after }}', outputField: 'diff' },
    aliases: ['diff', 'compare', 'changes', 'delta'],
    outputHint: 'Each item keeps its fields plus outputField: { changed, added, removed, summary, diff }. Diff lines start with a space, +, or -.',
  },
  {
    type: 'core.yaml',
    label: 'YAML',
    category: 'data',
    description: 'Convert YAML text to JSON or JSON to YAML text.',
    icon: 'FileCode2',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'YAML to JSON', value: 'yamlToJson' },
          { label: 'JSON to YAML', value: 'jsonToYaml' },
        ],
        defaultValue: 'yamlToJson',
      },
      {
        key: 'value',
        label: 'YAML or JSON',
        type: 'textarea',
        rows: 7,
        defaultValue: DEFAULT_YAML_SAMPLE,
        help: 'YAML to JSON: YAML text. JSON to YAML: JSON text or an expression that returns a value. Supports block maps and lists, comments, quoted and plain values, flow [] and {}, and | or > blocks. Anchors, aliases, tags, directives, document markers, and tabs for indentation are rejected.',
      },
      {
        key: 'outputField',
        label: 'Save result in field',
        type: 'text',
        defaultValue: 'data',
        help: 'YAML to JSON stores the parsed value. JSON to YAML stores text.',
      },
    ],
    defaults: { operation: 'yamlToJson', value: DEFAULT_YAML_SAMPLE, outputField: 'data' },
    aliases: ['yaml', 'yml', 'config', 'convert'],
    outputHint: 'YAML to JSON stores the parsed value in outputField; JSON to YAML stores YAML text.',
  },
  {
    type: 'core.jsonl',
    label: 'JSON Lines',
    category: 'data',
    description: 'Parse newline-delimited JSON into items or build JSON Lines text.',
    icon: 'Rows3',
    accent: 'cyan',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Output' }],
    fields: [
      {
        key: 'operation',
        label: 'Operation',
        type: 'select',
        options: [
          { label: 'JSON Lines to items', value: 'parse' },
          { label: 'Items to JSON Lines', value: 'stringify' },
        ],
        defaultValue: 'parse',
      },
      {
        key: 'value',
        label: 'JSON Lines text',
        type: 'textarea',
        rows: 5,
        showIf: { key: 'operation', equals: ['parse'] },
        defaultValue: DEFAULT_JSONL_SAMPLE,
        help: 'One JSON value per line. Blank lines are skipped. Expressions are allowed.',
      },
      {
        key: 'outputField',
        label: 'Save text in field',
        type: 'text',
        defaultValue: 'data',
        help: 'Used by Items to JSON Lines for the text result.',
      },
    ],
    defaults: { operation: 'parse', value: DEFAULT_JSONL_SAMPLE, outputField: 'data' },
    aliases: ['jsonl', 'ndjson', 'json lines', 'newline json'],
    outputHint: 'Parse outputs one item per line (values that are not objects become { value }). Stringify stores one text value in outputField.',
  },
  {
    type: 'core.note',
    label: 'Sticky Note',
    category: 'core',
    description: 'A free-floating note on the canvas. It does not run or pass data.',
    icon: 'NotebookPen',
    accent: 'amber',
    inputs: [{ id: 'main', label: 'Note' }],
    outputs: [{ id: 'main', label: 'Note' }],
    fields: [
      {
        key: 'text',
        label: 'Note text',
        type: 'textarea',
        rows: 5,
        placeholder: 'Write a note for your team…',
        help: 'A note on the canvas. It does not run and does not pass data.',
      },
      {
        key: 'color',
        label: 'Color',
        type: 'select',
        options: [
          { label: 'Yellow', value: 'yellow' },
          { label: 'Pink', value: 'pink' },
          { label: 'Blue', value: 'blue' },
          { label: 'Green', value: 'green' },
        ],
        defaultValue: 'yellow',
        help: 'Pick a note color for this card on the canvas.',
      },
    ],
    defaults: { text: '', color: 'yellow' },
    aliases: ['note', 'sticky', 'comment', 'annotation', 'memo'],
    outputHint: 'None. Sticky notes stay on the canvas and never run.',
  },

  /* ------------------------------- Actions ------------------------------ */
  {
    type: 'action.slack',
    label: 'Slack',
    category: 'action',
    description: 'Post a message with a Slack incoming webhook.',
    icon: 'MessageSquare',
    accent: 'rose',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Sent' }],
    fields: [
      {
        key: 'webhookUrl',
        label: 'Slack webhook URL',
        type: 'text',
        required: true,
        placeholder: 'https://hooks.slack.com/services/…',
        help: 'Create an incoming webhook in Slack. The URL is saved in this workflow, so avoid exporting it to others.',
      },
      {
        key: 'message',
        label: 'Message',
        type: 'textarea',
        rows: 4,
        defaultValue: '*{{ $json.title }}*\n{{ $json.text }}',
        help: 'Slack formatting is supported. Expressions are resolved per item.',
      },
    ],
    defaults: {
      webhookUrl: '',
      message: '*{{ $json.title }}*\n{{ $json.text }}',
    },
    aliases: ['chat', 'notify', 'channel', 'webhook'],
    outputHint: 'Input item plus sent: true and channel: "slack".',
  },
  {
    type: 'action.discord',
    label: 'Discord',
    category: 'action',
    description: 'Send a message to a Discord channel webhook.',
    icon: 'MessageCircle',
    accent: 'rose',
    inputs: [{ id: 'main', label: 'Input' }],
    outputs: [{ id: 'main', label: 'Sent' }],
    fields: [
      {
        key: 'webhookUrl',
        label: 'Discord webhook URL',
        type: 'text',
        required: true,
        placeholder: 'https://discord.com/api/webhooks/…',
        help: 'Channel settings → Integrations → Webhooks. The URL is saved in this workflow.',
      },
      {
        key: 'content',
        label: 'Message',
        type: 'textarea',
        rows: 4,
        defaultValue: '{{ $json.summary }}',
        help: 'Expressions are resolved per item.',
      },
      {
        key: 'username',
        label: 'Bot name (optional)',
        type: 'text',
        placeholder: 'Terressamation',
      },
    ],
    defaults: { webhookUrl: '', content: '{{ $json.summary }}', username: '' },
    aliases: ['chat', 'notify', 'channel', 'webhook', 'community'],
    outputHint: 'Input item plus sent: true and channel: "discord".',
  },
  ...buildIntegrationNodeDefs(),
];

export const NODE_TYPE_MAP: Record<string, NodeTypeDef> = Object.fromEntries(
  NODE_TYPES.map((def) => [def.type, def]),
);

const CUSTOM_NODE_TYPE_MAP: Record<string, NodeTypeDef> = {};

/** Register user-made custom API node definitions for this runtime. */
export function registerCustomNodeTypes(defs: NodeTypeDef[]): void {
  for (const key of Object.keys(CUSTOM_NODE_TYPE_MAP)) delete CUSTOM_NODE_TYPE_MAP[key];
  for (const def of defs) CUSTOM_NODE_TYPE_MAP[def.type] = def;
}

/** Built-in catalog nodes plus registered custom API nodes. */
export function getAllNodeTypes(): NodeTypeDef[] {
  return [...NODE_TYPES, ...Object.values(CUSTOM_NODE_TYPE_MAP)];
}

export function getNodeType(type: string): NodeTypeDef | undefined {
  return NODE_TYPE_MAP[type] ?? CUSTOM_NODE_TYPE_MAP[type];
}

/**
 * Resolve the definition for a workflow node. User-made custom nodes carry
 * their own embedded `customDef`, so they keep working after import, version
 * restore, or when the saved definition was renamed or deleted.
 */
export function getNodeDefFor(node: Pick<WorkflowNode, 'type' | 'customDef'>): NodeTypeDef | undefined {
  if (node.customDef) return customNodeTypeDef(node.customDef);
  return getNodeType(node.type);
}

export const ERROR_OUTPUT_PORT: PortDef = { id: 'error', label: 'Error' };

/**
 * Output ports for a node. Steps set to send failures to the error output get
 * one extra Error port after their normal outputs. Triggers cannot use it.
 */
export function getNodeOutputs(
  node: Pick<WorkflowNode, 'type' | 'settings'>,
  def?: NodeTypeDef | null,
): PortDef[] {
  const resolved = def ?? getNodeType(node.type);
  const outputs = resolved?.outputs ?? [];
  if (node.settings?.onError !== 'errorOutput') return outputs;
  if (!resolved || resolved.trigger || outputs.length === 0) return outputs;
  if (outputs.some((port) => port.id === 'error')) return outputs;
  return [...outputs, ERROR_OUTPUT_PORT];
}

let fallbackCounter = 0;

/** Create a short unique id. Works in browsers and Node. */
export function newId(prefix = 'id'): string {
  fallbackCounter += 1;
  const uuid =
    typeof globalThis.crypto !== 'undefined' && 'randomUUID' in globalThis.crypto
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${fallbackCounter}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${uuid.replace(/-/g, '').slice(0, 10)}`;
}

export function defaultConfigFor(type: string): Record<string, unknown> {
  const def = getNodeType(type);
  if (!def) return {};
  const config = structuredClone(def.defaults);
  if (type === 'trigger.webhook' && !config.path) {
    config.path = `hook-${newId('w').slice(-6)}`;
  }
  if (type === 'trigger.form' && !config.path) {
    config.path = `form-${newId('f').slice(-6)}`;
  }
  if (type === 'trigger.chat' && !config.path) {
    config.path = `chat-${newId('c').slice(-6)}`;
  }
  return config;
}

export function createNode(
  type: string,
  position: { x: number; y: number } = { x: 120, y: 140 },
  opts: { id?: string; name?: string; config?: Record<string, unknown> } = {},
): WorkflowNode {
  const def = getNodeType(type);
  if (!def) throw new Error(`Unknown node type: ${type}`);
  const node: WorkflowNode = {
    id: opts.id ?? newId('node'),
    type,
    name: opts.name ?? def.label,
    position,
    config: { ...defaultConfigFor(type), ...(opts.config ?? {}) },
  };
  if (def.customDef) node.customDef = structuredClone(def.customDef);
  return node;
}

/** Add a numeric suffix when a default node name is already taken. */
export function nextNodeName(base: string, nodes: { name: string }[]): string {
  const names = new Set(nodes.map((n) => n.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base} ${i}`)) i += 1;
  return `${base} ${i}`;
}

export function providerLabel(provider: unknown): string {
  return AI_PROVIDER_OPTIONS.find((o) => o.value === provider)?.label.split(' ·')[0] ?? 'Demo AI';
}

function clip(value: unknown, max = 46): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One-line summary of a node's configuration, shown on the node card. */
export function describeNode(node: Pick<WorkflowNode, 'type' | 'config' | 'customDef'>): string {
  const c = node.config ?? {};
  if (node.type.startsWith('custom.')) {
    const def = getNodeType(node.type);
    const custom = node.customDef ?? def?.customDef;
    return `${custom?.name ?? def?.label ?? 'Custom API'} · ${custom?.method ?? 'GET'}`;
  }
  if (node.type.startsWith('app.')) {
    const def = getIntegrationDef(node.type);
    if (def) {
      const op = def.operations.find((entry) => entry.id === String(c.operation ?? ''));
      return `${def.label} · ${op?.label ?? 'Integration'}`;
    }
  }
  switch (node.type) {
    case 'trigger.manual':
      return 'Run by hand';
    case 'trigger.webhook': {
      const method = String(c.method ?? 'POST');
      return `${method === 'ANY' ? 'ANY' : method} /${String(c.path ?? '').replace(/^\/+/, '') || 'webhook'}`;
    }
    case 'trigger.schedule':
      return describeSchedule(c as ScheduleConfig);
    case 'trigger.form':
      return `Form /forms/${String(c.path ?? '').replace(/^\/+/, '') || 'form'} · ${clip(c.title || 'Hosted form', 24)}`;
    case 'trigger.chat':
      return `Chat /chat/${String(c.path ?? '').replace(/^\/+/, '') || 'chat'} · ${clip(c.title || 'Chat', 24)}`;
    case 'ai.agent':
      return `${providerLabel(c.provider)} · ${clip(c.prompt || c.systemPrompt || 'Prompt', 34)}`;
    case 'ai.summarize':
      return `${providerLabel(c.provider)} · up to ${Number(c.maxWords ?? 80)} words`;
    case 'ai.classify':
      return `${providerLabel(c.provider)} · ${clip(c.categories, 30)}`;
    case 'ai.extract':
      return `${providerLabel(c.provider)} · ${clip(c.schema, 30)}`;
    case 'ai.sentiment':
      return `${providerLabel(c.provider)} · mood score`;
    case 'ai.translate':
      return `${providerLabel(c.provider)} · to ${clip(c.targetLanguage || 'Spanish', 24)}`;
    case 'logic.if':
    case 'logic.filter': {
      const conditions = Array.isArray(c.conditions) ? (c.conditions as Condition[]) : [];
      if (!conditions.length) return 'No condition yet';
      const first = conditions[0];
      const op = CONDITION_OPERATORS.find((o) => o.value === first.operator)?.label ?? first.operator;
      const n = conditions.length > 1 ? ` +${conditions.length - 1}` : '';
      return clip(`${first.left} ${op} ${first.right ?? ''}${n}`, 40);
    }
    case 'logic.switch':
      return clip(`${c.value || 'value'} → ${c.case1 || 'case 1'}`, 40);
    case 'ai.route':
      return `Route by ${clip(c.categories || 'categories', 30)}`;
    case 'ai.knowledge':
      return `Answer from ${String(c.notes ?? '').split(/\r?\n/).filter((line) => line.trim()).length} notes`;
    case 'ai.safety':
      return 'Check text for private data';
    case 'core.webReader':
      return `GET ${clip(c.url, 32)}`;
    case 'core.template':
      return `Fill text → ${clip(c.outputField || 'text', 22)}`;
    case 'logic.noop':
      return 'Pass items through';
    case 'logic.chance':
      return `${Number(c.percent ?? 50)}% chance`;
    case 'logic.errorCheck':
      return `Error field: ${clip(c.field || 'error', 28)}`;
    case 'logic.compare':
      return `Match by ${clip(c.key1 || 'whole item', 26)}`;
    case 'logic.waitUntil':
      return `Wait until ${clip(c.until || 'a time', 28)}`;
    case 'logic.lookup':
      return `Map ${clip(c.value || 'value', 26)} → ${clip(c.outputField || 'label', 18)}`;
    case 'logic.timeWindow':
      return `${clip(c.start || '00:00', 8)}–${clip(c.end || '24:00', 8)} ${clip(String(c.weekdays ?? '').trim() || 'every day', 28)}`;
    case 'logic.topPerGroup':
      return `Top ${Number(c.max ?? 1)} per ${clip(c.groupBy || 'all items', 28)}`;
    case 'logic.firstValue':
      return `First ${clip(c.first || 'value', 26)} → ${clip(c.outputField || 'value', 16)}`;
    case 'logic.pick': {
      const count = Math.max(1, Number(c.count ?? 1) || 1);
      return `Pick ${count} random item${count === 1 ? '' : 's'}${c.unique === false ? ' (repeats)' : ''}`;
    }
    case 'core.http':
      return `${String(c.method ?? 'GET')} ${clip(c.url, 32)}`;
    case 'core.set': {
      const fields = Array.isArray(c.fields) ? c.fields : [];
      return fields.length === 1
        ? `Set ${clip((fields[0] as { name?: string }).name || 'field', 30)}`
        : `Set ${fields.length} fields`;
    }
    case 'core.code':
      return `JavaScript · ${c.mode === 'each' ? 'each item' : 'all items'}`;
    case 'core.graphql':
      return `POST ${clip(c.url, 32)}`;
    case 'core.markdown':
      return c.mode === 'htmlToMarkdown' ? 'HTML → Markdown' : 'Markdown → HTML';
    case 'core.xml':
      return c.operation === 'build'
        ? `Build <${clip(c.rootName || 'root', 22)}> XML`
        : `Parse XML → ${clip(c.outputField || 'data', 16)}`;
    case 'core.html': {
      const op = String(c.operation ?? 'text');
      if (op === 'links') return 'Extract HTML links';
      if (op === 'title') return 'Extract HTML title';
      return 'Extract text from HTML';
    }
    case 'core.stopError':
      return clip(c.message || 'Stop with error', 36);
    case 'core.note':
      return clip(c.text || 'Canvas note — not executed', 38);
    case 'core.merge':
      if (c.mode === 'combineByPosition') return 'Combine by position';
      if (c.mode === 'combineByKey') return `Match by ${clip(c.key1 || 'field', 24)}`;
      return 'Append both inputs';
    case 'core.wait':
      return `Pause ${Number(c.seconds ?? 1)}s`;
    case 'core.splitOut':
      return `Split ${clip(c.field, 32)}`;
    case 'core.aggregate':
      return `${clip(String(c.mode ?? 'collect'), 14)} → ${clip(c.outputField || 'items', 20)}`;
    case 'core.limit':
      return `${c.from === 'last' ? 'Last' : 'First'} ${Number(c.max ?? 5)} items`;
    case 'core.sort':
      return `${clip(c.field, 26)} · ${c.order === 'asc' ? 'ascending' : 'descending'}`;
    case 'core.dedupe':
      return `Unique by ${clip(c.field, 28)}`;
    case 'core.json':
      return `${c.mode === 'stringify' ? 'Stringify' : 'Parse'} → ${clip(c.outputField || 'data', 20)}`;
    case 'core.dateTime': {
      const op = String(c.operation ?? 'format');
      if (op === 'now') return 'Current timestamp';
      if (op === 'add') return `${Number(c.amount ?? 1) >= 0 ? 'Add' : 'Subtract'} ${Math.abs(Number(c.amount ?? 1))} ${clip(c.unit || 'days', 10)}`;
      return `Format ${clip(c.format || 'ISO', 24)}`;
    }
    case 'core.units':
      return `Convert ${clip(c.value || 'value', 18)} · ${clip(c.preset || 'cups-to-ml', 16)}`;
    case 'core.dateDiff':
      return `Days from ${clip(c.from || 'start', 16)} to ${clip(c.to || 'end', 16)}`;
    case 'core.timeZone':
      return `${clip(c.fromZone || 'UTC', 16)} → ${clip(c.toZone || 'UTC', 16)}`;
    case 'core.extractInfo':
      return `Find ${clip(c.find || 'emails', 14)} → ${clip(c.outputField || 'found', 14)}`;
    case 'core.priceCalc':
      return `Total ${clip(c.amount || 'amount', 20)} · split ${Math.max(1, Number(c.people ?? 1) || 1)}`;
    case 'core.recipeScale':
      return `${Number(c.fromServings ?? 4)} → ${Number(c.toServings ?? 6)} servings`;
    case 'core.cleanText': {
      const labels: Record<string, string> = {
        tidy: 'Tidy text',
        titleCase: 'Title Case',
        sentenceCase: 'Sentence case',
        slug: 'URL slug',
      };
      const op = String(c.operation ?? 'tidy');
      const label = Object.prototype.hasOwnProperty.call(labels, op) ? labels[op] : 'Tidy text';
      return `${label} → ${clip(c.outputField || 'cleaned', 16)}`;
    }
    case 'core.textStats':
      return `Words and reading time → ${clip(c.outputField || 'stats', 16)}`;
    case 'core.tally':
      return `Count ${clip(c.field || 'values', 22)} · top ${Number(c.max ?? 10)}`;
    case 'core.crypto': {
      const op = String(c.operation ?? 'hash');
      if (op === 'uuid') return 'Generate UUID';
      return `${String(c.algorithm ?? 'sha256').toUpperCase()} ${op === 'hmac' ? 'HMAC' : 'hash'} → ${clip(c.outputField || 'hash', 16)}`;
    }
    case 'core.csv':
      return `${c.operation === 'stringify' ? 'Items to CSV' : 'CSV to items'} · ${clip(c.delimiter || ',', 6)}`;
    case 'core.subworkflow':
      return `Run ${clip(c.workflow || 'another workflow', 32)}`;
    case 'core.respond':
      return `Reply ${Number(c.statusCode ?? 200)} · ${clip(c.body || 'items', 24)}`;
    case 'action.slack':
      return clip(c.message || 'Slack webhook', 38);
    case 'action.discord':
      return clip(c.content || 'Discord webhook', 38);
    default:
      return getNodeType(node.type)?.description ?? node.type;
  }
}

/** Filter search helper used by the palette and template search. */
export function matchesNodeSearch(def: NodeTypeDef, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const terms = q.split(/\s+/);
  const fieldText = def.fields
    .map((field) => `${field.label} ${field.help ?? ''} ${field.placeholder ?? ''}`)
    .join(' ');
  const haystack = [def.label, def.type, def.description, def.category, fieldText, ...(def.aliases ?? [])]
    .join(' ')
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}
