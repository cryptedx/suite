// Was man in verbreiteten KI-Programmen einträgt, damit sie den MCP-Server starten
import { N_ } from '../core/i18n.js';

const NAME = 'openknx-nightly';
const shell = (x) => (/^[\w@%+:,./-]+$/.test(x) ? x : `'${x.replaceAll("'", "'\\''")}'`);

export function mcpSetups({ command, args }) {
  const line = [command, ...args].map(shell).join(' ');
  return [
    { id: 'json', title: N_('Programme mit JSON-Einstellungen'), hint: N_('Etwa Claude-App oder Cursor. Steht in der Datei schon „mcpServers“, nur den Eintrag „openknx-nightly“ ergänzen.'), text: JSON.stringify({ mcpServers: { [NAME]: { command, args } } }, null, 2) },
    { id: 'claude', title: N_('Claude Code'), text: `claude mcp add --scope user ${NAME} -- ${line}` },
    { id: 'codex', title: N_('Codex'), text: `codex mcp add ${NAME} -- ${line}` },
    { id: 'vscode', title: N_('VS Code'), text: `code --add-mcp ${shell(JSON.stringify({ name: NAME, command, args }))}` },
    { id: 'command', title: N_('Andere Programme: Startbefehl (stdio)'), text: line },
  ];
}
