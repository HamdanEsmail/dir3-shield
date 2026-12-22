// The browser tests take five ports in a row, from DIR3_PORT on. With another number there, two copies of this
// repository can run their browser tests at the same time.

const from = Number(process.env.DIR3_PORT ?? 3290);

export const ports = { backend: from, site: from + 2, guard: from + 3, claude: from + 4 };
