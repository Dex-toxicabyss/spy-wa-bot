import { createFileRoute } from '@tanstack/react-router';
import { HostedBotStudio } from '@/components/hosted-bot-studio';

function BotsPage() {
  return <HostedBotStudio />;
}

export const Route = createFileRoute('/bots')({
  component: BotsPage,
});
