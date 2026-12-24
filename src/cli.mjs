// `node src/cli.mjs sync|report|sources`, as it was in 0.1.0. The rest is in src/cli/.

import { main } from './cli/main.mjs';

const args = process.argv.slice(2);
process.exitCode = await main(args.length ? args : ['help']);
