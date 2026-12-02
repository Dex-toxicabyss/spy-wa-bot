import type { WASocket } from '@whiskeysockets/baileys';
import type { BotConfigDto, CommandMetadata } from '@spy/shared';
import type { MessagingAdapter } from '../adapters/types.js';
import type { AppEnv } from '../config/env.js';
import type { AnonymousChatService } from '../services/anonymous-chat.js';
import type { GameEngine } from '../services/game-engine.js';
import type { BotStore, BotUserRecord } from '../store/types.js';
import type { DispatchQueueController } from '../workers/media-worker.js';

export interface CommandExecutionContext {
  botId?: string | null;
  store: BotStore;
  adapter: MessagingAdapter;
  config: BotConfigDto;
  user: BotUserRecord;
  command: CommandMetadata;
  args: string[];
  rawArgs: string;
  senderPhone: string;
  senderName: string;
  replyJid?: string;
  baileysSocket?: WASocket | null;
  isOwner: boolean;
  messageId?: string;
  mediaId?: string;
  mediaBase64?: string;
  gameEngine: GameEngine;
  anonService: AnonymousChatService;
  queue: DispatchQueueController;
  env: AppEnv;
  startedAtMs: number;
}
