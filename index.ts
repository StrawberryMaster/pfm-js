/* SM from the future: you're probably a dummy and forgot
 * how to run this. So here's a reminder: bun index.ts,
 * or 'bun .' You're welcome.
 * Bonus: you can also run bun boot.ts */

import path from 'node:path';
import {
    Client,
    Collection,
    Events,
    GatewayIntentBits,
    type ClientEvents,
} from 'discord.js';
import { token } from './config.json';

export interface Command {
    data: { name: string; toJSON(): unknown };
    execute: (...args: any[]) => Promise<unknown> | unknown;
    autocomplete?: (...args: any[]) => Promise<unknown> | unknown;
}

interface BotEvent {
    name: keyof ClientEvents;
    once?: boolean;
    execute: (...args: any[]) => Promise<unknown> | unknown;
}

// augments `Client` globally so `interaction.client.commands` is typed
// in every event/command without importing `index.ts`
declare module 'discord.js' {
    interface Client {
        commands: Collection<string, Command>;
    }
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ],
});

client.commands = new Collection<string, Command>();

async function scanModuleFiles(dir: string): Promise<string[]> {
    const glob = new Bun.Glob('**/*.{ts,mts,js,mjs}');
    const files: string[] = [];

    for await (const file of glob.scan({ cwd: dir, absolute: true })) {
        if (file.endsWith('.d.ts') || file.endsWith('.d.mts')) continue;
        files.push(file);
    }

    return files;
}

const t0 = performance.now();

// discover commands & events concurrently
const [commandFiles, eventFiles] = await Promise.all([
    scanModuleFiles(path.join(import.meta.dirname, 'commands')),
    scanModuleFiles(path.join(import.meta.dirname, 'events')),
]);

// import & register everything in parallel
await Promise.all([
    Promise.all(
        commandFiles.map(async (filePath) => {
            const mod = await import(filePath);
            const command: Partial<Command> | undefined =
                'data' in mod ? mod : mod.default;

            if (
                !command ||
                typeof command !== 'object' ||
                !command.data?.name ||
                typeof command.execute !== 'function'
            ) {
                console.warn(`Skipping command ${filePath}: missing \`data.name\` or \`execute\`.`);
                return;
            }

            if (client.commands.has(command.data.name)) {
                console.warn(`Duplicate command "${command.data.name}" in ${filePath}; skipping.`);
                return;
            }

            client.commands.set(command.data.name, command as Command);
        }),
    ),
    Promise.all(
        eventFiles.map(async (filePath) => {
            const mod = await import(filePath);
            const event: Partial<BotEvent> | undefined =
                'name' in mod ? mod : mod.default;

            if (
                !event ||
                typeof event !== 'object' ||
                !event.name ||
                typeof event.execute !== 'function'
            ) {
                console.warn(`Skipping event ${filePath}: missing \`name\` or \`execute\`.`);
                return;
            }

            const listener = (...args: unknown[]) => event.execute!(...args);
            if (event.once) {
                client.once(event.name, listener);
            } else {
                client.on(event.name, listener);
            }
        }),
    ),
]);

const loadMs = (performance.now() - t0).toFixed(1);
console.log(`Loaded ${client.commands.size} commands & ${eventFiles.length} event files in ${loadMs}ms.`);

// runtime safety & shutdown
client.on(Events.Error, (error) => {
    console.error('Zoinks! Discord client error:', error);
});

const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down...`);
    await client.destroy();
    process.exit(0);
};

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

// 4. Connect to Gateway
await client.login(token);
