// Boucle d'agent : un modèle derrière une API compatible OpenAI, qui utilise les outils d'un client MCP.
const MAX_STEPS = 8;
const MAX_CHARS = 16000; // garde les résultats dans le contexte d'un petit modèle

export async function createAgent({ client, llmUrl, model, apiKey, role = '' }) {
  // "rapport" lance lui-même un sous-agent : on ne le propose pas ici
  const tools = (await client.listTools()).tools.filter((t) => t.name !== 'rapport').map((t) => ({
    type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const messages = [{ role: 'system', content: `${client.getInstructions() ?? ''}
Date et heure : ${new Date().toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}.
Utilise les outils pour lire les messages, n'invente jamais leur contenu. Réponds en français, brièvement.
${role}`.trim() }];

  async function callTool({ function: { name, arguments: raw } }) {
    try {
      const args = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw ?? {};
      // Les petits modèles remplissent souvent les champs facultatifs avec null ou ""
      for (const k of Object.keys(args)) if (args[k] === null || args[k] === '') delete args[k];
      if (!tools.some((t) => t.function.name === name)) throw new Error(`outil inconnu : ${name}`);
      const text = (await client.callTool({ name, arguments: args })).content.map((c) => c.text ?? '').join('\n');
      return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n[résultat tronqué : réduire days ou limit]` : text;
    } catch (e) {
      return `Erreur : ${e.message}`; // renvoyée au modèle, qui peut corriger son appel
    }
  }

  return async function ask(question, { signal } = {}) {
    messages.push({ role: 'user', content: question });
    for (let i = 0; i < MAX_STEPS; i++) {
      const res = await fetch(`${llmUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
        body: JSON.stringify({ model, messages, tools }),
      });
      if (!res.ok) throw new Error(`Le modèle a répondu ${res.status} : ${(await res.text()).slice(0, 300)}`);
      const { role: from, content, tool_calls } = (await res.json()).choices[0].message;
      messages.push({ role: from, content: content ?? '', ...(tool_calls?.length && { tool_calls }) });
      if (!tool_calls?.length) return (content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      for (const c of tool_calls) messages.push({ role: 'tool', tool_call_id: c.id, content: await callTool(c) });
    }
    throw new Error(`Pas de réponse après ${MAX_STEPS} étapes.`);
  };
}
