// Discuter avec ses messages depuis un modèle local, via une API compatible OpenAI (Ollama, LM Studio...).
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createAgent } from './agent.js';

export async function createChat({ mcpUrl, token, ...llm }) {
  const client = new Client({ name: 'whatsapp-chat', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return { ask: await createAgent({ client, ...llm }), close: () => client.close() };
}

async function main() {
  const env = process.env;
  if (!env.LOCAL_TOKEN) throw new Error('LOCAL_TOKEN manquant (voir README, section 7)');
  const chat = await createChat({
    mcpUrl: env.MCP_URL || 'http://127.0.0.1:3001/mcp',
    token: env.LOCAL_TOKEN.trim(),
    llmUrl: env.LLM_URL || 'http://127.0.0.1:11434/v1',
    model: env.LLM_MODEL || 'qwen3.5:9b',
    apiKey: env.LLM_API_KEY,
  });
  try {
    const question = process.argv.slice(2).join(' ');
    if (question) return console.log(await chat.ask(question));
    const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
    console.log('Posez votre question (Ctrl+C pour quitter).');
    rl.prompt();
    for await (const line of rl) {
      if (line.trim()) await chat.ask(line).then(console.log, (e) => console.error(e.message));
      rl.prompt();
    }
  } finally { await chat.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error([e.message, e.cause?.message].filter(Boolean).join(' : ')); process.exitCode = 1; });
}
