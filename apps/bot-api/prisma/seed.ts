import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { COMMAND_CATALOG } from '../src/core/registry.js';
import { PrismaBotStore } from '../src/store/prisma-store.js';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });
dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') });

async function seed() {
  const prisma = new PrismaClient();
  await prisma.$connect();
  const store = new PrismaBotStore(prisma, null);
  await store.initialize([...COMMAND_CATALOG]);

  await store.createRedeemCode({
    code: 'SPYLAUNCH2026',
    rewardPoints: 1000,
    rewardLimit: 15,
    rewardPremiumDays: 3,
    maxUses: 100,
  });

  await store.addAutoRespon(
    'halo spy',
    `Halo! Ketik *{prefix}menu* untuk melihat seluruh ${COMMAND_CATALOG.length} perintah SPY WA Bot.`,
    'seed',
  );

  await store.getOrCreateUser('6281234567890', 'Raffa (Owner)');
  await store.updateUser('6281234567890', {
    registered: true,
    premium: true,
    points: 48500,
    bankBalance: 120000,
    limitRemaining: 999,
    exp: 14200,
  });

  console.log(`Seeded ${COMMAND_CATALOG.length} SPY commands and initial admin records.`);
  await prisma.$disconnect();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
