import type { CommandExecutionContext } from '../context.js';
import { handleGroupSuiteCommand } from '../group/group-commands.js';
import { handleBaileysOwnerAction } from '../owner/baileys-owner-commands.js';

export async function handleBaileysGroupOrOwnerCommand(
  ctx: CommandExecutionContext,
): Promise<string> {
  if (ctx.command.category === 'OWNER') {
    return handleBaileysOwnerAction(ctx);
  }
  return handleGroupSuiteCommand(ctx);
}
