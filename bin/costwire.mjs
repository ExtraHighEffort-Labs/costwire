#!/usr/bin/env node
// Says so when Node is too old, before anything is loaded that an old one cannot read.

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 16)) {
  console.error(`CostWire needs Node 22.16 or newer. This is Node ${process.versions.node}. Get a newer one at https://nodejs.org`);
  process.exit(1);
}

// "costwire report | head" closes the pipe early. That is not an error.
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

const { main } = await import('../src/cli/main.mjs');
process.exitCode = await main(process.argv.slice(2));
