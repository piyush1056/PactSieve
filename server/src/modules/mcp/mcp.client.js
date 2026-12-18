import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createClauseMcpServer } from "./clause.mcp.server.js";

let serverInstance = null;
let clientInstance = null;
let connectionPromise = null;

function resetConnectionState() {
  serverInstance = null;
  clientInstance = null;
  connectionPromise = null;
}

async function getConnectedClient() {
  if (clientInstance) {
    return clientInstance;
  }

  if (!connectionPromise) {
    connectionPromise = (async () => {
      const server = createClauseMcpServer();
      const client = new Client(
        { name: "pactsieve-monolith-mcp-client", version: "1.0.0" },
        { capabilities: {} }
      );
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

      client.onclose = () => {
        if (clientInstance === client) {
          resetConnectionState();
        }
      };

      await server.connect(serverTransport);
      await client.connect(clientTransport);

      serverInstance = server;
      clientInstance = client;
      return client;
    })().catch((err) => {
      resetConnectionState();
      throw err;
    });
  }

  return connectionPromise;
}

function extractTextBlocks(blocks = []) {
  return blocks
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function normalizePromptArgs(args) {
  if (!args || typeof args !== "object") {
    return undefined;
  }

  const normalized = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null) {
      continue;
    }
    normalized[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

/**
 * Invokes an MCP tool over the in-memory linked transport and returns the structured JSON payload.
 */
export async function callMcpTool(name, args = {}) {
  if (typeof name !== "string" || !name.trim()) {
    const err = new Error("MCP tool name must be a non-empty string");
    err.status = 400;
    throw err;
  }

  const client = await getConnectedClient();
  const result = await client.callTool({
    name: name.trim(),
    arguments: args ?? {},
  });

  if (result.isError) {
    const errorMessage =
      extractTextBlocks(result.content) || `MCP tool '${name}' returned an error`;
    const err = new Error(errorMessage);
    err.status = /validation error|invalid arguments|not found/i.test(errorMessage) ? 400 : 500;
    err.isMcpToolError = true;
    throw err;
  }

  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }

  const text = extractTextBlocks(result.content);
  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

/**
 * Reads an MCP resource by URI over the in-memory linked transport.
 */
export async function readMcpResource(uri) {
  if (typeof uri !== "string" || !uri.trim()) {
    const err = new Error("MCP resource URI must be a non-empty string");
    err.status = 400;
    throw err;
  }

  const client = await getConnectedClient();
  const result = await client.readResource({ uri: uri.trim() });
  const contents = result.contents ?? [];
  const primary = contents[0];

  if (!primary) {
    throw new Error(`MCP resource '${uri}' returned no contents`);
  }

  const text = typeof primary.text === "string" ? primary.text : "";
  const mimeType = primary.mimeType || "text/plain";
  let data = null;

  if (mimeType.includes("json") && text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  return {
    uri: primary.uri,
    mimeType,
    text,
    data,
    contents,
  };
}

/**
 * Retrieves an MCP prompt template with normalized string arguments over the in-memory transport.
 */
export async function getMcpPrompt(name, args = {}) {
  if (typeof name !== "string" || !name.trim()) {
    const err = new Error("MCP prompt name must be a non-empty string");
    err.status = 400;
    throw err;
  }

  const client = await getConnectedClient();
  const promptArgs = normalizePromptArgs(args);
  const result = await client.getPrompt({
    name: name.trim(),
    ...(promptArgs ? { arguments: promptArgs } : {}),
  });

  const messages = result.messages ?? [];
  const text = messages
    .map((msg) => (msg?.content?.type === "text" ? msg.content.text : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();

  return {
    description: result.description ?? "",
    messages,
    text,
  };
}

export async function listMcpTools() {
  const client = await getConnectedClient();
  const result = await client.listTools();
  return result.tools ?? [];
}

export async function listMcpResources() {
  const client = await getConnectedClient();
  const result = await client.listResources();
  return result.resources ?? [];
}

export async function listMcpPrompts() {
  const client = await getConnectedClient();
  const result = await client.listPrompts();
  return result.prompts ?? [];
}

export async function closeMcpClient() {
  const pending = connectionPromise;
  const activeClient = clientInstance;
  const activeServer = serverInstance;
  resetConnectionState();

  if (pending && !activeClient) {
    try {
      const connectedClient = await pending;
      await connectedClient.close();
    } catch {
      // Ignore failed pending connection during teardown
    }
  }

  await Promise.allSettled([
    activeClient ? activeClient.close() : Promise.resolve(),
    activeServer ? activeServer.close() : Promise.resolve(),
  ]);
}
