// Discuter avec ses messages depuis un modèle local, via une API compatible OpenAI (Ollama, LM Studio...).
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const MAX_STEPS = 8;
const MAX_CHARS = 16000; // garde les résultats dans le contexte d'un petit modèle

export async function createChat({ mcpUrl, token, llmUrl, model, apiKey }) {
  const client = new Client({ name: 'whatsapp-chat', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const tools = (await client.listTools()).tools.map((t) => ({
    type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const messages = [{ role: 'system', content: `${client.getInstructions() ?? ''}
Date et heure : ${new Date().toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}.
Utilise les outils pour lire les messages, n'invente jamais leur contenu. Réponds en français, brièvement.` }];

  async function callTool({ function: { name, arguments: raw } }) {
    try {
      const args = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw ?? {};
      // Les petits modèles remplissent souvent les champs facultatifs avec null ou ""
      for (const k of Object.keys(args)) if (args[k] === null || args[k] === '') delete args[k];
      const text = (await client.callTool({ name, arguments: args })).content.map((c) => c.text ?? '').join('\n');
      return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n[résultat tronqué : réduire days ou limit]` : text;
    } catch (e) {
      return `Erreur : ${e.message}`; // renvoyée au modèle, qui peut corriger son appel
    }
  }

  return {
    close: () => client.close(),
    async ask(question) {
      messages.push({ role: 'user', content: question });
      for (let i = 0; i < MAX_STEPS; i++) {
        const res = await fetch(`${llmUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
          body: JSON.stringify({ model, messages, tools }),
        });
        if (!res.ok) throw new Error(`Le modèle a répondu ${res.status} : ${(await res.text()).slice(0, 300)}`);
        const { role, content, tool_calls } = (await res.json()).choices[0].message;
        messages.push({ role, content: content ?? '', ...(tool_calls?.length && { tool_calls }) });
        if (!tool_calls?.length) return (content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        for (const c of tool_calls) messages.push({ role: 'tool', tool_call_id: c.id, content: await callTool(c) });
      }
      throw new Error(`Pas de réponse après ${MAX_STEPS} étapes.`);
    },
  };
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
