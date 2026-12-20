import { createServer, Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import type { GameEntry } from './types';

const byId = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false };
const tools = [
  { name: 'list_games', description: 'List library games with IDs and running status', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'start_game', description: 'Launch a library game by ID', inputSchema: byId },
  { name: 'stop_game', description: 'Request normal window close. Check list_games afterwards.', inputSchema: byId },
].filter(tool => tool.name !== 'stop_game' || process.platform === 'win32');

export async function closeGame(game: GameEntry, names: string[]) {
  const dir = game.installDir;
  const root = dir && path.isAbsolute(dir) && path.resolve(dir) !== path.parse(dir).root
    ? path.resolve(dir) + path.sep : '';
  const script = `
    $game = $env:AURORA_TARGET | ConvertFrom-Json
    $targets = @(Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and $_.Path -and (
        $_.Path -eq $game.exe -or (
          $game.root -and $_.Path.StartsWith($game.root, [StringComparison]::OrdinalIgnoreCase) -and
          $game.names -contains [IO.Path]::GetFileName($_.Path)
        )
      )
    })
    if ($targets.Count -ne 1 -or !$targets[0].CloseMainWindow()) { exit 1 }
  `;
  try {
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 8000,
      env: { ...process.env, AURORA_TARGET: JSON.stringify({ root, names, exe: game.executablePath || '' }) }
    });
  } catch {
    throw new Error('Kein eindeutiges Spielfenster zum Schließen gefunden.');
  }
}

export function createGameMcp(library: () => GameEntry[], running: () => string[],
  launch: (game: GameEntry) => Promise<{ok:boolean; error?:string}>, stop: (game: GameEntry) => Promise<void>) {
  let server: Server | undefined;
  let url = '';

  async function call(name: string, args: Record<string, unknown> = {}) {
    const games = library().filter(g => g.platform !== 'hype');
    const active = new Set(running());
    if (name === 'list_games') return games.map(({id,name,platform}) => ({id,name,platform,running:active.has(id)}));
    const game = games.find(g => g.id === args.id);
    if (!game) throw new Error('Unbekannte Spiel-ID');
    if (name === 'start_game') {
      if (active.has(game.id)) throw new Error('Spiel läuft bereits');
      const result = await launch(game);
      if (!result.ok) throw new Error(result.error || 'Start fehlgeschlagen');
      return 'Start angefordert';
    }
    if (!active.has(game.id)) throw new Error('Spiel läuft nicht');
    await stop(game);
    return 'Schließen angefordert';
  }

  async function setEnabled(enabled: boolean) {
    if (!enabled) {
      url = '';
      server?.close();
      server?.closeAllConnections();
      server = undefined;
      return url;
    }
    if (server) return url;
    const route = '/mcp/' + randomUUID();
    const listener = createServer(async (req,res) => {
      const fail = (status: number) => res.writeHead(status).end();
      if (req.headers.origin !== undefined || 'http://' + req.headers.host + req.url !== url || req.url !== route) return fail(403);
      if (req.method !== 'POST') return res.writeHead(405, {Allow:'POST'}).end();
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415);
      let body = '';
      try {
        for await (const chunk of req.setEncoding('utf8')) {
          body += chunk;
          if (body.length > 65536) return fail(413);
        }
        const msg = JSON.parse(body);
        if (listener !== server || msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(400);
        const {id,method,params} = msg;
        if (id === undefined) return fail(202);
        const send = (payload: object) => res.writeHead(200, {'Content-Type':'application/json'})
          .end(JSON.stringify({jsonrpc:'2.0', id, ...payload}));
        const reply = (result: unknown) => send({result});
        switch (method) {
          case 'initialize':
            return reply({protocolVersion: ['2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)
              ? params.protocolVersion : '2025-11-25', capabilities:{tools:{}}, serverInfo:{name:'AuroraPlay',version:'1.0.0'}});
          case 'ping': return reply({});
          case 'tools/list': return reply({tools});
          case 'tools/call':
            if (!tools.some(t => t.name === params?.name)) return send({error:{code:-32602,message:'Unknown tool'}});
            try {
              const data = await call(params.name, params.arguments);
              return reply({content:[{type:'text',text:JSON.stringify(data)}]});
            } catch (e) {
              return reply({isError:true,content:[{type:'text',text:String(e)}]});
            }
          default: return send({error:{code:-32601,message:'Unknown method'}});
        }
      } catch { fail(400); }
    });
    server = listener;
    try {
      await new Promise<void>((resolve,reject) => {
        listener.once('error',reject);
        listener.listen(0,'127.0.0.1',resolve);
      });
      const addr = listener.address();
      if (server !== listener || !addr || typeof addr === 'string') throw new Error();
      url = 'http://127.0.0.1:' + addr.port + route;
      return url;
    } catch {
      listener.close();
      if (server === listener) server = undefined;
      throw new Error('MCP-Start fehlgeschlagen');
    }
  }
  return {setEnabled, address: () => url};
}
