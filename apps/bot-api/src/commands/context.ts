import type { WAMessage, WASocket } from 'baileys';
import type { BotConfigDto, CommandMetadata, QueueCounterDto } from '@spy/shared';
import type { MessagingAdapter } from '../adapters/types.js';
import type { AppEnv } from '../config/env.js';
import type { AnonymousChatService } from '../services/anonymous-chat.js';
import type { BaileysAutomationService } from '../services/baileys-automation-service.js';
import type { DuelService } from '../services/duel-service.js';
import type { GameEngine } from '../services/game-engine.js';
import type { BotStore, BotUserRecord } from '../store/types.js';
import type { DispatchQueueController } from '../workers/media-worker.js';

export interface DownloadJobInput {
  platform: string;
  query: string;
  userPhone: string;
  isHd?: boolean;
  prefix?: string;
}

export interface DownloadJobResult {
  ok: boolean;
  message: string;
  buffer?: Buffer;
  mimeType?: string;
  filename?: string;
  asDocument?: boolean;
  caption?: string;
}

export interface DownloaderQueueController {
  processDownload: (input: DownloadJobInput) => Promise<DownloadJobResult>;
  getStats: () => Promise<QueueCounterDto>;
  close: () => Promise<void>;
}

export interface MakerJobInput {
  kind: string;
  text: string;
  author: string;
  mediaBase64?: string;
}

export interface MakerQueueController {
  renderPng: (input: MakerJobInput) => Promise<Buffer>;
  getStats: () => Promise<QueueCounterDto>;
  close: () => Promise<void>;
}

export interface CommandExecutionContext {
  limitChargeable?: boolean;
  botId?: string | null;
  prefix?: string;
  invokedCommand?: string;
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
  rawMessage?: WAMessage | null;
  quotedText?: string;
  isOwner: boolean;
  messageId?: string;
  mediaId?: string;
  mediaBase64?: string;
  gameEngine: GameEngine;
  anonService: AnonymousChatService;
  queue: DispatchQueueController;
  automation?: BaileysAutomationService;
  duelService?: DuelService;
  setAutoFarm?: (phone: string, enabled: boolean) => Promise<string>;
  downloaderQueue?: DownloaderQueueController;
  makerQueue?: MakerQueueController;
  env: AppEnv;
  startedAtMs: number;
}
