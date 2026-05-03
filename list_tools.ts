import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function main() {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['@playwright/mcp@latest', '--cdp-endpoint', 'http://localhost:9222'],
  });

  const client = new Client({ name: 'diag', version: '1.0.0' });
  await client.connect(transport);

  const { tools } = await client.listTools();
  const tool = tools.find(t => t.name === 'browser_evaluate');
  console.log(JSON.stringify(tool, null, 2));

  await client.close();
}

main().catch(console.error);
