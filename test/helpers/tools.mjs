// The programs of macOS and Linux that keep keys, played by this Map. They answer as their source
// says: Apple's `security` ends with 44 when there is no such item, and `secret-tool` ends with 1
// and not a word both when it found nothing and when the keyring is locked.

/** @returns {{ run: Function, kept: Map<string, string>, calls: object[], locked: boolean }}  set `locked` to lock it */
export function fakeTools() {
  const kept = new Map();
  const calls = [];
  const said = (code, stdout = '', stderr = '') => ({ code, stdout, stderr });

  function security(args, input) {
    if (tools.locked) return said(36, '', 'security: SecKeychainItemCopyContent: User interaction is not allowed.');
    if (args[0] === '-i') {
      const [, ref, value] = /^add-generic-password -U -a (\S+) -s CostWire -w (\S+)\n$/.exec(input.slice(0, 4095)) ?? [];
      if (ref) kept.set(ref, value);
      return ref ? said(0) : said(1, '', 'unknown command');
    }
    const ref = args[args.indexOf('-a') + 1];
    if (!kept.has(ref)) return said(44, '', 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.');
    if (args[0] === 'delete-generic-password') kept.delete(ref);
    return args[0] === 'find-generic-password' ? said(0, `${kept.get(ref)}\n`) : said(0, 'keychain: …', 'password has been deleted.');
  }

  function secretTool([what, ...args], input) {
    const ref = args.at(-1);
    const there = kept.has(ref);
    if (what === 'store') {
      if (tools.locked) return said(1, '', 'secret-tool: Cannot create an item in a locked collection');
      kept.set(ref, input.slice(0, 8192));
      return said(0);
    }
    if (what === 'lookup') return tools.locked && there ? said(1, '', 'secret-tool: The prompt was dismissed') : there ? said(0, kept.get(ref)) : said(1);
    if (what === 'clear') return !tools.locked && kept.delete(ref) ? said(0) : said(1);
    if (what === 'search') return said(0, there ? `[/3]\nlabel = CostWire\n${tools.locked ? '' : `secret = ${kept.get(ref)}\n`}created = 2026-12-10 12:00:00\n` : '');
    return said(2, '', 'usage');
  }

  const tools = {
    kept,
    calls,
    locked: false,
    async run(command, args, input = '') {
      calls.push({ command, args, input });
      return command === 'secret-tool' ? secretTool(args, input) : security(args, input);
    },
  };
  return tools;
}
